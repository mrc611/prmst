(function () {
  var KEY = 'prime-theme';
  var SELECTOR = '[data-theme-toggle], [data-framer-name="Theme Toggle"]';

  function apply(theme) {
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.setAttribute('data-theme', theme);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }

  try {
    var stored = localStorage.getItem(KEY);
    if (stored === 'light' || stored === 'dark') apply(stored);
  } catch (e) {}

  function isDarkEffective() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t === 'dark') return true;
    if (t === 'light') return false;
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function sync() {
    var dark = isDarkEffective();
    document.querySelectorAll(SELECTOR).forEach(function (btn) {
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
      if (btn.hasAttribute('data-theme-toggle')) {
        btn.setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
      }
    });
  }

  function toggle() {
    var next = isDarkEffective() ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (e) {}
    apply(next);
    sync();
  }

  window.primeToggleTheme = toggle;

  // Capture phase so the Framer component's own handler does not also fire.
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest && e.target.closest(SELECTOR);
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    toggle();
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sync);
  } else {
    sync();
  }

  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var handler = function () { if (!document.documentElement.getAttribute('data-theme')) sync(); };
    if (mq.addEventListener) mq.addEventListener('change', handler);
    else if (mq.addListener) mq.addListener(handler);
  }

  // Re-sync when the Framer nav mounts or re-renders.
  var nav = document.querySelector('.site-nav-slot');
  if (window.MutationObserver && nav) {
    new MutationObserver(sync).observe(nav, { childList: true, subtree: true });
  }
  setTimeout(sync, 400);
})();
