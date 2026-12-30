/**
 * Floating TOC — injected into VSCode's built-in Markdown preview webview
 * via the `markdown.previewScripts` contribution point.
 *
 * 实现链路（与 tech.md 一致）：
 *   标题 -> 唯一 id -> 目录项绑定 id -> scrollIntoView 跳转
 *        -> rAF + getBoundingClientRect 反查当前标题 -> 高亮目录项
 *
 * 功能：
 * 1. 展开 / 贴边吸附（吸附时显示竖排 “TOC” 标签），支持左/右边缘配置。
 * 2. 滚动归属切换：默认预览页响应滚轮；悬停/点击 TOC 面板后面板响应；
 *    移出面板或点击面板外部恢复预览页响应。
 * 3. 当前标题高亮（scroll-spy，含首/末标题边界处理），深浅色主题用 VSCode CSS 变量。
 * 4. 预览宽度 <= 面板宽度 + 余量 时，页面滚动期间自动吸附，滚动停止后恢复原状态。
 * 5. 标题折叠：含子标题的条目可折叠/展开子树，折叠状态写入 localStorage 跨重建保留。
 * 6. 滚动进度条：面板边缘显示当前阅读位置在全文的比例。
 * 7. 快捷键：预览聚焦时 Ctrl+Alt+T（macOS Cmd+Alt+T）切换面板展开/吸附，
 *    直接在 webview 内监听 keydown，天然只响应当前聚焦的预览窗口。
 *
 * 外观自定义：面板宽度 / 毛玻璃参数等为 --ftoc-* CSS 变量（见 toc.css），
 * 用户可通过 VSCode 的 "markdown.styles" 设置引入自定义 CSS 覆盖。
 */
(function () {
  'use strict';

  var PANEL_WIDTH = 300;          // 面板宽度阈值（px），与 toc.css 中 --ftoc-width 一致
  var COLLAPSE_MARGIN = 50;       // 窄屏判定额外余量（px）

  var SCROLL_END_DELAY = 250;     // 判定“滚动结束”的防抖时间（ms）
  var ACTIVE_OFFSET = 0;          // 当前标题判定线：视口顶部沿（标题到达顶部即成为当前标题）
  var JUMP_LOCK_MS = 1000;        // 点击跳转后锁定 scroll-spy 的时间（ms）
  var LINE_HEIGHT = 16;           // wheel deltaMode=1（行）时的像素换算

  var STORAGE_COLLAPSED = 'floating-toc.collapsed';
  var STORAGE_PANEL = 'floating-toc.panel';

  // 用户意图状态：'expanded' | 'collapsed'（吸附）
  var userState = 'expanded';
  // 窄屏滚动期间的临时吸附标记
  var autoCollapsed = false;
  // 滚动归属：'page' | 'toc'
  var scrollOwner = 'page';

  // 扁平标题列表（文档顺序），由 buildTree 补上树结构：
  // { el, id, level, text, key, index, parent, children, item, row, textEl,
  //   toggle, childrenEl, hidden }
  var headings = [];
  var activeIndex = -1;       // scroll-spy 判定出的当前标题下标
  var activeItem = null;      // 实际带高亮样式的条目（可能是其可见祖先）
  var collapsedKeys = new Set(); // 已折叠条目的 key（跨 rebuild 保留并持久化）
  var scrollEndTimer = null;
  var rebuildTimer = null;
  var framePending = false;

  // 面板停靠边缘：由 --ftoc-position: left 的 computed style 判定
  // （用户可通过 markdown.styles 自定义 CSS 改为左停靠）
  var POSITION = 'right';

  // 点击跳转后的锁定：
  // - pinnedIndex 把高亮钉在跳转目标上，直到用户主动滚动/点击页面，
  //   或锁定结束时发现页面已不在本次跳转的落点；
  // - spySuppressed 在平滑滚动期间暂停 scroll-spy，至少持续 JUMP_LOCK_MS，
  //   并在滚动位置稳定后才解除，避免滚动中途的位置覆盖目标高亮。
  var pinnedIndex = -1;
  var pinnedLandingY = 0;
  var pinnedArrived = false;
  var spySuppressed = false;
  var spySuppressTimer = null;
  var spySuppressUntil = 0;

  // 本轮滚动会话中用户显式操作过展开/吸附，自动吸附逻辑让位
  var userOverrodeAuto = false;

  // ---------- DOM ----------

  var root = document.createElement('div');
  root.id = 'floating-toc';

  var tab = document.createElement('button');
  tab.className = 'ftoc-tab';
  tab.type = 'button';
  tab.title = '展开目录';
  tab.textContent = 'TOC';

  var panel = document.createElement('div');
  panel.className = 'ftoc-panel';
  panel.setAttribute('role', 'navigation');
  panel.setAttribute('aria-label', '目录');

  var header = document.createElement('div');
  header.className = 'ftoc-header';
  var title = document.createElement('span');
  title.className = 'ftoc-title';
  title.textContent = 'TOC';
  var collapseBtn = document.createElement('button');
  collapseBtn.className = 'ftoc-collapse';
  collapseBtn.type = 'button';
  collapseBtn.title = '吸附到边缘';
  header.appendChild(title);
  header.appendChild(collapseBtn);

  var list = document.createElement('ul');
  list.className = 'ftoc-list';

  // 滚动进度条：贴在面板停靠边缘的细条
  var progress = document.createElement('div');
  progress.className = 'ftoc-progress';
  var progressBar = document.createElement('div');
  progressBar.className = 'ftoc-progress-bar';
  progress.appendChild(progressBar);

  panel.appendChild(header);
  panel.appendChild(list);
  panel.appendChild(progress);
  root.appendChild(tab);
  root.appendChild(panel);
  document.body.appendChild(root);

  // ---------- 配置应用 ----------

  function applyConfig() {
    POSITION = getComputedStyle(panel).getPropertyValue('--ftoc-position').trim() === 'left'
      ? 'left' : 'right';
    // 吸附按钮的箭头指向停靠边缘
    collapseBtn.textContent = POSITION === 'left' ? '«' : '»';
    root.classList.toggle('ftoc-left', POSITION === 'left');
  }

  // ---------- 本地状态持久化 ----------

  function loadCollapsedKeys() {
    try {
      var raw = window.localStorage.getItem(STORAGE_COLLAPSED);
      if (!raw) return;
      var list = JSON.parse(raw);
      if (!Array.isArray(list)) return;
      list.forEach(function (key) {
        if (typeof key === 'string') collapsedKeys.add(key);
      });
    } catch (e) { /* localStorage 不可用时退化为内存状态 */ }
  }

  function saveCollapsedKeys() {
    try {
      window.localStorage.setItem(STORAGE_COLLAPSED, JSON.stringify(Array.from(collapsedKeys)));
    } catch (e) { /* ignore */ }
  }

  function loadPanelState() {
    try {
      var saved = window.localStorage.getItem(STORAGE_PANEL);
      if (saved === 'collapsed' || saved === 'expanded') userState = saved;
    } catch (e) { /* ignore */ }
  }

  function savePanelState() {
    try {
      window.localStorage.setItem(STORAGE_PANEL, userState);
    } catch (e) { /* ignore */ }
  }

  // ---------- 状态切换 ----------

  function isCollapsed() {
    return userState === 'collapsed' || autoCollapsed;
  }

  function applyState() {
    var collapsed = isCollapsed();
    var wasCollapsed = root.classList.contains('ftoc-collapsed');
    root.classList.toggle('ftoc-collapsed', collapsed);
    if (collapsed && scrollOwner === 'toc') {
      scrollOwner = 'page';
    }
    // 面板隐藏期间（窄屏自动吸附 / 用户折叠）目录列表无法滚动定位高亮项，
    // 重新展开时补一次定位，保证当前高亮标题始终在目录可视区域内。
    if (wasCollapsed && !collapsed) revealActiveItem();
  }

  function revealActiveItem() {
    if (activeIndex < 0 || !headings[activeIndex]) return;
    var rep = visibleRepresentative(activeIndex);
    if (rep) rep.row.scrollIntoView({ block: 'nearest' });
  }

  function togglePanel() {
    noteUserAction();
    userState = isCollapsed() ? 'expanded' : 'collapsed';
    autoCollapsed = false;
    applyState();
    savePanelState();
  }

  function noteUserAction() {
    // 滚动会话进行中用户显式操作 → 本次会话内自动吸附让位
    if (scrollEndTimer) userOverrodeAuto = true;
  }

  tab.addEventListener('click', function () {
    noteUserAction();
    userState = 'expanded';
    autoCollapsed = false;
    applyState();
    savePanelState();
  });

  collapseBtn.addEventListener('click', function () {
    noteUserAction();
    userState = 'collapsed';
    autoCollapsed = false;
    applyState();
    savePanelState();
  });

  // 快捷键：webview 内直接监听 keydown（预览聚焦时原生 DOM 事件可达，
  // 天然只响应当前聚焦的预览窗口；VSCode keybinding 对 webview 内按键不可靠）
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyT') {
      e.preventDefault();
      togglePanel();
    }
  });

  // ---------- 滚动归属（功能点 2） ----------

  root.addEventListener('mouseenter', function () {
    if (!isCollapsed()) scrollOwner = 'toc';
  });
  root.addEventListener('mouseleave', function () {
    scrollOwner = 'page';
  });
  root.addEventListener('click', function (e) {
    e.stopPropagation();
    if (!isCollapsed()) scrollOwner = 'toc';
  });
  document.addEventListener('click', function () {
    scrollOwner = 'page';
  });

  // 鼠标按下时不让 TOC 内的链接/按钮获得焦点，从源头避免焦点框闪现；
  // 键盘 Tab 仍可正常聚焦，使用下划线作为目录项的键盘焦点提示。
  root.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    var target = e.target;
    if (target && target.closest && target.closest('a, button')) {
      e.preventDefault();
    }
  });

  window.addEventListener('wheel', function (e) {
    // 在页面区域滚轮 = 用户接管滚动，取消点击跳转的临时锁定
    var insideToc = root.contains(e.target);
    if (!insideToc) cancelJump();

    if (isCollapsed()) {
      // 面板吸附时滚轮始终交给页面
      if (insideToc) cancelJump();
      return;
    }
    // 悬停兜底：点击外部后鼠标仍在面板内时 mouseenter 不会重发，
    // 此时滚轮落在面板上仍应由 TOC 响应。
    if (insideToc) scrollOwner = 'toc';
    if (scrollOwner !== 'toc') return;

    var delta = e.deltaY;
    if (e.deltaMode === 1) delta *= LINE_HEIGHT;            // 行 → 像素
    else if (e.deltaMode === 2) delta *= list.clientHeight; // 页 → 像素

    // 列表已滚到边界时不拦截，让页面接力滚动
    var atTop = list.scrollTop <= 0;
    var atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
    if ((delta < 0 && atTop) || (delta > 0 && atBottom)) {
      cancelJump(); // 页面接力滚动，高亮交还 scroll-spy
      return;
    }

    e.preventDefault();
    list.scrollTop += delta;
  }, { passive: false });

  // 用户主动滚动/点击页面后，高亮交还给 scroll-spy
  ['mousedown', 'pointerdown', 'touchstart', 'touchmove'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (!root.contains(e.target)) cancelJump();
    }, { passive: true });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' ||
        e.key === 'PageDown' || e.key === 'PageUp' ||
        e.key === 'Home' || e.key === 'End' || e.key === ' ' ||
        e.code === 'Space') {
      // 聚焦在 TOC 按钮上按空格是激活按钮，不是滚动页面
      var onTocButton = root.contains(e.target) &&
        e.target.closest && e.target.closest('button');
      if (onTocButton && (e.key === ' ' || e.code === 'Space')) return;
      cancelJump();
    }
  });

  // ---------- 程序性滚动抑制 ----------

  // 点击跳转后至少锁定 duration 毫秒；之后继续等到滚动位置稳定才解除，
  // 避免平滑滚动/编辑器↔预览同步回写尚未结束时，updateActive 按中途位置
  // 覆盖跳转设置的高亮项。最长抑制 5s，防止极端情况下永不恢复。
  function suppressSpy(duration) {
    spySuppressed = true;
    spySuppressUntil = Math.max(spySuppressUntil, Date.now() + duration);
    if (spySuppressTimer) clearTimeout(spySuppressTimer);
    var startedAt = Date.now();
    var lastY = window.scrollY;
    var check = function () {
      var wait = spySuppressUntil - Date.now();
      if (wait > 0) {
        spySuppressTimer = setTimeout(check, wait);
        return;
      }
      var y = window.scrollY;
      if (y !== lastY && Date.now() - startedAt < 5000) {
        lastY = y;
        spySuppressTimer = setTimeout(check, 100);
        return;
      }
      spySuppressTimer = null;
      spySuppressed = false;
      // 只有页面最终停在本轮跳转的落点时才保留目标钉住状态。
      // 若期间通过滚动条/编辑器同步/其他程序性滚动移走了，
      // 立即交还给 scroll-spy，否则高亮会长期停在已点击的中间标题上。
      if (pinnedIndex >= 0 && Math.abs(window.scrollY - pinnedLandingY) > 8) {
        pinnedIndex = -1;
      }
      pinnedArrived = false;
      updateActive(); // 抑制结束后按最终位置校正一次高亮
    };
    spySuppressTimer = setTimeout(check, Math.max(0, spySuppressUntil - Date.now()));
  }

  // 用户主动滚动/点击/按键时立即取消跳转跟随与抑制，高亮马上回到
  // 按当前位置计算的结果；否则快速滚动时高亮会停在点击目标上等待锁定结束。
  function cancelJump() {
    if (pinnedIndex === -1 && !spySuppressed) return;
    var hadSmoothScroll = spySuppressed;
    pinnedIndex = -1;
    pinnedArrived = false;
    if (spySuppressTimer) {
      clearTimeout(spySuppressTimer);
      spySuppressTimer = null;
    }
    spySuppressed = false;
    spySuppressUntil = 0;
    // 只取消插件内部的定时器还不够：浏览器自己的
    // scrollIntoView({ behavior: 'smooth' }) 动画仍会继续把页面拉回目标。
    // 用一个瞬时滚动到当前的位置来中止原动画，后续默认滚动从当前位置接管。
    if (hadSmoothScroll) {
      window.scrollTo({ top: window.scrollY, left: window.scrollX, behavior: 'instant' });
    }
    scheduleUpdateActive();
  }

  // ---------- 标题折叠（功能点 5） ----------

  function refreshVisibility() {
    headings.forEach(function (h) {
      // 自己被折叠的祖先隐藏（自身折叠不影响自己，只影响后代）
      var hidden = false;
      var p = h.parent;
      while (p) {
        if (collapsedKeys.has(p.key)) {
          hidden = true;
          break;
        }
        p = p.parent;
      }
      h.hidden = hidden;

      if (h.childrenEl) {
        var collapsed = collapsedKeys.has(h.key);
        h.childrenEl.classList.toggle('ftoc-hidden', collapsed);
        if (h.toggle) {
          h.toggle.textContent = collapsed ? '▸' : '▾';
          h.toggle.setAttribute('aria-expanded', String(!collapsed));
          h.toggle.setAttribute('aria-label', (collapsed ? '展开 ' : '折叠 ') + h.text);
        }
      }
    });
  }

  function refreshActivePresentation() {
    if (activeItem) {
      activeItem.item.classList.remove('ftoc-active');
      activeItem.row.removeAttribute('aria-current');
    }
    activeItem = null;
    setActive(activeIndex, false);
  }

  function toggleCollapse(h) {
    if (collapsedKeys.has(h.key)) collapsedKeys.delete(h.key);
    else collapsedKeys.add(h.key);
    saveCollapsedKeys();
    refreshVisibility();
    // 当前高亮可能落入被折叠区域，重新计算实际高亮条目
    refreshActivePresentation();
  }

  // ---------- 标题收集与唯一 id ----------

  function collectHeadings() {
    var els = document.querySelectorAll('h1, h2, h3, h4, h5, h6');
    var result = [];
    for (var i = 0; i < els.length; i++) {
      if (root.contains(els[i])) continue;
      result.push(els[i]);
    }
    return result;
  }

  function slugify(text) {
    return String(text || '').trim().toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
  }

  // 标题本身没有 id（或 id 与文档中其他元素冲突）时补一个唯一 id。
  // 已有且唯一的 id 保留，避免破坏文档内的锚点链接。
  function assignHeadingIds(els) {
    var used = new Set();
    var allWithId = document.querySelectorAll('[id]');
    for (var i = 0; i < allWithId.length; i++) {
      var el = allWithId[i];
      if (root.contains(el)) {
        // 插件根节点自身的 id 也要保留，避免标题 id 与之冲突
        if (el === root) used.add(el.id);
        continue;
      }
      if (!/^H[1-6]$/.test(el.tagName)) used.add(el.id);
    }

    for (var j = 0; j < els.length; j++) {
      var heading = els[j];
      var id = heading.id;
      if (id && !used.has(id) && document.getElementById(id) === heading) {
        used.add(id);
        continue;
      }
      var slug = slugify(heading.textContent);
      var base = 'ftoc-' + j + (slug ? '-' + slug : '');
      var candidate = base;
      var n = 2;
      while (used.has(candidate) ||
             (document.getElementById(candidate) && document.getElementById(candidate) !== heading)) {
        candidate = base + '-' + n;
        n++;
      }
      heading.id = candidate;
      used.add(candidate);
    }
  }

  // ---------- TOC 构建 ----------

  // 用栈按标题级别整理成树：栈顶是当前标题的最近上级
  function buildTree(items) {
    var roots = [];
    var stack = [];
    items.forEach(function (h) {
      while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
      h.parent = stack.length ? stack[stack.length - 1] : null;
      h.children = [];
      if (h.parent) h.parent.children.push(h);
      else roots.push(h);
      stack.push(h);
    });
    return roots;
  }

  function renderTree(items, ul, minLevel) {
    items.forEach(function (h) {
      var item = document.createElement('li');
      item.className = 'ftoc-item ftoc-level-' + (h.level - minLevel);
      item.dataset.headingId = h.id;
      h.item = item;

      var row = document.createElement('div');
      row.className = 'ftoc-row';
      row.dataset.headingId = h.id;
      h.row = row;

      var toggle;
      if (h.children.length) {
        toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'ftoc-toggle';
        toggle.addEventListener('click', function (e) {
          e.stopPropagation();
          toggleCollapse(h);
        });
      } else {
        toggle = document.createElement('span');
        toggle.className = 'ftoc-toggle ftoc-toggle-empty';
        toggle.setAttribute('aria-hidden', 'true');
      }
      h.toggle = toggle;

      // 目录项与标题 id 绑定；用原生锚点保留键盘可达性，点击时拦截为平滑滚动
      var textEl = document.createElement('a');
      textEl.className = 'ftoc-item-text';
      textEl.href = '#' + encodeURIComponent(h.id);
      textEl.textContent = h.text;
      textEl.title = h.text;
      textEl.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        jumpToHeading(h);
        // 鼠标/触摸点击后释放焦点，避免焦点环留在已跳转的条目上，
        // 与 scroll-spy 的当前章节高亮混淆；键盘激活（detail 为 0）保留焦点。
        if (e.detail > 0) textEl.blur();
      });
      h.textEl = textEl;

      row.appendChild(toggle);
      row.appendChild(textEl);
      item.appendChild(row);
      ul.appendChild(item);

      if (h.children.length) {
        var childList = document.createElement('ul');
        childList.className = 'ftoc-children';
        h.childrenEl = childList;
        renderTree(h.children, childList, minLevel);
        item.appendChild(childList);
      } else {
        h.childrenEl = null;
      }
    });
  }

  function findByKey(key) {
    for (var i = 0; i < headings.length; i++) {
      if (headings[i].key === key) return i;
    }
    return -1;
  }

  function rebuild() {
    var els = collectHeadings();
    var prevScrollTop = list.scrollTop;
    var prevActiveKey = activeIndex >= 0 && headings[activeIndex] ? headings[activeIndex].key : null;
    var prevPinnedKey = pinnedIndex >= 0 && headings[pinnedIndex] ? headings[pinnedIndex].key : null;

    headings = [];
    activeItem = null;
    list.innerHTML = '';
    if (!els.length) {
      root.style.display = 'none';
      activeIndex = -1;
      pinnedIndex = -1;
      return;
    }
    root.style.display = '';

    assignHeadingIds(els);

    var minLevel = 6;
    els.forEach(function (el) {
      minLevel = Math.min(minLevel, parseInt(el.tagName.slice(1), 10));
    });

    var keyCounts = {};
    headings = els.map(function (el, i) {
      var level = parseInt(el.tagName.slice(1), 10);
      var text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      // key 用于跨 rebuild 保留折叠状态：级别+文本+同名序号
      var base = level + ':' + text;
      keyCounts[base] = (keyCounts[base] || 0) + 1;
      var key = base + '#' + keyCounts[base];
      return {
        el: el,
        id: el.id,
        level: level,
        text: text,
        key: key,
        index: i,
        parent: null,
        children: [],
        item: null,
        row: null,
        textEl: null,
        toggle: null,
        childrenEl: null,
        hidden: false
      };
    });

    var roots = buildTree(headings);
    renderTree(roots, list, minLevel);
    refreshVisibility();

    // 保留用户视角：列表滚动位置、高亮项与跳转目标不因重建而丢失
    list.scrollTop = prevScrollTop;
    pinnedIndex = prevPinnedKey ? findByKey(prevPinnedKey) : -1;
    activeIndex = prevActiveKey ? findByKey(prevActiveKey) : -1;
    if (activeIndex < 0 && pinnedIndex >= 0) activeIndex = pinnedIndex;
    if (activeIndex < 0 && !spySuppressed) activeIndex = computeActiveIndex();
    setActive(activeIndex, false);
  }

  // ---------- 点击跳转（功能点 1） ----------

  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function jumpToHeading(h) {
    var target = document.getElementById(h.id) || h.el;
    var maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    pinnedLandingY = Math.min(
      maxScroll,
      Math.max(0, window.scrollY + target.getBoundingClientRect().top)
    );
    pinnedArrived = Math.abs(window.scrollY - pinnedLandingY) <= 8;
    pinnedIndex = h.index;
    setActive(h.index, false);
    suppressSpy(JUMP_LOCK_MS);
    target.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start'
    });
  }

  // ---------- 当前标题高亮（功能点 3） ----------

  function activeLine() {
    // 以视口顶部沿作为判定线：标题到达顶部时才切换为当前标题，
    // 避免 25% 线/固定下移线在标题密集时提前高亮下一节或跳过标题。
    return ACTIVE_OFFSET;
  }

  function computeActiveIndex() {
    if (!headings.length) return -1;
    var idx = 0; // 未到第一个标题时，高亮第一个
    var line = activeLine();
    var firstTop = 0;
    for (var i = 0; i < headings.length; i++) {
      // 实时读取位置：图片异步加载等导致布局变化时不依赖过期缓存
      var top = headings[i].el.getBoundingClientRect().top;
      if (i === 0) firstTop = top;
      if (top <= line) idx = i;
    }
    // 首个标题尚未滚出视口上沿时，仍处于文档顶部/首标题之前，高亮第一个。
    if (firstTop >= 0) idx = 0;
    // 页面可滚动且已滚到底部时，高亮最后一个标题
    var doc = document.documentElement;
    var scrollable = doc.scrollHeight > window.innerHeight + 4;
    if (scrollable && window.scrollY + window.innerHeight >= doc.scrollHeight - 4) {
      idx = headings.length - 1;
    }
    return idx;
  }

  function visibleRepresentative(idx) {
    // 当前标题被折叠时，沿父链找到最近可见的祖先条目
    var h = headings[idx];
    while (h && h.hidden) h = h.parent;
    return h || null;
  }

  function isRowVisibleInList(h) {
    var listRect = list.getBoundingClientRect();
    var rowRect = h.row.getBoundingClientRect();
    return rowRect.top >= listRect.top - 1 && rowRect.bottom <= listRect.bottom + 1;
  }

  function setActive(idx, reveal) {
    if (idx >= headings.length) idx = -1;
    activeIndex = idx;
    var rep = idx >= 0 && headings[idx] ? visibleRepresentative(idx) : null;
    var changed = rep !== activeItem;
    if (changed) {
      if (activeItem) {
        activeItem.item.classList.remove('ftoc-active');
        activeItem.row.removeAttribute('aria-current');
      }
      activeItem = rep;
      if (rep) {
        rep.item.classList.add('ftoc-active');
        rep.row.setAttribute('aria-current', 'location');
      }
    }
    // 高亮项必须始终在目录可视区域内可见。
    // 不再依赖 scrollOwner：用键盘或滚动条滚动页面时，指针可能仍停在
    // TOC 上导致 scrollOwner 保持 'toc'，若此时跳过滚动，高亮项会留在
    // 目录列表之外，看起来像“没有高亮”。
    if (rep && reveal && (changed || !isRowVisibleInList(rep))) {
      rep.row.scrollIntoView({ block: 'nearest' });
    }
  }

  function updateActive() {
    if (spySuppressed) return;
    var idx = pinnedIndex >= 0 ? pinnedIndex : computeActiveIndex();
    if (idx >= headings.length) idx = -1;
    setActive(idx, true);
  }

  // 一段滚动只计算一帧：scroll-spy 与进度条共用
  function scheduleUpdateActive() {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(function () {
      framePending = false;
      if (!spySuppressed) updateActive();
      updateProgress();
    });
  }

  // ---------- 滚动进度条（功能点 6） ----------

  function updateProgress() {
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var ratio = max > 0 ? window.scrollY / max : 0;
    progressBar.style.height = Math.min(100, Math.max(0, ratio * 100)) + '%';
  }

  // ---------- 窄屏自动吸附（功能点 4） ----------

  function isNarrow() {
    return window.innerWidth <= PANEL_WIDTH + COLLAPSE_MARGIN;
  }

  function onPageScroll() {
    if (spySuppressed && pinnedIndex >= 0) {
      var distanceToLanding = Math.abs(window.scrollY - pinnedLandingY);
      if (!pinnedArrived && distanceToLanding <= 8) {
        pinnedArrived = true;
      } else if (pinnedArrived && distanceToLanding > 8) {
        // 平滑滚动已经到达落点后又被外部手段移走（滚动条拖动 / 编辑器同步等），
        // 立即释放跳转钉住状态，不等 1s 锁定结束。
        cancelJump();
      }
    }
    // 抑制期结束后的任何滚动都视为用户/编辑器接管，释放跳转目标
    if (!spySuppressed && pinnedIndex >= 0) pinnedIndex = -1;
    scheduleUpdateActive();

    if (!spySuppressed && !userOverrodeAuto &&
        isNarrow() && userState === 'expanded' && !autoCollapsed) {
      autoCollapsed = true;
      applyState();
    }
    if (scrollEndTimer) clearTimeout(scrollEndTimer);
    scrollEndTimer = setTimeout(function () {
      scrollEndTimer = null;
      userOverrodeAuto = false;
      if (autoCollapsed) {
        autoCollapsed = false; // 恢复滚动前的状态（展开）
        applyState();
      }
    }, SCROLL_END_DELAY);
  }

  window.addEventListener('scroll', onPageScroll, { passive: true });
  window.addEventListener('resize', function () {
    scheduleUpdateActive();
  });

  // ---------- 预览内容更新时重建 ----------

  // VSCode Markdown 预览原地更新 DOM 后会在 window 上派发该 CustomEvent。
  window.addEventListener('vscode.markdown.updateContent', scheduleRebuild);

  // 旧版本 / 其他宿主只发送 updateContent 消息时同样能触发重建。
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (data && data.type === 'updateContent') scheduleRebuild();
  });

  // 兜底：非 VSCode 环境或编辑器之外的 DOM 变化（如图片异步加载不算节点变化）。
  var observer = new MutationObserver(function (mutations) {
    for (var i = 0; i < mutations.length; i++) {
      if (root.contains(mutations[i].target)) continue;
      scheduleRebuild();
      return;
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  function scheduleRebuild() {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(function () {
      rebuildTimer = null;
      rebuild();
    }, 100);
  }

  // ---------- 启动 ----------

  loadCollapsedKeys();
  loadPanelState();
  applyConfig();
  applyState();
  rebuild();
  updateProgress();
})();
