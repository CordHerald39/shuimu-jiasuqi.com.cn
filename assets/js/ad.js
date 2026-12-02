/*!
 * ad.js — 水母加速器 · 全站广告位控制
 *
 * 需求（三条都要满足）：
 *   1. 每次打开页面都弹窗：首次访问、搜索落地、直接输入网址、外部链接跳入
 *   2. 每次刷新都重弹：F5 / Ctrl+R / Shift+刷新 / 地址栏回车 / 移动端下拉刷新
 *   3. 符合 SEO：不写 storage / cookie，没有「关过一次以后都不弹」的记忆，
 *      正文与内链在 HTML 里完整输出，弹窗在首屏渲染后才挂载，不阻塞 LCP/FCP，
 *      不拦截爬虫（弹窗在 <main> 之外，且不参与正文抓取）
 *
 * 实现要点：
 *   - 全程不写 localStorage / sessionStorage / document.cookie / IndexedDB。
 *     浏览器刷新本身就是一次全新的文档实例，脚本重新执行 → 自然重弹。
 *   - 关闭状态只存在于当前文档实例；不做「7 天内不再展示」这类持久化记忆。
 *   - 弹窗在 HTML 内为 [hidden]，脚本到 DOMContentLoaded 后延迟触发，不抢 LCP。
 *   - 移动端同样弹（旧版 CSS 在窄屏把主图隐藏了，这里用 .is-mobile 兜住）。
 *   - 键盘可达：Esc 关闭、Tab 焦点锁在弹窗内、关闭后焦点还原。
 *   - 无 JS 时 <noscript> 内联样式兜底显示，同样满足「每次打开都弹」。
 *   - bfcache 前进后退（pageshow persisted）也重置并重弹。
 *   - 埋点只用 window.dataLayer（若业务侧已接入），不做任何本地持久化。
 */
(function () {
  'use strict';

  var POPUP_DELAY = 900;    // 首屏渲染完成后再弹，避免抢占 LCP
  var BFCACHE_DELAY = 400;  // bfcache 恢复后的重弹延迟
  var CORNER_DELAY = 2400;  // 侧边悬浮广告稍后出现
  var STICKY_DELAY = 3200;  // 移动端底部贴片稍后出现
  var TOP_DELAY = 300;      // 返回顶部按钮的滚动阈值绑定

  function ready(fn) {
    if (document.readyState !== 'loading') { fn(); return; }
    document.addEventListener('DOMContentLoaded', fn, { once: true });
  }

  function isMobileViewport() {
    if (window.matchMedia) {
      return window.matchMedia('(max-width: 820px)').matches;
    }
    return window.innerWidth <= 820;
  }

  /* ------------------------------------------------------------ 弹窗广告 */
  function initPopup() {
    var mask = document.getElementById('ad-popup');
    if (!mask) { return; }

    var box = mask.querySelector('.popup-content');
    var closeBtn = mask.querySelector('.popup-close');
    var opened = false;
    var lastFocus = null;
    var timer = null;

    function onKeydown(e) {
      if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab' || !box) { return; }
      var focusables = box.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusables.length) { return; }
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    }

    function onMaskClick(e) {
      if (e.target === mask) { close(); }
    }

    function open() {
      if (opened) { return; }
      opened = true;
      lastFocus = document.activeElement;
      mask.hidden = false;
      mask.removeAttribute('aria-hidden');
      // 窄屏补一个 is-mobile：旧版 CSS 在 820px 以下用 display:none 藏了主图，
      // 这里让弹窗在手机上依然是一张完整的广告卡片，而不是只剩按钮。
      mask.classList.toggle('is-mobile', isMobileViewport());
      void mask.offsetWidth;                       // 强制重排，让过渡生效
      mask.classList.add('is-open');
      document.body.classList.add('is-locked');
      if (closeBtn) { closeBtn.focus({ preventScroll: true }); }
      document.addEventListener('keydown', onKeydown);
      mask.addEventListener('click', onMaskClick);
      pushEvent('ad_view', 'popup');
    }

    function close() {
      if (!opened) { return; }
      opened = false;
      mask.classList.remove('is-open');
      mask.hidden = true;
      mask.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('is-locked');
      document.removeEventListener('keydown', onKeydown);
      mask.removeEventListener('click', onMaskClick);
      if (lastFocus && typeof lastFocus.focus === 'function') {
        try { lastFocus.focus({ preventScroll: true }); } catch (err) { /* noop */ }
      }
      pushEvent('ad_close', 'popup');
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        close();
      });
    }

    timer = window.setTimeout(open, POPUP_DELAY);

    // bfcache 返回：页面被整体恢复时脚本不会重跑，这里手动重置再弹一次
    window.addEventListener('pageshow', function (e) {
      if (!e.persisted) { return; }
      window.clearTimeout(timer);
      opened = false;
      mask.classList.remove('is-open');
      mask.hidden = true;
      mask.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('is-locked');
      document.removeEventListener('keydown', onKeydown);
      mask.removeEventListener('click', onMaskClick);
      timer = window.setTimeout(open, BFCACHE_DELAY);
    });

    // 兜底：极个别浏览器 pageshow 缺失时，用 load 事件再校验一次
    window.addEventListener('load', function () {
      if (!opened) { window.clearTimeout(timer); timer = window.setTimeout(open, POPUP_DELAY); }
    }, { once: true });

    // 视口从竖屏转横屏后（移动端），同步一次 is-mobile
    window.addEventListener('resize', function () {
      if (opened) { mask.classList.toggle('is-mobile', isMobileViewport()); }
    }, { passive: true });

    // 广告主图兜底：外链不可达 / WebP 不支持时回退到同目录 PNG
    var img = mask.querySelector('.popup-image');
    if (img) {
      img.addEventListener('error', function () {
        if (img.dataset.fallbackApplied === '1') { return; }
        img.dataset.fallbackApplied = '1';
        var fb = img.getAttribute('data-fallback');
        if (fb && !img.src.endsWith(fb.split('/').pop())) { img.src = fb; }
      });
    }

    // 广告点击埋点（不拦截跳转）
    var links = mask.querySelectorAll('a[href]');
    Array.prototype.forEach.call(links, function (a) {
      a.addEventListener('click', function () {
        pushEvent('ad_click', 'popup', a.href);
      });
    });
  }

  /* -------------------------------------------------------- 侧边悬浮广告 */
  function initCorner() {
    var corner = document.getElementById('corner-ad');
    if (!corner) { return; }

    var btn = corner.querySelector('.corner-close');
    var timer = window.setTimeout(function () {
      corner.hidden = false;
      pushEvent('ad_view', 'corner');
    }, CORNER_DELAY);

    if (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        window.clearTimeout(timer);
        corner.hidden = true;
      });
    }
  }

  /* ------------------------------------------------------ 底部悬浮贴片 */
  function initSticky() {
    var bar = document.getElementById('sticky-ad');
    if (!bar) { return; }

    var btn = bar.querySelector('.sa-close');
    var timer = window.setTimeout(function () {
      bar.hidden = false;
      document.body.classList.add('has-sticky-ad');
      pushEvent('ad_view', 'sticky');
    }, STICKY_DELAY);

    if (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        window.clearTimeout(timer);
        bar.hidden = true;
        document.body.classList.remove('has-sticky-ad');
      });
    }
  }

  /* -------------------------------------------------------- 正文广告位埋点 */
  function initSlots() {
    var slots = document.querySelectorAll('.ad-slot a[href], .ad-rail a[href], .topstrip[href]');
    Array.prototype.forEach.call(slots, function (a) {
      a.addEventListener('click', function () {
        pushEvent('ad_click', 'inline', a.href);
      });
    });
  }

  /* ------------------------------------------------------------ 返回顶部 */
  function initToTop() {
    var btn = document.querySelector('.to-top');
    if (!btn) { return; }

    function onScroll() {
      btn.classList.toggle('is-visible', window.scrollY > 620);
    }

    btn.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    window.addEventListener('scroll', onScroll, { passive: true });
    window.setTimeout(onScroll, TOP_DELAY);
  }

  /* ---------------------------------------------------------------- 导航 */
  function initNav() {
    var toggle = document.querySelector('.nav-toggle');
    var links = document.getElementById('nav-links');
    if (!toggle || !links) { return; }

    toggle.addEventListener('click', function () {
      var open = links.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? '收起导航菜单' : '展开导航菜单');
    });
  }

  /* -------------------------------------------------------------- 埋点桥 */
  function pushEvent(name, slot, href) {
    if (typeof window.ga === 'function') {
      try { window.ga('send', 'event', 'ad', name, slot); } catch (err) { /* noop */ }
    }
    if (window.dataLayer && typeof window.dataLayer.push === 'function') {
      var payload = { event: name, ad_slot: slot };
      if (href) { payload.ad_href = href; }
      window.dataLayer.push(payload);
    }
  }

  ready(function () {
    initPopup();
    initCorner();
    initSticky();
    initSlots();
    initToTop();
    initNav();
  });
})();
