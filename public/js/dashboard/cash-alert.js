(function () {
  var box = document.getElementById('cashAlert'), title = document.title;
  function check() {
    fetch('/dashboard/' + SLUG + '/cash-pending').then(function (r) { return r.json(); }).then(function (list) {
      box.hidden = !list.length;
      box.textContent = list.map(function (o) { return '💵 Cash order ' + o.id + ' from ' + (o.customer || 'Customer') + ': Rs ' + o.total.toFixed(2); }).join(' | ') + ' (tap to view)';
      document.title = list.length ? '(' + list.length + ') Cash order - ' + title : title;
    }).catch(function () {});
  }
  box.onclick = function () { location.hash = 'orders'; location.reload(); };
  check(); setInterval(check, 5000);
})();
