(function () {
  var el = document.getElementById('ps');
  function set(cls, text) { el.className = 'tag ' + cls; el.textContent = text; }
  function check() {
    fetch('/dashboard/' + SLUG + '/printer-status').then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d.hasIp) set('', 'Add the printer IP in Profile');
        else if (!d.connected) set('no', '🔴 Printer not connected');
        else if (!d.installed) set('', '🟠 Printer found, but not added in Windows');
        else set('ok', '🟢 Printer connected');
      })
      .catch(function () { set('', 'Status unknown'); });
  }
  check(); setInterval(check, 15000);
})();
