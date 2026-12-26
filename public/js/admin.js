document.querySelectorAll('[data-n]').forEach(function (e) {
  var end = +e.dataset.n, start = performance.now();
  (function step(now) {
    var p = Math.max(0, Math.min(1, (now - start) / 900));
    e.textContent = (end * p).toFixed(+e.dataset.m ? 2 : 0);
    if (p < 1) requestAnimationFrame(step);
  })(start);
});
document.querySelectorAll('[data-r]').forEach(function (a) {
  a.addEventListener('click', function () {
    fetch(a.dataset.r, { method: 'POST', body: new URLSearchParams({ token: ADMIN_TOKEN }), keepalive: true, redirect: 'manual' });
  });
});
setInterval(function () { if (!document.querySelector('details[open]') && document.activeElement.tagName !== 'INPUT') location.reload(); }, 60000);
