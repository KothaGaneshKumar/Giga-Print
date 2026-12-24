// Cash orders: the one-tap WhatsApp link and the dashboard accept/reject buttons
const { orders, saveData } = require('../data/store');
const { needLogin } = require('../services/auth');
const { printOrder } = require('../services/printing');
const { esc } = require('../utils/html');
const { page } = require('../views/layout');
const router = require('express').Router();

// Opened from the message. Opening the link only shows the buttons, so link previews cannot print anything.
const cashOrder = (req) => orders.find((o) => o.id === req.params.id && o.slug === req.params.slug && o.key && o.key === req.params.key);
router.get('/cash/:slug/:id/:key', (req, res) => {
  const o = cashOrder(req);
  if (!o) return res.status(404).send(page('Order', 'Order not found.'));
  const buttons = o.status === 'Cash pending'
    ? `<form method="POST"><button class="btn pink" name="a" value="accept">Cash received: print</button> <button class="btn" name="a" value="reject">Reject</button></form>`
    : `<p>Status: <b>${esc(o.status)}</b></p>`;
  res.send(page('Cash order', `<h2>Order ${esc(o.id)}</h2><p>${esc(o.customer)}<br>Collect Rs ${o.total.toFixed(2)}</p>${buttons}`));
});
router.post('/cash/:slug/:id/:key', (req, res) => {
  const o = cashOrder(req);
  if (o && o.status === 'Cash pending' && ['accept', 'reject'].includes(req.body.a)) {
    o.status = req.body.a === 'accept' ? 'Paid' : 'Rejected by shop';
    if (o.status === 'Paid') printOrder(o).then(saveData);
    saveData();
  }
  res.redirect(req.originalUrl);
});

// The owner's dashboard checks this for cash orders waiting to be accepted
router.get('/dashboard/:slug/cash-pending', needLogin, (req, res) => {
  res.json(orders.filter((o) => o.slug === req.params.slug && o.status === 'Cash pending')
    .map((o) => ({ id: o.id, customer: o.customer, total: o.total })));
});

router.post(['/dashboard/:slug/accept/:id', '/dashboard/:slug/reject/:id'], needLogin, (req, res) => {
  const o = orders.find((v) => v.id === req.params.id && v.slug === req.params.slug);
  if (o && ['Cash pending'].includes(o.status)) {
    o.status = req.path.includes('/accept/') ? 'Paid' : 'Rejected by shop';
    if (o.status === 'Paid') printOrder(o).then(saveData);
    saveData();
  }
  res.redirect('/dashboard/' + req.params.slug + '#orders');
});

module.exports = router;
