// Puts the app together. The order of these lines matters.
const path = require('path');
const express = require('express');
const { shops, orders, saveData } = require('./data/store');
const { esc } = require('./utils/html');

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } })); // rawBody is used to check Razorpay webhooks
app.use(express.static(path.join(__dirname, '../public')));

// The admin sees only shops that are not waiting for the registration payment
const isPaid = (k) => shops[k] && shops[k].paid !== false;
const paidShops = new Proxy(shops, {
  ownKeys: (t) => Reflect.ownKeys(t).filter(isPaid),
  get: (t, k) => (t[k] && t[k].paid === false ? undefined : t[k]),
});
// Admin goes first: it also blocks suspended shops before other routes run
require('./routes/admin')({ app, shops: paidShops, orders, esc, saveData });

// Shops that have not paid the registration fee are sent to the payment page
app.use(['/s/:slug', '/login/:slug'], (req, res, next) => {
  const s = shops[req.params.slug];
  if (s && s.paid === false) return res.redirect('/pay/' + req.params.slug);
  next();
});

app.use(require('./routes/register'));
app.use(require('./routes/auth'));
app.use(require('./routes/forgot'));
app.use(require('./routes/customer'));
app.use(require('./routes/cash'));
app.use(require('./routes/dashboard'));

module.exports = app;
