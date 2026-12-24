// Home page, shop registration and the registration fee
const QRCode = require('qrcode');
const { nanoid } = require('nanoid');
const { BASE, FEE } = require('../config');
const { shops, saveData } = require('../data/store');
const { setPassword, startSession } = require('../services/auth');
const { rzp, RZP_KEY, RZP_SECRET } = require('../services/razorpay');
const { sign } = require('../services/secrets');
const { readPrinter } = require('../services/shop');
const { cleanIp } = require('../services/printer');
const { esc } = require('../utils/html');
const { page } = require('../views/layout');
const homePage = require('../views/home');
const router = require('express').Router();

router.get('/', (req, res) => res.send(homePage()));

router.post('/register', (req, res) => {
  const b = req.body;
  if (String(b.password || '').length < 6) return res.status(400).send(page('Check', 'Use a password of 6+ characters. <a href="/">Back</a>'));
  const printerIp = cleanIp(b.printerIp);
  if (!printerIp) return res.status(400).send(page('Check', 'Enter the printer\'s local IP address, like 192.168.1.50. <a href="/">Back</a>'));
  const slug = nanoid(6).toLowerCase().replace(/[^a-z0-9]/g, 'x');
  shops[slug] = { name: b.name, email: b.email, whatsapp: b.whatsapp, printerIp, paid: false, registeredAt: Date.now(), ...readPrinter(b, null) };
  setPassword(shops[slug], b.password);
  saveData();
  res.redirect('/pay/' + slug);
});

router.get('/pay/:slug', async (req, res) => {
  const slug = req.params.slug, s = shops[slug];
  if (!s || s.paid !== false) return res.redirect('/login');
  const rz = await rzp('POST', '/orders', { amount: FEE * 100, currency: 'INR', receipt: 'REG-' + slug });
  if (!rz.ok) return res.status(502).send(page('Payment', 'Could not start the payment. Check the Razorpay keys and reload.'));
  s.regOrders = [...(s.regOrders || []), rz.data.id];
  saveData();
  const opts = JSON.stringify({ key: RZP_KEY, order_id: rz.data.id, name: 'GigaPrint', description: 'Shop registration' });
  res.send(page('Registration fee', `<h2>Registration fee: Rs ${FEE}</h2>
    <form id="f" method="POST" action="/pay/${slug}"><input type="hidden" name="o"><input type="hidden" name="p"><input type="hidden" name="s"></form>
    <button class="btn pink" id="go">Pay and finish registration</button>
    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
    <script>var o = ${opts}; o.handler = function (r) { var f = document.getElementById('f'); f.o.value = r.razorpay_order_id; f.p.value = r.razorpay_payment_id; f.s.value = r.razorpay_signature; f.submit(); };
    document.getElementById('go').onclick = function () { new Razorpay(o).open(); };</script>`));
});

router.post('/pay/:slug', async (req, res) => {
  const slug = req.params.slug, s = shops[slug], { o, p, s: sig } = req.body;
  if (!s || s.paid !== false) return res.redirect('/login');
  let ok = (s.regOrders || []).includes(o) && sig === sign(o + '|' + p, RZP_SECRET);
  if (ok) {
    let r = await rzp('GET', '/payments/' + encodeURIComponent(p));
    if (r.data.status === 'authorized') r = await rzp('POST', '/payments/' + encodeURIComponent(p) + '/capture', { amount: FEE * 100, currency: 'INR' });
    ok = r.data.status === 'captured' && r.data.order_id === o && r.data.amount === FEE * 100;
  }
  if (!ok) return res.status(400).send(page('Payment', `Payment not confirmed. <a href="/pay/${slug}">Try again</a>`));
  s.paid = true; s.regPaidAt = Date.now(); s.regFee = FEE;
  startSession(res, slug);
  const link = `${BASE}/s/${slug}`;
  res.send(page('Shop ready', `<h2>${esc(s.name)} is ready</h2><img src="${await QRCode.toDataURL(link)}" width="260" alt="QR"><p><a href="${link}">${link}</a></p><a class="btn pink" href="/dashboard/${slug}">Open my dashboard</a>`));
});

module.exports = router;
