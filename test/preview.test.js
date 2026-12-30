'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'preview.js'), 'utf8');

const DEFAULT_HEADINGS = [
  { level: 1, text: '第一章', offset: 50 },
  { level: 2, text: '1.1 安装', offset: 500 },
  { level: 2, text: '1.2 基本操作', offset: 900 },
  { level: 3, text: '1.2.1 细节', offset: 1500 },
  { level: 2, text: '1.3 滚动归属', offset: 2000 },
  { level: 1, text: '第二章', offset: 2600 }
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
  }[ch]));
}

function createPreview(options = {}) {
  const headings = options.headings || DEFAULT_HEADINGS;
  const extraHtml = options.extraHtml || '';
  const bodyHtml = extraHtml + headings.map((h) => {
    const id = h.id ? ' id="' + escapeHtml(h.id) + '"' : '';
    return '<h' + h.level + id + '>' + escapeHtml(h.text) + '</h' + h.level + '>';
  }).join('\n');

  const dom = new JSDOM(
    '<!doctype html><html><head></head><body><main id="content">' + bodyHtml + '</main></body></html>',
    {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      url: 'https://floating-toc.test/preview'
    }
  );
  const { window } = dom;
  const { document } = window;

  const state = {
    scrollY: options.scrollY || 0,
    innerHeight: options.innerHeight || 800,
    innerWidth: options.innerWidth || 1000,
    scrollHeight: options.scrollHeight || 3000
  };

  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => state.scrollY });
  Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => state.innerHeight });
  Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => state.innerWidth });
  Object.defineProperty(document.documentElement, 'scrollHeight', {
    configurable: true,
    get: () => state.scrollHeight
  });

  const offsets = new WeakMap();
  const scrollCalls = [];
  const scrollToCalls = [];

  function trackHeading(el, offset) {
    offsets.set(el, offset);
    el.getBoundingClientRect = function () {
      const top = offsets.get(el) - state.scrollY;
      return {
        top, bottom: top + 32, left: 0, right: 100, width: 100, height: 32,
        x: 0, y: top, toJSON: function () { return {}; }
      };
    };
  }

  const content = document.getElementById('content');
  const headingEls = Array.from(content.querySelectorAll('h1, h2, h3, h4, h5, h6'));
  headings.forEach((h, i) => trackHeading(headingEls[i], h.offset));

  window.Element.prototype.scrollIntoView = function (opts) {
    scrollCalls.push({ el: this, options: opts });
    if (options.autoScroll !== false && /^H[1-6]$/.test(this.tagName)) {
      const top = offsets.get(this) || 0;
      const max = Math.max(0, state.scrollHeight - state.innerHeight);
      state.scrollY = Math.min(max, Math.max(0, top));
      window.dispatchEvent(new window.Event('scroll'));
    }
  };

  window.scrollTo = function (x, y) {
    scrollToCalls.push({ x, y });
    state.scrollY = typeof x === 'object' ? (x.top || 0) : y;
    window.dispatchEvent(new window.Event('scroll'));
  };

  if (options.storage) {
    Object.keys(options.storage).forEach((key) => {
      window.localStorage.setItem(key, options.storage[key]);
    });
  }

  window.eval(SOURCE);

  const root = document.getElementById('floating-toc');
  const list = root.querySelector('.ftoc-list');

  function scrollTo(y) {
    state.scrollY = y;
    window.dispatchEvent(new window.Event('scroll'));
  }

  function addHeading(level, text, offset, id) {
    const el = document.createElement('h' + level);
    if (id) el.id = id;
    el.textContent = text;
    trackHeading(el, offset);
    content.appendChild(el);
    return el;
  }

  function activeHeadingId() {
    const active = root.querySelector('.ftoc-item.ftoc-active');
    return active ? active.dataset.headingId : null;
  }

  function rowFor(el) {
    const row = Array.from(root.querySelectorAll('.ftoc-row'))
      .find((candidate) => candidate.dataset.headingId === el.id);
    assert.ok(row, 'no TOC row for heading ' + el.id);
    return row;
  }

  function clickItem(el) {
    const anchor = rowFor(el).querySelector('.ftoc-item-text');
    anchor.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  }

  function toggleFor(el) {
    return rowFor(el).querySelector('button.ftoc-toggle');
  }

  return {
    dom, window, document, state, offsets, scrollCalls, content, headingEls,
    scrollToCalls,
    root, list, trackHeading, scrollTo, addHeading, activeHeadingId, rowFor, clickItem,
    toggleFor, flush: (ms = 60) => sleep(ms || 60)
  };
}

test('assigns unique heading ids and keeps valid existing anchors', () => {
  const p = createPreview({
    extraHtml: '<div id="taken"></div>',
    headings: [
      { level: 1, text: '已有锚点', id: 'custom-anchor', offset: 50 },
      { level: 2, text: '自动编号', offset: 400 },
      { level: 2, text: '重复锚点', id: 'custom-anchor', offset: 800 },
      { level: 3, text: '被占用的 id', id: 'taken', offset: 1200 },
      { level: 3, text: '与插件根冲突', id: 'floating-toc', offset: 1600 }
    ]
  });

  const [h1, h2, h3, h4, h5] = p.headingEls;
  assert.equal(h1.id, 'custom-anchor');
  assert.match(h2.id, /^ftoc-1-/);
  assert.ok(h2.id.includes('自动编号'));
  assert.notEqual(h3.id, 'custom-anchor');
  assert.notEqual(h4.id, 'taken');
  assert.notEqual(h5.id, 'floating-toc');
  assert.equal(p.document.getElementById('floating-toc'), p.root);
  assert.equal(p.document.getElementById('taken').tagName, 'DIV');

  const ids = p.headingEls.map((el) => el.id);
  assert.equal(new Set(ids).size, ids.length);
  p.headingEls.forEach((el) => assert.equal(p.document.getElementById(el.id), el));

  const rows = Array.from(p.root.querySelectorAll('.ftoc-row'));
  assert.deepEqual(rows.map((row) => row.dataset.headingId), ids);
  const links = Array.from(p.root.querySelectorAll('.ftoc-item-text'));
  links.forEach((a, i) => {
    assert.equal(a.getAttribute('href'), '#' + encodeURIComponent(ids[i]));
  });
});

test('renders headings as a nested list built with a level stack', () => {
  const p = createPreview({
    headings: [
      { level: 1, text: 'A', offset: 50 },
      { level: 3, text: 'A1', offset: 300 },
      { level: 2, text: 'A2', offset: 600 },
      { level: 4, text: 'A2a', offset: 900 },
      { level: 1, text: 'B', offset: 1200 }
    ]
  });

  const topItems = Array.from(p.list.children);
  assert.equal(topItems.length, 2);
  assert.equal(topItems[0].querySelector('.ftoc-row .ftoc-item-text').textContent, 'A');
  assert.equal(topItems[1].querySelector('.ftoc-row .ftoc-item-text').textContent, 'B');

  const aChildren = topItems[0].querySelector(':scope > .ftoc-children').children;
  assert.equal(aChildren.length, 2);
  assert.equal(aChildren[0].querySelector('.ftoc-row .ftoc-item-text').textContent, 'A1');
  assert.equal(aChildren[1].querySelector('.ftoc-row .ftoc-item-text').textContent, 'A2');
  assert.equal(aChildren[1].querySelectorAll(':scope > .ftoc-children > .ftoc-item').length, 1);
  assert.equal(aChildren[1].querySelector(':scope > .ftoc-children .ftoc-item-text').textContent, 'A2a');
  assert.equal(aChildren[0].querySelector(':scope > .ftoc-children'), null);
});

test('highlights the heading that reached the viewport top edge and the last heading at page bottom', async () => {
  const p = createPreview();
  const ids = p.headingEls.map((el) => el.id);

  assert.equal(p.activeHeadingId(), ids[0]);

  p.scrollTo(499); // h2 top = 1 > 0
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[0]);

  p.scrollTo(500); // h2 top = 0 === top edge
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[1]);

  p.scrollTo(2200); // max scroll: last heading highlighted even before reaching the line
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[5]);

  p.scrollTo(0);
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[0]);
});

test('keeps the first heading highlighted at document top until the next heading reaches the top edge', async () => {
  const p = createPreview({
    headings: [
      { level: 1, text: '文档标题', offset: 10 },
      { level: 2, text: '第一章', offset: 50 },
      { level: 2, text: '第二章', offset: 700 }
    ],
    innerHeight: 800
  });
  const ids = p.headingEls.map((el) => el.id);

  // 文档顶部高亮第一个标题
  assert.equal(p.activeHeadingId(), ids[0]);
  p.scrollTo(0);
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[0]);

  // 第二个标题到达视口顶部后才切换
  p.scrollTo(11);
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[0]);

  p.scrollTo(50);
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[1]);

  p.scrollTo(0);
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[0]);
});

test('slow scrolling steps through dense top headings without skipping the first chapter', async () => {
  const p = createPreview({
    headings: [
      { level: 1, text: '文档标题', offset: 14 },
      { level: 2, text: '第一章', offset: 121 },
      { level: 2, text: '1.1 安装', offset: 178 },
      { level: 2, text: '1.2 基本操作', offset: 263 }
    ],
    innerHeight: 732
  });
  const ids = p.headingEls.map((el) => el.id);

  assert.equal(p.activeHeadingId(), ids[0]);
  p.scrollTo(120); // 第一章 top = 1
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[0]);
  p.scrollTo(121); // 第一章到达顶部
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[1]);
  p.scrollTo(177); // 1.1 top = 1
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[1]);
  p.scrollTo(178); // 1.1到达顶部
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[2]);
  p.scrollTo(0);
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[0]);
});

test('does not highlight the last heading at the bottom of a non-scrollable short document', async () => {
  const p = createPreview({
    headings: [
      { level: 1, text: '短文档一', offset: 50 },
      { level: 2, text: '短文档二', offset: 500 }
    ],
    scrollHeight: 700
  });
  assert.equal(p.activeHeadingId(), p.headingEls[0].id);
  p.scrollTo(0);
  await p.flush();
  assert.equal(p.activeHeadingId(), p.headingEls[0].id);
});

test('coalesces scroll events into one requestAnimationFrame computation', async () => {
  const p = createPreview();
  let reads = 0;
  p.headingEls.forEach((el) => {
    const original = el.getBoundingClientRect;
    el.getBoundingClientRect = function () {
      reads++;
      return original.call(this);
    };
  });

  p.scrollTo(300);
  p.scrollTo(600);
  p.scrollTo(900);
  p.scrollTo(1200);
  await p.flush();

  assert.equal(reads, p.headingEls.length);
  assert.ok(p.scrollCalls.some((call) =>
    call.el.classList.contains('ftoc-row') &&
    call.options && call.options.block === 'nearest'));
});

test('clicking a TOC item smooth-scrolls by heading id, locks the spy for 1s, then hands back on user input', async () => {
  const p = createPreview({ autoScroll: false });
  const target = p.headingEls[3];

  p.clickItem(target);
  assert.equal(p.state.scrollY, 0);
  assert.equal(p.activeHeadingId(), target.id);

  const jumpCall = p.scrollCalls[p.scrollCalls.length - 1];
  assert.equal(jumpCall.el, target);
  assert.equal(jumpCall.options.behavior, 'smooth');
  assert.equal(jumpCall.options.block, 'start');

  // 平滑滚动途中经过其他标题：锁定期间高亮不能被 scroll-spy 改掉
  p.scrollTo(700);
  await p.flush();
  assert.equal(p.activeHeadingId(), target.id);

  // 模拟平滑滚动到达目标；pin 让目标保持高亮直到用户主动滚动
  p.scrollTo(1500);
  await p.flush(1200);
  assert.equal(p.activeHeadingId(), target.id);

  // 用户滚轮滚动页面后取消 pin，高亮交还 scroll-spy
  const wheel = new p.window.WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
  p.content.dispatchEvent(wheel);
  p.scrollTo(900);
  await p.flush();
  assert.equal(p.activeHeadingId(), p.headingEls[2].id);
});

test('keeps a clicked near-bottom heading highlighted until the user scrolls', async () => {
  const p = createPreview({
    headings: [
      { level: 1, text: '一', offset: 50 },
      { level: 2, text: '二', offset: 500 },
      { level: 2, text: '三', offset: 900 },
      { level: 2, text: '四', offset: 1500 },
      { level: 2, text: '倒数第二', offset: 2400 },
      { level: 1, text: '最后', offset: 2800 }
    ]
  });
  const target = p.headingEls[4];

  p.clickItem(target);
  assert.equal(p.state.scrollY, 2200); // 页面被滚到底，几何上最后一条会更靠前
  await p.flush(1200);
  assert.equal(p.activeHeadingId(), target.id);

  const wheel = new p.window.WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
  p.content.dispatchEvent(wheel);
  await p.flush();
  assert.equal(p.activeHeadingId(), p.headingEls[5].id);
});

test('hands the highlight back on the first scroll after the jump lock, even without wheel input', async () => {
  const p = createPreview();
  const target = p.headingEls[3];

  p.clickItem(target);
  await p.flush(1200);
  assert.equal(p.activeHeadingId(), target.id);

  // 例如拖动滚动条：没有 wheel/keydown，但滚动本身代表用户接管
  p.scrollTo(900);
  await p.flush();
  assert.equal(p.activeHeadingId(), p.headingEls[2].id);
});

test('drops a stale jump pin if the page moved away from the landing position during the lock', async () => {
  const p = createPreview();
  const target = p.headingEls[3];

  p.clickItem(target);
  assert.equal(p.activeHeadingId(), target.id);

  // 模拟滚动条拖动 / 编辑器同步等不产生预览内输入事件的滚动：
  // 页面在锁定期间回到顶部，锁定结束后高亮应回到第一个标题。
  p.scrollTo(0);
  await p.flush();
  assert.equal(p.state.scrollY, 0);
  assert.equal(p.activeHeadingId(), p.headingEls[0].id);
});

test('user scrolling immediately cancels the jump lock so fast scrolls follow the page', async () => {
  const p = createPreview();
  const target = p.headingEls[3];

  p.clickItem(target);
  assert.equal(p.activeHeadingId(), target.id);

  // 锁定 1 秒尚未结束，用户就开始滚轮滚动/跳到顶部
  p.scrollToCalls.length = 0;
  const wheel = new p.window.WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
  p.content.dispatchEvent(wheel);
  // 用户输入时必须用瞬时滚动中止浏览器的平滑滚动动画
  assert.equal(p.scrollToCalls.length, 1);
  assert.equal(p.scrollToCalls[0].x.behavior, 'instant');
  assert.equal(p.scrollToCalls[0].x.top, 1500);
  assert.equal(p.state.scrollY, 1500);
  p.scrollTo(0);
  await p.flush();
  assert.equal(p.activeHeadingId(), p.headingEls[0].id);
});

test('pointer clicks release the TOC link focus so no focus ring lingers on the clicked item', () => {
  const p = createPreview();
  const target = p.headingEls[2];
  const anchor = p.rowFor(target).querySelector('.ftoc-item-text');

  // 鼠标按下阶段就阻止链接获得焦点，避免 mousedown→click 之间闪出焦点框
  const down = new p.window.MouseEvent('mousedown', {
    bubbles: true, cancelable: true, button: 0
  });
  anchor.dispatchEvent(down);
  assert.equal(down.defaultPrevented, true);

  anchor.focus();
  assert.equal(p.document.activeElement, anchor);
  anchor.dispatchEvent(new p.window.MouseEvent('click', {
    bubbles: true, cancelable: true, detail: 1
  }));
  assert.notEqual(p.document.activeElement, anchor);

  // 键盘激活（click detail 为 0）保留焦点环，保证键盘可达性
  anchor.focus();
  anchor.dispatchEvent(new p.window.MouseEvent('click', {
    bubbles: true, cancelable: true, detail: 0
  }));
  assert.equal(p.document.activeElement, anchor);
});

test('persists collapsed headings in localStorage and restores them in a new preview', async () => {
  const p = createPreview({
    headings: [
      { level: 1, text: '第一章', offset: 50 },
      { level: 2, text: '1.1 子节', offset: 500 },
      { level: 3, text: '1.1.1 孙节', offset: 900 }
    ]
  });
  const [h1] = p.headingEls;
  const toggle = p.toggleFor(h1);

  toggle.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const children = p.rowFor(h1).parentElement.querySelector(':scope > .ftoc-children');
  assert.ok(children.classList.contains('ftoc-hidden'));
  assert.equal(toggle.textContent, '▸');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');

  const saved = p.window.localStorage.getItem('floating-toc.collapsed');
  assert.ok(saved && JSON.parse(saved).length === 1);

  // 预览内容重建：折叠状态保留
  p.window.dispatchEvent(new p.window.CustomEvent('vscode.markdown.updateContent'));
  await p.flush(150);
  const rebuiltChildren = p.rowFor(h1).parentElement.querySelector(':scope > .ftoc-children');
  assert.ok(rebuiltChildren.classList.contains('ftoc-hidden'));
  assert.equal(p.toggleFor(h1).textContent, '▸');

  // 新开一个预览：从 localStorage 恢复
  const p2 = createPreview({
    headings: [
      { level: 1, text: '第一章', offset: 50 },
      { level: 2, text: '1.1 子节', offset: 500 },
      { level: 3, text: '1.1.1 孙节', offset: 900 }
    ],
    storage: { 'floating-toc.collapsed': saved }
  });
  const restoredChildren = p2.rowFor(p2.headingEls[0]).parentElement
    .querySelector(':scope > .ftoc-children');
  assert.ok(restoredChildren.classList.contains('ftoc-hidden'));
  assert.equal(p2.toggleFor(p2.headingEls[0]).textContent, '▸');
});

test('highlights the nearest visible ancestor when the active heading is folded away', async () => {
  const p = createPreview({
    headings: [
      { level: 1, text: '第一章', offset: 50 },
      { level: 2, text: '1.1 子节', offset: 500 },
      { level: 3, text: '1.1.1 孙节', offset: 900 }
    ]
  });
  const [h1, , h3] = p.headingEls;

  p.scrollTo(900);
  await p.flush();
  assert.equal(p.activeHeadingId(), h3.id);

  p.toggleFor(h1).dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(p.activeHeadingId(), h1.id);

  p.toggleFor(h1).dispatchEvent(new p.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(p.activeHeadingId(), h3.id);
});

test('keeps the active item visible in the TOC list while the pointer is over the TOC', async () => {
  const p = createPreview();
  const ids = p.headingEls.map((el) => el.id);

  // 鼠标停在 TOC 面板上（scrollOwner 变为 'toc'），随后用键盘/滚动条滚动页面
  p.root.dispatchEvent(new p.window.MouseEvent('mouseenter'));
  p.scrollCalls.length = 0;

  p.scrollTo(2200);
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[5]);
  let reveal = p.scrollCalls[p.scrollCalls.length - 1];
  assert.equal(reveal.el.dataset.headingId, ids[5]);
  assert.equal(reveal.options.block, 'nearest');

  p.scrollCalls.length = 0;
  p.scrollTo(0);
  await p.flush();
  assert.equal(p.activeHeadingId(), ids[0]);
  reveal = p.scrollCalls[p.scrollCalls.length - 1];
  assert.equal(reveal.el.dataset.headingId, ids[0]);
  assert.equal(reveal.options.block, 'nearest');
});

test('rebuilds on vscode.markdown.updateContent, preserving ids, list scroll and adding new headings', async () => {
  const p = createPreview({
    headings: [
      { level: 1, text: '第一章', offset: 50 },
      { level: 2, text: '1.1 安装', offset: 500 }
    ]
  });
  const oldIds = p.headingEls.map((el) => el.id);
  p.list.scrollTop = 42;

  p.headingEls[1].textContent = '1.1 安装（更新）';
  const added = p.addHeading(2, '1.2 新增小节', 800);

  p.window.dispatchEvent(new p.window.CustomEvent('vscode.markdown.updateContent'));
  await p.flush(150);

  const rows = Array.from(p.root.querySelectorAll('.ftoc-row .ftoc-item-text'));
  assert.deepEqual(rows.map((a) => a.textContent), ['第一章', '1.1 安装（更新）', '1.2 新增小节']);
  assert.equal(p.headingEls[0].id, oldIds[0]);
  assert.equal(p.headingEls[1].id, oldIds[1]);
  assert.ok(added.id);
  assert.equal(p.list.scrollTop, 42);
});

test('restores the panel expanded/collapsed state from localStorage', () => {
  const p = createPreview();
  assert.ok(!p.root.classList.contains('ftoc-collapsed'));
  p.root.querySelector('.ftoc-collapse').dispatchEvent(
    new p.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(p.root.classList.contains('ftoc-collapsed'));
  assert.equal(p.window.localStorage.getItem('floating-toc.panel'), 'collapsed');

  const p2 = createPreview({
    storage: { 'floating-toc.panel': 'collapsed' }
  });
  assert.ok(p2.root.classList.contains('ftoc-collapsed'));

  p2.root.querySelector('.ftoc-tab').dispatchEvent(
    new p2.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(!p2.root.classList.contains('ftoc-collapsed'));
  assert.equal(p2.window.localStorage.getItem('floating-toc.panel'), 'expanded');
});

test('auto-collapses on narrow viewports while scrolling and restores afterwards', async () => {
  const p = createPreview({ innerWidth: 350 });
  assert.ok(!p.root.classList.contains('ftoc-collapsed'));

  p.scrollTo(300);
  assert.ok(p.root.classList.contains('ftoc-collapsed'));
  await p.flush(320);
  assert.ok(!p.root.classList.contains('ftoc-collapsed'));
});

test('reveals the active item again when the panel re-expands after being hidden', async () => {
  const p = createPreview({ innerWidth: 350 });
  p.scrollTo(500);
  await p.flush();
  p.scrollCalls.length = 0;

  p.root.querySelector('.ftoc-collapse').dispatchEvent(
    new p.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(p.root.classList.contains('ftoc-collapsed'));
  assert.equal(p.scrollCalls.length, 0);

  p.root.querySelector('.ftoc-tab').dispatchEvent(
    new p.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(!p.root.classList.contains('ftoc-collapsed'));
  const reveal = p.scrollCalls[p.scrollCalls.length - 1];
  assert.equal(reveal.el.dataset.headingId, p.headingEls[1].id);
  assert.equal(reveal.options.block, 'nearest');
});

test('auto-collapse restore re-reveals the current highlight', async () => {
  const p = createPreview({ innerWidth: 350 });
  p.scrollTo(2200);
  await p.flush();
  assert.ok(p.root.classList.contains('ftoc-collapsed'));
  assert.equal(p.activeHeadingId(), p.headingEls[5].id);

  p.scrollCalls.length = 0;
  await p.flush(300);
  assert.ok(!p.root.classList.contains('ftoc-collapsed'));
  const reveal = p.scrollCalls[p.scrollCalls.length - 1];
  assert.equal(reveal.el.dataset.headingId, p.headingEls[5].id);
  assert.equal(reveal.options.block, 'nearest');
});

test('hides the panel when the document has no headings and rebuilds when one appears', async () => {
  const p = createPreview({ headings: [], scrollHeight: 300 });
  assert.equal(p.root.style.display, 'none');

  const h = p.addHeading(1, '后来出现的标题', 50);
  p.window.dispatchEvent(new p.window.CustomEvent('vscode.markdown.updateContent'));
  await p.flush(150);

  assert.equal(p.root.style.display, '');
  assert.equal(p.root.querySelectorAll('.ftoc-item').length, 1);
  assert.equal(p.activeHeadingId(), h.id);
});

test('updates the progress bar with the page scroll position', async () => {
  const p = createPreview();
  const bar = p.root.querySelector('.ftoc-progress-bar');
  assert.equal(bar.style.height, '0%');
  p.scrollTo(2200);
  await p.flush();
  assert.equal(bar.style.height, '100%');
});
