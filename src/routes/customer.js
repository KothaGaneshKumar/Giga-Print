// Everything the customer does: open the page, upload, pay, watch the print
const path = require('path');
const multer = require('multer');
const { nanoid } = require('nanoid');
const { shops, orders, saveData } = require('../data/store');
const { rzp } = require('../services/razorpay');
const { unlock, canPay, sign } = require('../services/secrets');
const { rateFor } = require('../services/shop');
const { imageToPdf, makeSheets, countPages } = require('../services/pdf');
const { printOrder } = require('../services/printing');
const { alertOwner } = require('../services/whatsapp');
const { layout } = require('../views/layout');
const customerPage = require('../views/customer');
const router = require('express').Router();
const upload = multer({ dest: 'uploads/', limits: { fileSize: 25 * 1024 * 1024 } });

// The browser uses the same page-range code as the server
router.get('/js/page-range.js', (req, res) => res.sendFile(path.join(__dirname, '../utils/pageRange.js')));

router.get('/s/:slug', (req, res) => {
  const s = shops[req.params.slug];
  if (!s) return res.status(404).send(layout('Not found', '<div class="card">Shop not found. Check the link.</div>', 'en'));
  res.send(customerPage(req.params.slug, s));
});

router.post('/pages', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  res.json({ pages: await countPages(req.file) });
});

router.post('/s/:slug/order', upload.single('file'), async (req, res) => {
  const slug = req.params.slug, s = shops[slug], b = req.body;
  const fail = (error) => res.status(400).json({ error });
  if (!s || !req.file) return fail('Choose a file.');
  const cash = b.method === 'cash';
  if (!cash && !canPay(s)) return fail('This shop has not set up online payment. Choose cash.');
  const type = req.file.mimetype;
  if (!['application/pdf', 'image/jpeg', 'image/png'].includes(type)) return fail('Only PDF, JPG and PNG files are supported.');
  const nup = [1, 2, 4, 6].includes(+b.nup) ? +b.nup : 1;
  const orient = b.orient === 'landscape' ? 'landscape' : 'portrait';
  const paper = ['A4', 'A3', 'legal'].includes(b.paper) ? b.paper : 'A4';
  let made;
  try {
    const pdf = type === 'application/pdf' ? req.file.path : await imageToPdf(req.file);
    made = await makeSheets(pdf, b.range, nup, orient, paper);
  } catch (e) { return fail('Could not read the file or the page range.'); }
  const copies = Math.max(1, Math.floor(+b.copies) || 1);
  const mode = b.mode === 'color' && s.color ? 'color' : 'bw';
  const sides = b.sides === 'double' && s.duplex ? 'double' : 'single';
  const total = made.sheets * copies * rateFor(s, mode, sides);
  const o = { id: 'GP-' + nanoid(5).toUpperCase(), slug, file: req.file.originalname, path: made.path, customer: b.customer, pages: made.sheets, copies, mode, sides, nup, orient, paper, total, method: cash ? 'cash' : 'online', status: cash ? 'Cash pending' : 'Awaiting payment', createdAt: Date.now() };
  let pay;
  if (!cash) {
    // The order is made in the SHOP OWNER'S Razorpay account, so the money goes to them
    const amount = Math.round(total * 100);
    if (amount < 100) return fail('The minimum online payment is Rs 1.');
    const rz = await rzp('POST', '/orders', { amount, currency: 'INR', receipt: o.id }, s.rzpKey, unlock(s.rzpSecretEnc));
    if (!rz.ok) return res.status(502).json({ error: 'Could not start the payment. Please pay cash.' });
    Object.assign(o, { amount, rzpOrderId: rz.data.id });
    pay = { key: s.rzpKey, order_id: rz.data.id, name: s.name, description: o.id };
  }
  orders.unshift(o);
  saveData();
  if (cash) alertOwner(o); // the server alerts the owner; the customer sends nothing
  res.json({ id: o.id, rzp: pay });
});

router.post('/s/:slug/verify', async (req, res) => {
  const s = shops[req.params.slug], b = req.body;
  const o = orders.find((v) => v.id === b.id && v.slug === req.params.slug);
  const bad = () => res.status(400).json({ error: 'Payment not confirmed.' });
  if (!s || !o || !o.rzpOrderId || !canPay(s)) return bad();
  if (o.status !== 'Awaiting payment') return res.json({ id: o.id });
  const secret = unlock(s.rzpSecretEnc), pid = String(b.razorpay_payment_id || '');
  if (b.razorpay_signature !== sign(o.rzpOrderId + '|' + pid, secret)) return bad();
  const url = '/payments/' + encodeURIComponent(pid);
  let r = await rzp('GET', url, undefined, s.rzpKey, secret);
  if (r.data.status === 'authorized') r = await rzp('POST', url + '/capture', { amount: o.amount, currency: 'INR' }, s.rzpKey, secret);
  if (r.data.status !== 'captured' || r.data.order_id !== o.rzpOrderId || r.data.amount !== o.amount) return bad();
  if (o.status !== 'Awaiting payment') return res.json({ id: o.id }); // never print twice
  o.status = 'Paid'; o.paymentId = pid; saveData();
  printOrder(o).then(saveData);
  alertOwner(o);
  res.json({ id: o.id });
});

// Customer page checks this to know when the print is done
router.get('/order-status/:id', (req, res) => {
  const o = orders.find((x) => x.id === req.params.id);
  if (!o) return res.sendStatus(404);
  res.json({ status: o.status });
});

module.exports = router;
