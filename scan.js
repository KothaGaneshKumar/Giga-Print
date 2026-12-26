// Guest-first customer flow: QR code -> /scan/:shopId -> upload -> settings -> pay.
// No login, no site header or footer. Files live only as long as the session or order needs them.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const multer = require('multer');
const { nanoid } = require('nanoid');
const { PDFDocument } = require('pdf-lib');

const SESSION_MS = 30 * 60 * 1000;
const SOFFICE = process.env.SOFFICE_PATH ||
  (process.platform === 'win32' ? 'C:\\Program Files\\LibreOffice\\program\\soffice.exe' : 'soffice');

module.exports = ({ app, shops, LANGS, esc, parseRange, imageToPdf }) => {
  const sessions = new Map(); // token -> { slug, expires, path, name, pages }
  const upload = multer({ dest: 'uploads/', limits: { fileSize: 25 * 1024 * 1024, files: 1 } }).single('file');
  const remove = (...files) => files.forEach((f) => f && fs.rm(f, { force: true }, () => {}));

  const session = (token, slug) => {
    const s = sessions.get(String(token || ''));
    return s && s.slug === slug && s.expires > Date.now() ? s : null;
  };

  setInterval(() => {
    for (const [token, s] of sessions) {
      if (s.expires <= Date.now()) { remove(s.path); sessions.delete(token); }
    }
  }, 60 * 1000).unref();

  // The first bytes show what the file really is
  const kind = (file, name) => {
    const fd = fs.openSync(file, 'r'), b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0); fs.closeSync(fd);
    const h = b.toString('hex');
    if (h === '25504446') return 'pdf';
    if (h === '89504e47') return 'png';
    if (h.startsWith('ffd8ff')) return 'jpg';
    if (h === '504b0304' && /\.docx$/i.test(name)) return 'docx';
    return '';
  };

  // LibreOffice can only run one conversion at a time on a profile, so queue them
  let queue = Promise.resolve();
  const docxToPdf = (file) => {
    const job = queue.then(() => new Promise((ok, bad) => {
      const input = path.resolve(file + '.docx');
      fs.renameSync(file, input);
      const profile = pathToFileURL(path.resolve('lo-profile')).href;
      execFile(SOFFICE, ['-env:UserInstallation=' + profile, '--headless', '--convert-to', 'pdf', '--outdir', path.dirname(input), input],
        { timeout: 60000 }, (err) => {
          remove(input);
          const out = path.resolve(file + '.pdf');
          if (err || !fs.existsSync(out)) { console.log('DOCX conversion failed:', err ? err.message : 'no output'); return bad(new Error('docx')); }
          ok(out);
        });
    }));
    queue = job.catch(() => {});
    return job;
  };

  app.post('/scan/:slug/upload', (req, res) => {
    // Check the token before accepting any bytes
    const sess = session(req.get('X-Scan-Token'), req.params.slug);
    if (!sess) return res.status(401).json({ error: 'expired' });
    upload(req, res, async (err) => {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'size' : 'errRead' });
      if (!req.file) return res.status(400).json({ error: 'errMissing' });
      const raw = req.file.path;
      let pdf;
      try {
        const type = kind(raw, req.file.originalname);
        if (!type) { remove(raw); return res.status(400).json({ error: 'errType' }); }
        if (type === 'pdf') pdf = raw;
        else if (type === 'docx') pdf = await docxToPdf(raw);
        else pdf = await imageToPdf({ path: raw, mimetype: type === 'png' ? 'image/png' : 'image/jpeg' });
        if (pdf !== raw) remove(raw);
        const pages = (await PDFDocument.load(fs.readFileSync(pdf))).getPageCount();
        // multer reads names as latin1, so turn non-English names back into UTF-8
        const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        remove(sess.path); // replaces an earlier upload
        Object.assign(sess, { path: pdf, name, pages, expires: Date.now() + SESSION_MS });
        res.json({ name, pages });
      } catch (e) {
        remove(raw, pdf);
        res.status(400).json({ error: 'errRead' });
      }
    });
  });

  // Preview, only for the session that uploaded the file
  app.get('/scan/:slug/file', (req, res) => {
    const sess = session(req.get('X-Scan-Token'), req.params.slug);
    if (!sess || !sess.path) return res.sendStatus(404);
    res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'application/pdf' });
    res.sendFile(path.resolve(sess.path));
  });

  // /s/:slug keeps QR posters that are already printed working, without a redirect
  app.get(['/scan/:slug', '/s/:slug'], (req, res) => {
    const slug = req.params.slug, s = Object.prototype.hasOwnProperty.call(shops, slug) && shops[slug];
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin' });
    if (!s || s.paid === false) {
      return res.status(404).send('<meta name="viewport" content="width=device-width"><h2 style="font-family:sans-serif;text-align:center;margin-top:20vh">This shop is not available.<br><small>Please ask at the counter.</small></h2>');
    }
    const token = nanoid(32);
    sessions.set(token, { slug, expires: Date.now() + SESSION_MS });
    res.send(view({ slug, s, token }));
  });

  function view({ slug, s, token }) {
    const sec = LANGS[s.lang] ? s.lang : 'en';
    // English, with the shop's second language underneath
    const t = (k) => {
      const e = LANGS.en[k], o = LANGS[sec][k];
      return esc(e) + (o && o !== e ? `<small>${esc(o)}</small>` : '');
    };
    const pick = (keys) => Object.fromEntries(keys.map((k) => [k, [LANGS.en[k], sec === 'en' ? '' : LANGS[sec][k]]]));
    const cfg = {
      slug, token,
      rates: { bw_single: s.rateBwSingle, bw_double: s.rateBwDouble, color_single: s.rateColorSingle, color_double: s.rateColorDouble },
      text: pick(['choose', 'reading', 'detail', 'errType', 'errRead', 'errMissing', 'sending', 'verifying', 'payCancelled', 'payFailed', 'errPay', 'thanks', 'ready', 'problem']),
    };
    const radio = (name, value, label, on) =>
      `<label><input type="radio" name="${name}" value="${value}"${on ? ' checked' : ''}><span>${label}</span></label>`;
    const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(s.name)}</title>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@400;600;800&display=swap" rel="stylesheet">
<style>
:root{--bg:#eef1f4;--card:#fff;--ink:#14213d;--mu:#5b6678;--ln:#cfd6df;--c:#0093c9;--m:#d6006f;--y:#ffc700}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 16px/1.5 "Bricolage Grotesque",system-ui,sans-serif}
.strip{height:6px;background:linear-gradient(90deg,var(--c) 33%,var(--m) 33% 66%,var(--y) 66%)}
main{max-width:520px;margin:auto;padding:16px 14px 210px}
h1{font-size:1.5rem;margin:0;line-height:1.2;overflow-wrap:anywhere}
header p{margin:2px 0 16px;color:var(--mu);font-size:14px}
small{display:block;font-weight:400;font-size:.8em;opacity:.8;line-height:1.35}
[hidden]{display:none!important}
#drop{display:block;background:var(--card);border:2px dashed var(--c);border-radius:14px;padding:34px 16px;text-align:center;cursor:pointer;font-weight:600}
#drop.over,#drop:focus-within{border-style:solid;outline:3px solid var(--c);outline-offset:2px}
#drop.has{padding:14px 16px;border-width:1.5px}
#drop b{overflow-wrap:anywhere}
.vh{position:absolute;opacity:0;width:1px;height:1px}
#preview{display:flex;gap:10px;overflow-x:auto;padding:14px 2px 4px}
#preview canvas{height:150px;background:#fff;border:1px solid var(--ln);box-shadow:3px 3px 0 var(--ln);flex:none}
#preview.bw canvas{filter:grayscale(1)}
section{background:var(--card);border-radius:14px;padding:4px 16px 16px;margin-top:14px}
fieldset{border:0;padding:0;margin:14px 0 0}
legend,.lab{display:block;font-weight:600;font-size:14px;margin:14px 0 6px;padding:0}
.seg{display:flex;gap:4px;background:var(--bg);padding:4px;border-radius:10px}
.seg label{flex:1;position:relative;cursor:pointer}
.seg input{position:absolute;opacity:0}
.seg span{display:flex;flex-direction:column;justify-content:center;height:100%;min-height:44px;text-align:center;border-radius:7px;font-weight:600;font-size:14px;padding:4px}
.seg input:checked+span{background:var(--ink);color:#fff}
.seg input:focus-visible+span{outline:3px solid var(--c)}
input[type=text],input[type=number],select{font:inherit;width:100%;min-height:46px;padding:8px 12px;border:1.5px solid var(--ln);border-radius:8px;background:#fff;color:var(--ink)}
input:focus-visible,select:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid var(--c);outline-offset:1px}
.step{display:flex;gap:6px}
.step button{width:52px;font-size:1.4rem;border:1.5px solid var(--ln);background:#fff;border-radius:8px;color:var(--ink)}
.step input{text-align:center}
.tool{min-height:46px;border:1.5px solid var(--ln);border-radius:8px;background:#fff;color:var(--ink);font:600 15px inherit;font-family:inherit;cursor:pointer}
.tool[aria-pressed=true]{background:var(--ink);color:#fff}
.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
summary{cursor:pointer;font-weight:600;margin-top:16px;min-height:32px}
footer{position:fixed;left:0;right:0;bottom:0;background:var(--card);border-top:1px solid var(--ln);padding:10px 14px calc(10px + env(safe-area-inset-bottom))}
footer>div{max-width:492px;margin:auto}
.price{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin:8px 0}
#total{font-size:2rem;font-weight:800;white-space:nowrap}
#detail{color:var(--mu);font-size:13px;text-align:right}
#pay{width:100%;min-height:50px;border:0;border-radius:10px;background:var(--m);color:#fff;font:800 17px inherit;font-family:inherit;cursor:pointer}
#pay:disabled{opacity:.4;cursor:not-allowed}
#msg{margin:12px 0 0;font-weight:600;text-align:center}
.priv{color:var(--mu);font-size:13px;margin:14px 2px}
</style></head><body>
<div class="strip"></div>
<main>
<header><h1>${esc(s.name)}</h1><p>Upload, set your print, pay</p></header>
<div id="order">
  <label id="drop"><input class="vh" id="file" type="file" accept=".pdf,.docx,.jpg,.jpeg,.png">
    <span id="dropText">Drop your document here or tap to choose<small>PDF, DOCX, JPG or PNG, up to 25 MB</small></span></label>
  <div id="preview" class="bw" hidden></div>
  <section id="settings" hidden>
    <fieldset><legend>${t('type')}</legend><div class="seg">${radio('mode', 'bw', t('bw'), true)}${s.color ? radio('mode', 'color', t('color')) : ''}</div></fieldset>
    <label class="lab" for="copies">${t('copies')}</label>
    <div class="step"><button type="button" data-d="-1" aria-label="One copy less">&minus;</button><input id="copies" type="number" inputmode="numeric" min="1" max="500" value="1"><button type="button" data-d="1" aria-label="One copy more">+</button></div>
    <label class="lab" for="range">Pages to print</label><input id="range" type="text" placeholder="All, or 1-3,5">
    ${s.duplex ? `<fieldset><legend>${t('sides')}</legend><div class="seg">${radio('sides', 'single', t('single'), true)}${radio('sides', 'double', t('double'))}</div></fieldset>` : ''}
    <button type="button" class="tool" id="fit" aria-pressed="false" style="width:100%;margin-top:14px">Fit to page</button>
    <details><summary>Paper and layout</summary>
      <div class="two">
        <div><label class="lab" for="paper">Paper size</label><select id="paper"><option value="A4">A4</option><option value="A3">A3</option><option value="legal">Legal</option></select></div>
        <div><label class="lab" for="nup">Pages per side</label><select id="nup"><option>1</option><option>2</option><option>4</option><option>6</option></select></div>
      </div>
      <label class="lab" for="orient">Orientation</label><select id="orient"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select>
    </details>
    <label class="lab" for="cname">${t('name_')} (optional)</label><input id="cname" type="text" maxlength="40" autocomplete="off">
  </section>
  <p class="priv">No account needed. Your file is deleted after it prints. Files you do not order are deleted after 30 minutes.</p>
</div>
<p id="msg" role="status"></p>
<p id="again" hidden style="text-align:center"><a href="">Print another document</a></p>
</main>
<footer id="bar"><div>
  <div class="seg">${radio('method', 'online', 'Pay online', true)}${radio('method', 'cash', 'Cash at counter')}</div>
  <div class="price"><span id="total">Rs 0.00</span><span id="detail"></span></div>
  <button id="pay" disabled>Pay &amp; Print</button>
</div></footer>
<script>var CFG = ${json(cfg)};</script>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>
<script>${parseRange}
(${browser})();</script>
</body></html>`;
  }

  return {
    session,
    // Delete an order's print file (and the upload it came from)
    discard(o) { remove(o.path, o.source); o.path = o.source = null; },
  };
};

// Runs in the customer's browser
function browser() {
  var $ = function (id) { return document.getElementById(id); };
  var pages = 0, doc = null, turn = 0, busy = false, upTurn = 0;
  var rot = 0, fit = false, found = {};
  var base = '/scan/' + CFG.slug, auth = { 'X-Scan-Token': CFG.token };
  var val = function (n) { var e = document.querySelector('input[name="' + n + '"]:checked'); return e ? e.value : 'single'; };

  function say(el, key, vars) {
    el.textContent = '';
    (CFG.text[key] || [key]).forEach(function (s, i) {
      if (!s) return;
      for (var v in (vars || {})) s = s.split('{' + v + '}').join(vars[v]);
      var x = document.createElement(i ? 'small' : 'span'); x.textContent = s; el.appendChild(x);
    });
  }
  function selected() { return pages ? parseRange($('range').value, pages) : []; }
  function update() {
    var n = Math.ceil(selected().length / Number($('nup').value)), c = Math.floor(Number($('copies').value)) || 0;
    var rate = CFG.rates[val('mode') + '_' + val('sides')];
    $('total').textContent = 'Rs ' + (n * c * rate).toFixed(2);
    if (n) say($('detail'), 'detail', { p: n, c: c, r: rate });
    else if (pages) $('detail').textContent = 'Check the page range';
    else say($('detail'), 'choose');
    $('pay').textContent = val('method') === 'cash' ? 'Place cash order' : 'Pay & Print';
    $('pay').disabled = busy || !n || c < 1 || c > 500;
    $('preview').className = val('mode') === 'bw' ? 'bw' : '';
  }

  // Finds the non-blank area of a rendered page, as [left, top, right, bottom] fractions
  async function contentBox(n) {
    if (found[n]) return found[n];
    var page = await doc.getPage(n + 1);
    var view = page.getViewport({ scale: 600 / page.getViewport({ scale: 1 }).height });
    var cv = document.createElement('canvas');
    cv.width = Math.round(view.width); cv.height = Math.round(view.height);
    var g = cv.getContext('2d');
    await page.render({ canvasContext: g, viewport: view }).promise;
    var p = g.getImageData(0, 0, cv.width, cv.height).data;
    var l = cv.width, t = cv.height, r = 0, b = 0;
    for (var y = 0; y < cv.height; y++) for (var x = 0; x < cv.width; x++) {
      var i = (y * cv.width + x) * 4;
      if (p[i + 3] > 20 && Math.min(p[i], p[i + 1], p[i + 2]) < 245) {
        if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y;
      }
    }
    found[n] = r > l && b > t
      ? [Math.max(0, l - 2) / cv.width, Math.max(0, t - 2) / cv.height, Math.min(cv.width, r + 3) / cv.width, Math.min(cv.height, b + 3) / cv.height]
      : [0, 0, 1, 1];
    return found[n];
  }

  // Draws the sheets the same way the server lays them out: paper, orientation, pages per side
  async function preview() {
    var mine = ++turn, box = $('preview');
    box.textContent = '';
    var list = selected(), nup = Number($('nup').value), land = $('orient').value === 'landscape';
    box.hidden = !doc || !list.length;
    if (box.hidden) return;
    var size = { A3: [841.89, 1190.55], legal: [612, 1008] }[$('paper').value] || [595.28, 841.89];
    var W = land ? size[1] : size[0], H = land ? size[0] : size[1];
    var grid = { 1: [1, 1], 2: [1, 2], 4: [2, 2], 6: [2, 3] }[nup];
    var c = land ? grid[1] : grid[0], r = land ? grid[0] : grid[1];
    var k = 300 / H, cv, ctx; // screen pixels per PDF point
    for (var i = 0; i < list.length && i < 8 * nup; i++) {
      var page = await doc.getPage(list[i] + 1);
      if (mine !== turn) return;
      var full = page.getViewport({ scale: 1 });
      var box4 = fit ? await contentBox(list[i]) : [0, 0, 1, 1];
      var bw = (box4[2] - box4[0]) * full.width, bh = (box4[3] - box4[1]) * full.height;
      var dw = rot % 180 ? bh : bw, dh = rot % 180 ? bw : bh;
      var s = Math.min((W / c - 16) / dw, (H / r - 16) / dh);
      var view = page.getViewport({ scale: s * k });
      var part = document.createElement('canvas');
      part.width = view.width; part.height = view.height;
      await page.render({ canvasContext: part.getContext('2d'), viewport: view }).promise;
      if (mine !== turn) return;
      var n = i % nup;
      if (!n) {
        cv = document.createElement('canvas');
        cv.width = Math.round(W * k); cv.height = 300;
        ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
        box.appendChild(cv);
      }
      ctx.save();
      ctx.translate(((n % c) + 0.5) * (W / c) * k, (Math.floor(n / c) + 0.5) * (H / r) * k);
      ctx.rotate(rot * Math.PI / 180);
      ctx.drawImage(part, box4[0] * part.width, box4[1] * part.height, bw * s * k, bh * s * k,
        -bw * s * k / 2, -bh * s * k / 2, bw * s * k, bh * s * k);
      ctx.restore();
    }
  }

  async function send(file) {
    if (!file) return;
    var mine = ++upTurn;
    busy = true; pages = 0; doc = null;
    rot = 0; fit = false; found = {}; $('fit').setAttribute('aria-pressed', 'false'); $('settings').hidden = true; preview(); update();
    say($('dropText'), 'reading');
    var fd = new FormData(); fd.append('file', file);
    var d = {};
    try { d = await (await fetch(base + '/upload', { method: 'POST', headers: auth, body: fd })).json(); } catch (e) {}
    if (mine !== upTurn) return;
    busy = false;
    if (!d.pages) {
      if (d.error === 'expired') $('dropText').textContent = 'This session has expired. Reload the page or scan the QR code again.';
      else if (d.error === 'size') $('dropText').textContent = 'That file is over 25 MB. Choose a smaller one.';
      else say($('dropText'), d.error || 'errRead');
      return update();
    }
    pages = d.pages; $('range').value = '';
    $('dropText').innerHTML = '<b></b><small></small>';
    $('dropText').firstChild.textContent = d.name;
    $('dropText').lastChild.textContent = d.pages + ' page(s). Tap to change the file.';
    $('drop').className = 'has'; $('settings').hidden = false; update();
    try {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      var buf = await (await fetch(base + '/file', { headers: auth })).arrayBuffer();
      var loaded = await pdfjsLib.getDocument({ data: buf, isEvalSupported: false }).promise;
      if (mine === upTurn) { doc = loaded; preview(); }
    } catch (e) {} // the order still works without a preview
  }

  $('fit').onclick = function () { fit = !fit; this.setAttribute('aria-pressed', String(fit)); preview(); };

  $('file').onchange = function () { send(this.files[0]); this.value = ''; };
  ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      e.preventDefault();
      $('drop').classList.toggle('over', type === 'dragenter' || type === 'dragover');
      if (type === 'drop' && !busy && !$('order').hidden) send(e.dataTransfer.files[0]);
    });
  });
  document.querySelectorAll('[data-d]').forEach(function (b) {
    b.onclick = function () {
      $('copies').value = Math.min(500, Math.max(1, (Number($('copies').value) || 1) + Number(b.dataset.d)));
      update();
    };
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'file') return;
    if (e.target.id === 'nup') $('orient').value = e.target.value === '2' ? 'landscape' : 'portrait';
    update();
    if (['range', 'nup', 'orient', 'paper'].indexOf(e.target.id) >= 0) preview();
  });

  function finish() { $('order').hidden = true; $('bar').hidden = true; }
  function watch(id) {
    var tries = 0;
    var timer = setInterval(async function () {
      try {
        var d = await (await fetch('/order-status/' + id)).json();
        var good = d.status === 'Printed', bad = /failed|expired|Rejected/.test(d.status);
        if (good || bad) {
          clearInterval(timer); $('again').hidden = false;
          say($('msg'), good ? 'ready' : 'problem');
          if (navigator.vibrate) navigator.vibrate(300);
        }
      } catch (e) {}
      if (++tries > 1200) clearInterval(timer);
    }, 3000);
  }

  $('pay').onclick = async function () {
    busy = true; update(); say($('msg'), 'sending');
    var body = { token: CFG.token, mode: val('mode'), sides: val('sides'), method: val('method'), customer: $('cname').value || 'Customer' };
    ['copies', 'range', 'nup', 'orient', 'paper'].forEach(function (i) { body[i] = $(i).value; });
    body.rotate = rot;
    if (fit && doc) {
      var list = selected(); body.boxes = [];
      try { for (var q = 0; q < list.length; q++) body.boxes.push(await contentBox(list[q])); } catch (e) { delete body.boxes; }
    }
    var d = {};
    try { d = await (await fetch('/s/' + CFG.slug + '/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(); } catch (e) {}
    var retry = function () { busy = false; update(); };
    if (!d.id) { $('msg').textContent = d.error || 'Could not place the order. Try again.'; return retry(); }
    if (!d.rzp) {
      finish(); $('msg').textContent = 'Order ' + d.id + ': pay Rs ' + d.total.toFixed(2) + ' at the counter. It prints after the shop accepts.';
      return watch(d.id);
    }
    var paid = false;
    d.rzp.handler = async function (r) {
      paid = true; finish(); say($('msg'), 'verifying'); r.id = d.id;
      var j = {};
      try { j = await (await fetch('/s/' + CFG.slug + '/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) })).json(); } catch (e) {}
      if (!j.id) return say($('msg'), 'errPay');
      $('msg').textContent = 'Payment received. Printing order ' + j.id + '.';
      watch(j.id);
    };
    d.rzp.modal = { ondismiss: function () { if (!paid) { say($('msg'), 'payCancelled'); retry(); } } };
    if (!window.Razorpay) { $('msg').textContent = 'Online payment did not load. Check your connection and reload.'; return retry(); }
    var checkout = new Razorpay(d.rzp);
    checkout.on('payment.failed', function () { say($('msg'), 'payFailed'); });
    checkout.open();
  };
  update();
}