// Runs in the customer's browser
(function () {
  var doc = null, turn = 0;
  async function preview() {
    var mine = ++turn, box = $('preview'), f = $('file').files[0];
    box.innerHTML = '';
    if (!f) return;
    if (f.type !== 'application/pdf') {
      box.innerHTML = '<img src="' + URL.createObjectURL(f) + '" alt="Preview" style="max-width:100%;max-height:360px">';
      return;
    }
    if (!window.pdfjsLib || !doc) return;
    var list = parseRange($('range').value, doc.numPages);
    for (var i = 0; i < list.length && i < 6; i++) {
      var page = await doc.getPage(list[i] + 1);
      var view = page.getViewport({ scale: 220 / page.getViewport({ scale: 1 }).width });
      var cv = document.createElement('canvas');
      cv.width = view.width; cv.height = view.height;
      cv.style.cssText = 'max-width:46%;margin:4px;border:1px solid #cfd6df';
      await page.render({ canvasContext: cv.getContext('2d'), viewport: view }).promise;
      if (mine !== turn) return;
      box.appendChild(cv);
    }
    if (list.length > 6) box.insertAdjacentHTML('beforeend', '<p>Showing the first 6 of ' + list.length + ' chosen pages.</p>');
  }
  $('file').addEventListener('change', async function () {
    var f = this.files[0]; doc = null;
    if (f && f.type === 'application/pdf' && window.pdfjsLib) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      try { doc = await pdfjsLib.getDocument({ data: await f.arrayBuffer(), isEvalSupported: false }).promise; } catch (e) {}
    }
    preview();
  });
  update = function () {
    var sel = pages ? parseRange($('range').value, pages).length : 0;
    var n = Math.ceil(sel / Number($('nup').value)), c = Number($('copies').value) || 0;
    var rate = RATES[$('mode').value + '_' + $('sides').value];
    $('total').textContent = 'Rs ' + (n * c * rate).toFixed(2);
    $('detail').innerHTML = n ? say('detail', { p: n, c: c, r: rate }) : say(reading ? 'reading' : 'choose');
    $('pay').disabled = !n || c < 1;
  };
  ['mode', 'sides', 'copies', 'nup'].forEach(function (i) { $(i).oninput = function () { update(); }; });
  $('range').oninput = function () { update(); preview(); };
  $('nup').addEventListener('change', function () { $('orient').value = this.value === '2' ? 'landscape' : 'portrait'; });
  $('pay').onclick = async function () {
    $('pay').disabled = true;
    var fd = new FormData();
    fd.append('file', $('file').files[0]);
    ['mode', 'sides', 'copies', 'range', 'nup', 'orient', 'paper', 'method'].forEach(function (i) { fd.append(i, $(i).value); });
    fd.append('customer', $('cname').value || 'Customer');
    var d;
    try { d = await (await fetch('/s/' + SLUG + '/order', { method: 'POST', body: fd })).json(); } catch (e) { d = {}; }
    if (!d.id) { $('msg').textContent = d.error || 'Could not place the order. Try again.'; $('pay').disabled = false; return; }
    if (!d.rzp) { $('msg').textContent = 'Order ' + d.id + ': pay cash at the counter. It prints after the owner accepts.';
        watch(d.id); return; }
    var paid = false;
    d.rzp.handler = async function (r) {
      paid = true;
      $('msg').textContent = 'Confirming your payment...';
      r.id = d.id;
      var j = {};
      try { j = await (await fetch('/s/' + SLUG + '/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) })).json(); } catch (e) {}
      if (j.id) { $('msg').textContent = 'Payment received. Printing order ' + j.id + '.'; watch(j.id); }
      else $('msg').textContent = 'Could not confirm the payment. If money was taken, tell the shop owner.';
    };
    d.rzp.modal = { ondismiss: function () { if (!paid) { $('msg').textContent = 'Payment cancelled.'; $('pay').disabled = false; } } };
    new Razorpay(d.rzp).open();
  };
  update();
})();
