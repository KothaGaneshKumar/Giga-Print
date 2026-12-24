// Owner log in and log out
const { shops, sessions, saveData } = require('../data/store');
const { setPassword, checkPassword, parseCookies, startSession } = require('../services/auth');
const { layout, page } = require('../views/layout');
const loginPage = require('../views/login');
const router = require('express').Router();

router.get('/login', (req, res) => res.send(page('Login', `<h2>Shop owner log in</h2>${req.query.e ? '<p class="err">Wrong email or password.</p>' : ''}${req.query.reset ? '<p class="saved">Password changed. Log in with your new password.</p>' : ''}
  <form method="POST" action="/login"><label>Email</label><input name="email" type="email" required><label>Password</label><input name="password" type="password" required><div class="row"><button class="btn pink">Log in</button></div></form><p><a href="/forgot">Forgot password?</a></p>`)));

router.post('/login', (req, res) => {
  const email = String(req.body.email || '').toLowerCase();
  const slug = Object.keys(shops).find((k) => String(shops[k].email).toLowerCase() === email && checkPassword(shops[k], String(req.body.password || '')));
  if (!slug) return res.redirect('/login?e=1');
  if (shops[slug].paid === false) return res.redirect('/pay/' + slug);
  startSession(res, slug);
  res.redirect('/dashboard/' + slug);
});

router.get('/login/:slug', (req, res) => {
  const s = shops[req.params.slug];
  if (!s) return res.status(404).send(layout('Not found', '<div class="card">Shop not found.</div>', 'en'));
  res.send(loginPage(req.params.slug, s, req.query.e));
});

router.post('/login/:slug', (req, res) => {
  const slug = req.params.slug, s = shops[slug];
  if (!s) return res.sendStatus(404);
  const pw = String(req.body.password || '');
  if (!s.pwHash) {
    if (pw.length < 6) return res.redirect('/login/' + slug + '?e=short');
    setPassword(s, pw); saveData();
    startSession(res, slug);
    return res.redirect('/dashboard/' + slug);
  }
  if (!checkPassword(s, pw)) return res.redirect('/login/' + slug + '?e=bad');
  startSession(res, slug);
  res.redirect('/dashboard/' + slug);
});

router.post('/logout/:slug', (req, res) => {
  const t = parseCookies(req).gp_s;
  if (t) { delete sessions[t]; saveData(); }
  res.setHeader('Set-Cookie', 'gp_s=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  res.redirect('/login/' + req.params.slug);
});

module.exports = router;
