// Forgot password: email ID -> OTP by email -> new password
const router = require('express').Router();
const { shops, sessions, saveData } = require('../data/store');
const { setPassword } = require('../services/auth');
const { sendOtp } = require('../services/email');
const otp = require('../services/otp');
const view = require('../views/forgot');

const shopOf = (slug) => (Object.prototype.hasOwnProperty.call(shops, slug) ? shops[slug] : null);

router.get(['/forgot', '/forgot/:slug'], (req, res) => {
  const slug = req.params.slug || '';
  res.send(view.emailStep(slug, shopOf(slug)?.lang));
});

router.post(['/forgot', '/forgot/:slug'], (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const matches = (k) => {
    const s = shopOf(k);
    return Boolean(s && !s.blocked && email && String(s.email).trim().toLowerCase() === email);
  };
  const slug = req.params.slug ? [req.params.slug].find(matches) : Object.keys(shops).find(matches);
  const { id, code } = otp.create(slug);
  if (code) sendOtp(shops[slug].email, code); // always the saved address
  res.send(view.otpStep(id, shopOf(req.params.slug || '')?.lang));
});

router.post('/reset/code', (req, res) => {
  const { id, lang, otp: code } = req.body;
  if (!otp.verify(id, code)) return res.status(400).send(view.otpStep(id, lang, 'otpBad'));
  res.send(view.passwordStep(id, lang));
});

router.post('/reset/password', (req, res) => {
  const { id, lang } = req.body;
  const slug = otp.verifiedShop(id), s = shopOf(slug);
  if (!s || s.blocked) return res.redirect('/forgot');
  const pw = String(req.body.password || '');
  const problem = pw.length < 6 ? 'pwShort' : pw !== req.body.confirm ? 'pwMismatch' : '';
  if (problem) return res.status(400).send(view.passwordStep(id, lang, problem));
  setPassword(s, pw);
  otp.finish(id);
  Object.keys(sessions).forEach((t) => { if (sessions[t] === slug) delete sessions[t]; }); // log out other devices
  saveData();
  res.redirect('/login?reset=1');
});

module.exports = router;
