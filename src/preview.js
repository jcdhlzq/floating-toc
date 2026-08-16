/**
 * Floating TOC — injected into VSCode's built-in Markdown preview webview
 * via the `markdown.previewScripts` contribution point.
 *
 * 功能：
 * 1. 展开 / 贴边吸附（吸附时显示竖排 “TOC” 标签），支持左/右边缘配置。
 * 2. 滚动归属切换：默认预览页响应滚轮；悬停/点击 TOC 面板后面板响应；
 *    移出面板或点击面板外部恢复预览页响应。
 * 3. 当前标题高亮（scroll-spy，含首/末标题边界处理），深浅色主题用 VSCode CSS 变量。
 * 4. 预览宽度 <= 面板宽度 + 余量 时，页面滚动期间自动吸附，滚动停止后恢复原状态。
 * 5. 标题折叠：含子标题的条目可折叠/展开子树，折叠状态跨内容重建保留。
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
  var ACTIVE_OFFSET = 80;         // scroll-spy 判定当前标题的顶部偏移（px）
  var JUMP_OFFSET = 88;           // 点击跳转后标题距视口顶部的距离（> ACTIVE_OFFSET，
                                  // 保证到达后标题处于“当前标题”判定区内）
  var LINE_HEIGHT = 16;           // wheel deltaMode=1（行）时的像素换算

  // 用户意图状态：'expanded' | 'collapsed'（吸附）
  var userState = 'expanded';
  // 窄屏滚动期间的临时吸附标记
  var autoCollapsed = false;
  // 滚动归属：'page' | 'toc'
  var scrollOwner = 'page';

  var headings = [];   // [{ el, level, key, parent, hasChildren, hidden, item, toggle }]
  var activeIndex = -1;      // scroll-spy 判定出的当前标题下标
  var activeItemIndex = -1;  // 实际带高亮样式的条目下标（可能是其可见祖先）
  var collapsedKeys = new Set(); // 已折叠条目的 key（跨 rebuild 保留）
  var scrollEndTimer = null;
  var rebuildTimer = null;
  var scrollRafPending = false;

  // 面板停靠边缘：由 --ftoc-position: left 的 computed style 判定
  // （用户可通过 markdown.styles 自定义 CSS 改为左停靠）
  var POSITION = 'right';

  // 程序性滚动（点击 TOC 条目跳转、TOC 滚轮驱动）期间：
  // 暂停 scroll-spy 更新与窄屏自动吸附，避免与平滑滚动/同步滚动打架。
  var spySuppressed = false;
  var spySuppressTimer = null;

  // 点击跳转跟随模式：锁定跳转目标，直到 scrollY 到达目标邻域且稳定后
  // 才交接给正常 scroll-spy。VSCode 预览滚动是双向同步的——我们 scrollTo
  // 后预览会 revealLine 给编辑器，编辑器光标位置又可能 updateView 回写
  // 预览位置，固定时长的抑制无法覆盖这种竞争。
  var pendingJump = null; // { index, targetY }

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

  // ---------- 状态切换 ----------

  function isCollapsed() {
    return userState === 'collapsed' || autoCollapsed;
  }

  function applyState() {
    root.classList.toggle('ftoc-collapsed', isCollapsed());
    if (isCollapsed() && scrollOwner === 'toc') {
      scrollOwner = 'page';
    }
  }

  function togglePanel() {
    noteUserAction();
    userState = isCollapsed() ? 'expanded' : 'collapsed';
    autoCollapsed = false;
    applyState();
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
  });

  collapseBtn.addEventListener('click', function () {
    noteUserAction();
    userState = 'collapsed';
    autoCollapsed = false;
    applyState();
  });

  // 快捷键：webview 内直接监听 keydown（预览聚焦时原生 DOM 事件可达，
  // 天然只响应当前聚焦的预览窗口；VSCode keybinding 对 webview 内按键不可靠）
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyT') {
      e.preventDefault();
      togglePanel();
    }
  });

  // 用户手动滚动（滚轮/键盘）立即取消跳转跟随，高亮交还 scroll-spy
  window.addEventListener('wheel', function () {
    if (pendingJump) cancelJump();
  }, { passive: true });
  document.addEventListener('keydown', function (e) {
    if (!pendingJump) return;
    var keys = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', 'Space'];
    if (keys.indexOf(e.key) !== -1 || keys.indexOf(e.code) !== -1) cancelJump();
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

  window.addEventListener('wheel', function (e) {
    if (isCollapsed()) return;
    // 悬停兜底：点击外部后鼠标仍在面板内时 mouseenter 不会重发，
    // 此时滚轮落在面板上仍应由 TOC 响应。
    if (root.contains(e.target)) scrollOwner = 'toc';
    if (scrollOwner !== 'toc') return;

    var delta = e.deltaY;
    if (e.deltaMode === 1) delta *= LINE_HEIGHT;            // 行 → 像素
    else if (e.deltaMode === 2) delta *= list.clientHeight; // 页 → 像素

    // 列表已滚到边界时不拦截，让页面接力滚动
    var atTop = list.scrollTop <= 0;
    var atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
    if ((delta < 0 && atTop) || (delta > 0 && atBottom)) return;

    e.preventDefault();
    list.scrollTop += delta;
    suppressSpyBriefly();
  }, { passive: false });

  // ---------- 程序性滚动抑制 ----------

  // suppressSpy 不是固定时长解除，而是等到滚动位置真正稳定后再解除，
  // 否则平滑滚动尚未结束时解除抑制，updateActive 会按滚动中途的位置
  // 错误覆盖点击跳转设置的高亮项。
  function suppressSpy(ms) {
    spySuppressed = true;
    if (spySuppressTimer) clearTimeout(spySuppressTimer);
    var lastY = window.scrollY;
    var started = Date.now();
    var check = function () {
      var y = window.scrollY;
      var moved = y !== lastY;
      lastY = y;
      // 位置仍在变化（平滑滚动中）→ 延期再查；稳定后解除抑制。
      // 兜底：最长抑制 5s，避免极端情况下永不恢复。
      if (moved && Date.now() - started < 5000) {
        spySuppressTimer = setTimeout(check, 150);
        return;
      }
      // 点击跳转跟随由 onJumpScroll 驱动释放，此处不解除抑制
      if (pendingJump) {
        spySuppressTimer = null;
        return;
      }
      spySuppressTimer = null;
      spySuppressed = false;
      updateActive(); // 抑制结束后按最终位置校正一次高亮
    };
    spySuppressTimer = setTimeout(check, ms);
  }

  function suppressSpyBriefly() {
    suppressSpy(300);
  }

  // ---------- 点击跳转跟随 ----------

  // 到达判定：进入目标邻域即视为到达（容差含 ACTIVE_OFFSET 缓冲，
  // 吸收编辑器↔预览同步回写造成的小幅过冲/回拉）。
  function jumpArrived() {
    return Math.abs(window.scrollY - pendingJump.targetY) <= 8 + ACTIVE_OFFSET;
  }

  function releaseJump() {
    var idx = pendingJump.index;
    pendingJump = null;
    spySuppressed = false;
    setActive(idx, false);      // 交接时仍高亮跳转目标
    scheduleUpdateActive();     // 之后恢复正常 scroll-spy
  }

  function cancelJump() {
    pendingJump = null;
    spySuppressed = false;
    updateActive();
  }

  function onJumpScroll() {
    if (!pendingJump) return;
    if (spySuppressTimer) clearTimeout(spySuppressTimer);
    // 未到达：继续跟随（高亮保持目标项，不触发自动吸附/进度移交）
    if (!jumpArrived()) return;
    // 已到达：确认滚动稳定后交接
    spySuppressTimer = setTimeout(function () {
      spySuppressTimer = null;
      if (pendingJump && jumpArrived()) releaseJump();
    }, 180);
  }

  // ---------- 标题折叠（功能点 5） ----------

  function isSubtreeCollapsed(h) {
    var p = h.parent;
    while (p !== -1) {
      if (collapsedKeys.has(headings[p].key)) return true;
      p = headings[p].parent;
    }
    return false;
  }

  function applyVisibility() {
    headings.forEach(function (h) {
      h.hidden = isSubtreeCollapsed(h);
      h.item.classList.toggle('ftoc-hidden', h.hidden);
      if (h.toggle) {
        h.toggle.textContent = collapsedKeys.has(h.key) ? '▸' : '▾';
      }
    });
  }

  function toggleCollapse(key) {
    if (collapsedKeys.has(key)) collapsedKeys.delete(key);
    else collapsedKeys.add(key);
    applyVisibility();
    // 当前高亮可能落入被折叠区域，重新计算实际高亮条目
    activeItemIndex = -1;
    setActive(activeIndex, false);
  }

  // ---------- TOC 构建 ----------

  function collectHeadings() {
    var els = document.querySelectorAll('h1, h2, h3, h4, h5, h6');
    var result = [];
    for (var i = 0; i < els.length; i++) {
      if (els[i].closest('#floating-toc')) continue;
      result.push(els[i]);
    }
    return result;
  }

  function rebuild() {
    var els = collectHeadings();
    var prevScrollTop = list.scrollTop;
    var prevActiveIndex = activeIndex;

    headings = [];
    list.innerHTML = '';
    if (!els.length) {
      root.style.display = 'none';
      return;
    }
    root.style.display = '';

    var minLevel = 6;
    els.forEach(function (el) {
      minLevel = Math.min(minLevel, parseInt(el.tagName.slice(1), 10));
    });

    var keyCounts = {};
    els.forEach(function (el, i) {
      var level = parseInt(el.tagName.slice(1), 10);
      var text = el.textContent;
      // key 用于跨 rebuild 保留折叠状态：级别+文本+同名序号
      var base = level + ':' + text;
      keyCounts[base] = (keyCounts[base] || 0) + 1;
      var key = base + '#' + keyCounts[base];

      // 最近的上级标题（向前找第一个级别更低的）
      var parent = -1;
      for (var j = headings.length - 1; j >= 0; j--) {
        if (headings[j].level < level) { parent = j; break; }
      }

      var item = document.createElement('li');
      item.className = 'ftoc-item ftoc-level-' + (level - minLevel);

      var textSpan = document.createElement('span');
      textSpan.className = 'ftoc-item-text';
      textSpan.textContent = text;
      textSpan.title = text;
      textSpan.addEventListener('click', function () {
        scrollOwner = 'toc';
        setActive(i, false);
        // 跳转目标锁定期望标题；spy 抑制到滚动稳定为止
        pendingJump = { index: i, targetY: Math.max(0, topOf(el) - JUMP_OFFSET) };
        suppressSpy(150);
        window.scrollTo({ top: pendingJump.targetY, behavior: 'smooth' });
      });

      headings.push({ el: el, level: level, key: key, parent: parent, item: item, toggle: null, hidden: false });
      item.appendChild(textSpan);
      list.appendChild(item);
    });

    // 有子标题的条目补折叠箭头，无子标题的补占位保持文字对齐
    for (var k = 0; k < headings.length; k++) {
      var h = headings[k];
      h.hasChildren = k + 1 < headings.length && headings[k + 1].level > h.level;
      var lead = document.createElement('span');
      if (h.hasChildren) {
        lead.className = 'ftoc-toggle';
        lead.textContent = collapsedKeys.has(h.key) ? '▸' : '▾';
        (function (key) {
          lead.addEventListener('click', function (e) {
            e.stopPropagation();
            toggleCollapse(key);
          });
        })(h.key);
        h.toggle = lead;
      } else {
        lead.className = 'ftoc-toggle ftoc-toggle-empty';
      }
      h.item.insertBefore(lead, h.item.firstChild);
    }

    applyVisibility();

    // 保留用户视角：列表滚动位置与（仍有效的）高亮项不因重建而丢失
    list.scrollTop = prevScrollTop;
    activeIndex = prevActiveIndex < headings.length ? prevActiveIndex : -1;
    activeItemIndex = -1;
    setActive(activeIndex, false);
  }

  function topOf(el) {
    return el.getBoundingClientRect().top + window.scrollY;
  }

  // ---------- 当前标题高亮（功能点 3） ----------

  function computeActiveIndex() {
    if (!headings.length) return -1;
    var idx = 0; // 未到第一个标题时，高亮第一个
    for (var i = 0; i < headings.length; i++) {
      // 实时读取位置：图片异步加载等导致布局变化时不依赖过期缓存
      if (headings[i].el.getBoundingClientRect().top <= ACTIVE_OFFSET) idx = i;
      else break;
    }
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
    var i = idx;
    while (i >= 0 && headings[i].hidden) i = headings[i].parent;
    return i;
  }

  function setActive(idx, scrollIntoView) {
    activeIndex = idx;
    var rep = idx >= 0 ? visibleRepresentative(idx) : -1;
    if (rep === activeItemIndex) return;
    if (activeItemIndex >= 0 && headings[activeItemIndex]) {
      headings[activeItemIndex].item.classList.remove('ftoc-active');
    }
    activeItemIndex = rep;
    if (rep >= 0 && headings[rep]) {
      var item = headings[rep].item;
      item.classList.add('ftoc-active');
      // 面板正被用户滚动时不打断，否则让高亮项保持可见
      if (scrollIntoView && scrollOwner !== 'toc') {
        item.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function updateActive() {
    setActive(computeActiveIndex(), true);
  }

  function scheduleUpdateActive() {
    if (scrollRafPending) return;
    scrollRafPending = true;
    requestAnimationFrame(function () {
      scrollRafPending = false;
      if (pendingJump) { onJumpScroll(); return; }
      if (!spySuppressed) updateActive();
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
    if (pendingJump) { onJumpScroll(); return; }
    scheduleUpdateActive();
    updateProgress();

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
    updateProgress();
  });

  // ---------- 预览内容更新时重建 ----------

  // VSCode Markdown 预览在编辑时原地更新 DOM，脚本不会重载，需监听变化。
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

  applyConfig();
  applyState();
  rebuild();
  updateProgress();
})();
