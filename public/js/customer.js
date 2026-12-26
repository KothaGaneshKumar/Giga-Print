// Customer upload page. SLUG, RATES and CAN are set by the page.
var pages = 0, reading = false;
var $ = function (id) { return document.getElementById(id); };

// English text, with the second language in smaller text below it
function say(k, vars) {
  function f(c) { var x = L(c, k); for (var v in (vars || {})) x = x.split('{' + v + '}').join(vars[v]); return x; }
  var e = f('en');
  if (SEC === 'en') return e;
  var s = f(SEC);
  return s === e ? e : e + '<small class="sec">' + s + '</small>';
}
function chip(m, sd) {
  var k = m + '+' + sd, r = ': Rs ' + RATES[m + '_' + sd];
  var e = L('en', k) + r, s = SEC === 'en' ? '' : L(SEC, k) + r;
  return '<span class="chip">' + e + (s && s !== e ? '<small class="sec">' + s + '</small>' : '') + '</span>';
}
function drawChips() {
  var html = '';
  ['bw', 'color'].forEach(function (m) {
    if (m === 'color' && !CAN.color) return;
    ['single', 'double'].forEach(function (sd) {
      if (sd === 'double' && !CAN.duplex) return;
      html += chip(m, sd);
    });
  });
  $('chips').innerHTML = html;
}
function update() {
  var rate = RATES[$('mode').value + '_' + $('sides').value];
  var copies = Number($('copies').value) || 0;
  $('total').textContent = 'Rs ' + (pages * copies * rate).toFixed(2);
  $('detail').innerHTML = pages > 0 ? say('detail', { p: pages, c: copies, r: rate }) : say(reading ? 'reading' : 'choose');
  $('pay').disabled = pages < 1 || copies < 1;
}
$('mode').oninput = update; $('sides').oninput = update; $('copies').oninput = update;

$('file').onchange = async function () {
  reading = true; pages = 0; update();
  var fd = new FormData(); fd.append('file', $('file').files[0]);
  var r = await fetch('/pages', { method: 'POST', body: fd });
  var d = await r.json(); reading = false; pages = d.pages || 0; update();
};

// The thank-you card: English first, then the owner's second language
function block(code, keys) {
  var html = '<div class="blk">';
  keys.forEach(function (k, i) { var x = L(code, k); html += (i === 0 ? '<h3>' : '<p>') + x + (i === 0 ? '</h3>' : '</p>'); });
  return html + '</div>';
}
function showNotice(keys, bad) {
  var html = block('en', keys);
  if (SEC !== 'en') html += block(SEC, keys);
  $('notice').innerHTML = '<div class="note' + (bad ? ' bad' : '') + '">' + html + '</div>';
  if (navigator.vibrate) navigator.vibrate(bad ? [200, 100, 200] : 300);
}

// Check the order every 3 seconds until the print finishes or fails
function watch(id) {
  var tries = 0;
  var timer = setInterval(async function () {
    tries++;
    try {
      var r = await fetch('/order-status/' + id);
      var d = await r.json();
      if (d.status === 'Printed') { clearInterval(timer); $('msg').innerHTML = ''; showNotice(['thanks', 'ready', 'visit'], false); }
      else if (/failed|expired|Rejected/.test(d.status)) { clearInterval(timer); $('msg').innerHTML = ''; showNotice(['problem'], true); }
    } catch (e) {}
    if (tries > 1200) clearInterval(timer);
  }, 3000);
}

drawChips(); update();
