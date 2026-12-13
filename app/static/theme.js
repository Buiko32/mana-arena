(() => {
  'use strict';
  const key = 'mana-arena-theme';
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  let toggle;
  function apply(dark) {
    root.dataset.appearance = dark ? 'dark' : 'light';
    if (meta) meta.content = dark ? '#19191e' : '#efe3c4';
    if (toggle) {
      toggle.setAttribute('aria-checked', String(dark));
      toggle.title = dark ? 'Passa al tema chiaro' : 'Passa al tema scuro';
    }
  }
  function restore() {
    try { apply(localStorage.getItem(key) === 'dark'); }
    catch { apply(root.dataset.appearance === 'dark'); }
  }
  restore();
  document.addEventListener('DOMContentLoaded', () => {
    toggle = document.getElementById('theme-switch');
    if (!toggle) return;
    apply(root.dataset.appearance === 'dark');
    toggle.addEventListener('click', () => {
      apply(root.dataset.appearance !== 'dark');
      try { localStorage.setItem(key, root.dataset.appearance); }
      catch { /* Private browsing can restrict persistence. */ }
    });
  });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) restore();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) restore(); });
})();
