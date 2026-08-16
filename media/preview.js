/**
 * Floating TOC — injected into VSCode's built-in Markdown preview webview
 * via the `markdown.previewScripts` contribution point.
 *
 * 功能：
 * 1. 展开 / 右贴边吸附（吸附时显示竖排 “TOC” 标签）。
 * 2. 滚动归属切换：默认预览页响应滚轮；悬停/点击 TOC 面板后面板响应；
 *    移出面板或点击面板外部恢复预览页响应。
 * 3. 当前标题高亮（scroll-spy，含首/末标题边界处理），深浅色主题用 VSCode CSS 变量。
 * 4. 面板宽 300px；预览宽度 <= 350px 时，页面滚动期间自动吸附，滚动停止后恢复原状态。
 */
(function () {
  'use strict';

  var PANEL_WIDTH = 300;          // 面板宽度阈值（px）
  var COLLAPSE_MARGIN = 50;       // 额外余量（px）
  var SCROLL_END_DELAY = 250;     // 判定“滚动结束”的防抖时间（ms）
  var ACTIVE_OFFSET = 80;         // scroll-spy 判定当前标题的顶部偏移（px）
  var LINE_HEIGHT = 16;           // wheel deltaMode=1（行）时的像素换算

  // 用户意图状态：'expanded' | 'collapsed'（吸附）
  var userState = 'expanded';
  // 窄屏滚动期间的临时吸附标记
  var autoCollapsed = false;
  // 滚动归属：'page' | 'toc'
  var scrollOwner = 'page';

  var headings = [];   // [{ el, level, item }]
  var activeIndex = -1;
  var scrollEndTimer = null;
  var rebuildTimer = null;
  var scrollRafPending = false;

  // 程序性滚动（点击 TOC 条目跳转、TOC 滚轮驱动）期间：
  // 暂停 scroll-spy 更新与窄屏自动吸附，避免与平滑滚动/同步滚动打架。
  var spySuppressed = false;
  var spySuppressTimer = null;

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
  collapseBtn.textContent = '»';
  header.appendChild(title);
  header.appendChild(collapseBtn);

  var list = document.createElement('ul');
  list.className = 'ftoc-list';

  panel.appendChild(header);
  panel.appendChild(list);
  root.appendChild(tab);
  root.appendChild(panel);
  document.body.appendChild(root);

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

  function suppressSpy(ms) {
    spySuppressed = true;
    if (spySuppressTimer) clearTimeout(spySuppressTimer);
    spySuppressTimer = setTimeout(function () {
      spySuppressTimer = null;
      spySuppressed = false;
      updateActive(); // 抑制结束后按最终位置校正一次高亮
    }, ms);
  }

  function suppressSpyBriefly() {
    suppressSpy(300);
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

    els.forEach(function (el, i) {
      var level = parseInt(el.tagName.slice(1), 10);
      var item = document.createElement('li');
      item.className = 'ftoc-item ftoc-level-' + (level - minLevel);
      item.textContent = el.textContent;
      item.title = el.textContent;
      item.addEventListener('click', function () {
        scrollOwner = 'toc';
        setActive(i, false);
        suppressSpy(600); // 平滑滚动期间不抢高亮、不触发窄屏自动吸附
        window.scrollTo({ top: topOf(el) - 12, behavior: 'smooth' });
      });
      list.appendChild(item);
      headings.push({ el: el, level: level, item: item });
    });

    // 保留用户视角：列表滚动位置与（仍有效的）高亮项不因重建而丢失
    list.scrollTop = prevScrollTop;
    activeIndex = prevActiveIndex < headings.length ? prevActiveIndex : -1;
    if (activeIndex >= 0) headings[activeIndex].item.classList.add('ftoc-active');
    updateActive();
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

  function setActive(idx, scrollIntoView) {
    if (idx === activeIndex) return;
    if (activeIndex >= 0 && headings[activeIndex]) {
      headings[activeIndex].item.classList.remove('ftoc-active');
    }
    activeIndex = idx;
    if (idx >= 0 && headings[idx]) {
      var item = headings[idx].item;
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
      if (!spySuppressed) updateActive();
    });
  }

  // ---------- 窄屏自动吸附（功能点 4） ----------

  function isNarrow() {
    return window.innerWidth <= PANEL_WIDTH + COLLAPSE_MARGIN;
  }

  function onPageScroll() {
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

  applyState();
  rebuild();
})();
