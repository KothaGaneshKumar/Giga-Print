// Owner dashboard: orders, rates, profile, photo, printer status
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { shops, orders, saveData } = require('../data/store');
const { needLogin, setPassword } = require('../services/auth');
const { lock, unlock } = require('../services/secrets');
const { readPrinter } = require('../services/shop');
const { hidden } = require('../services/orders');
const { printOrder } = require('../services/printing');
const { cleanIp, printerOnline, windowsPrinterFor } = require('../services/printer');
const LANGS = require('../i18n');
const dashboardPage = require('../views/dashboard');
const router = require('express').Router();

router.get('/dashboard/:slug', needLogin, async (req, res) => {
  res.send(await dashboardPage(req.params.slug, shops[req.params.slug], req.query));
});

router.post('/dashboard/:slug/rates', needLogin, (req, res) => {
  const s = shops[req.params.slug];
  Object.assign(s, readPrinter(req.body, s));
  saveData();
  res.redirect('/dashboard/' + req.params.slug + '?saved=1#rates');
});

// ---------- Shop owner and shop photos ----------
// Kept in photos/, not uploads/, so the old file cleanup never deletes them
fs.mkdirSync('photos', { recursive: true });
const photoUpload = multer({ dest: 'photos/', limits: { fileSize: 5 * 1024 * 1024 } }).single('ownerPhoto');
// The first bytes of the file show what it really is
const imageType = (file) => {
  const h = fs.readFileSync(file).subarray(0, 12).toString('hex');
  if (h.startsWith('ffd8ff')) return 'image/jpeg';
  if (h.startsWith('89504e47')) return 'image/png';
  if (h.startsWith('52494646') && h.slice(16) === '57454250') return 'image/webp';
  return '';
};
router.get('/dashboard/:slug/photo', needLogin, (req, res) => {
  const file = path.resolve('photos', req.params.slug + '-owner');
  if (!fs.existsSync(file)) return res.sendStatus(404);
  res.set({ 'Content-Type': imageType(file), 'X-Content-Type-Options': 'nosniff' }).send(fs.readFileSync(file));
});
router.post('/dashboard/:slug/photo', needLogin, (req, res) => photoUpload(req, res, (err) => {
  const back = '/dashboard/' + req.params.slug;
  if (err || !req.file || !imageType(req.file.path)) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    return res.redirect(back + '?e=photo');
  }
  fs.renameSync(req.file.path, path.resolve('photos', req.params.slug + '-owner'));
  shops[req.params.slug].ownerPhoto = Date.now();
  saveData();
  res.redirect(back + '?saved=1');
}));

router.get('/dashboard/:slug/printer-status', needLogin, async (req, res) => {
  const ip = shops[req.params.slug].printerIp;
  if (!ip) return res.json({ hasIp: false });
  const [connected, name] = await Promise.all([printerOnline(ip), windowsPrinterFor(ip)]);
  res.json({ hasIp: true, connected, installed: Boolean(name) });
});

router.post('/dashboard/:slug/profile', needLogin, (req, res) => {
  const s = shops[req.params.slug];
  const clean = (v, old) => (String(v || '').trim() || old);
  const printerIp = cleanIp(req.body.printerIp);
  if (!printerIp) return res.redirect('/dashboard/' + req.params.slug + '?e=ip#profile');
  if (LANGS[req.body.lang]) s.lang = req.body.lang;
  s.name = clean(req.body.name, s.name);
  s.email = clean(req.body.email, s.email);
  s.whatsapp = clean(req.body.whatsapp, s.whatsapp);
  s.printerIp = printerIp;
  delete s.printerId; delete s.printerMac; // old fields, no longer used
  const key = String(req.body.rzpKey || '').trim(), secret = String(req.body.rzpSecret || '').trim();
  if (!key) { delete s.rzpKey; delete s.rzpSecretEnc; }
  else if (/^rzp_(test|live)_[A-Za-z0-9]+$/.test(key)) {
    // Do not show "Saved" when the secret cannot be stored
    const problem = secret && !process.env.KEY_ENCRYPT_SECRET ? 'env'
      : !secret && (key !== s.rzpKey || !unlock(s.rzpSecretEnc)) ? 'nosecret' : '';
    if (problem) { saveData(); return res.redirect('/dashboard/' + req.params.slug + '?e=' + problem + '#profile'); }
    s.rzpKey = key;
    if (secret) s.rzpSecretEnc = lock(secret);
  } else {
    saveData();
    return res.redirect('/dashboard/' + req.params.slug + '?e=rzp#profile');
  }
  const np = String(req.body.newPw || '');
  if (np) {
    if (np.length < 6) { saveData(); return res.redirect('/dashboard/' + req.params.slug + '?e=short#profile'); }
    setPassword(s, np);
  }
  saveData();
  res.redirect('/dashboard/' + req.params.slug + '?saved=1#profile');
});

router.post('/dashboard/:slug/reprint/:id', needLogin, async (req, res) => {
  const o = orders.find((x) => x.id === req.params.id && x.slug === req.params.slug);
  if (o && !hidden(o) && o.status !== 'Printing...') { await printOrder(o); saveData(); }
  res.redirect('/dashboard/' + req.params.slug + '#orders');
});

module.exports = router;
