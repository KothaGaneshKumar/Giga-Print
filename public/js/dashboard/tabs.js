(function () {
  var TABS = ['orders', 'income', 'rates', 'profile'], cur = 0;
  var $ = function (id) { return document.getElementById(id); };
  function show(i, animate) {
    var prev = cur; cur = i;
    TABS.forEach(function (t, k) {
      var p = $('p-' + t), b = document.querySelector('.tb[data-t="' + t + '"]');
      p.classList.remove('on', 'fwd', 'back');
      b.classList.toggle('act', k === i);
      b.setAttribute('aria-selected', k === i ? 'true' : 'false');
      if (k === i) { p.classList.add('on'); if (animate) p.classList.add(i >= prev ? 'fwd' : 'back'); }
    });
    history.replaceState(null, '', location.pathname + location.search + '#' + TABS[i]);
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('.tb').forEach(function (b) {
    b.onclick = function () { show(TABS.indexOf(b.getAttribute('data-t')), true); };
  });
  $('pv').onclick = function () { if (cur > 0) show(cur - 1, true); };
  $('nx').onclick = function () { if (cur < TABS.length - 1) show(cur + 1, true); };
  document.addEventListener('keydown', function (e) {
    var tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if (e.key === 'ArrowRight' && cur < TABS.length - 1) show(cur + 1, true);
    if (e.key === 'ArrowLeft' && cur > 0) show(cur - 1, true);
  });
  var i0 = TABS.indexOf(location.hash.slice(1));
  show(i0 < 0 ? 0 : i0, false);
  // Refresh every 20 seconds so new orders appear, but never while the owner is typing
  setInterval(function () { var a = document.activeElement; if (cur === 0 && (!a || a === document.body)) location.reload(); }, 20000);
})();
