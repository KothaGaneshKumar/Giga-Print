(function () {
  var M = MODELS;
  var $ = function (id) { return document.getElementById(id); };
  function show(id, on) { $(id).style.display = on ? '' : 'none'; }
  function sync() {
    var c = $('pc').checked, d = $('pd').checked;
    show('rBwS', true); show('rBwD', d); show('rCS', c); show('rCD', c && d);
  }
  $('pm').onchange = function () {
    var m = M[$('pm').value];
    if ($('pm').value !== 'other' && m) { $('pc').checked = m.color; $('pd').checked = m.duplex; }
    sync();
  };
  $('pc').onchange = sync; $('pd').onchange = sync;
  sync();
})();
