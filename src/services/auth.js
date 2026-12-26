const crypto = require('crypto');
const { nanoid } = require('nanoid');
const { shops, sessions, saveData } = require('../data/store');

// ---------- Owner login ----------
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const setPassword = (s, pw) => { s.pwSalt = crypto.randomBytes(16).toString('hex'); s.pwHash = hashPw(pw, s.pwSalt); };
const checkPassword = (s, pw) => {
  if (!s.pwHash) return false;
  const a = Buffer.from(hashPw(pw, s.pwSalt), 'hex'), b = Buffer.from(s.pwHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const parseCookies = (req) => {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
};
const startSession = (res, slug) => {
  const t = nanoid(32);
  sessions[t] = slug;
  res.setHeader('Set-Cookie', `gp_s=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}`);
  saveData();
};
const needLogin = (req, res, next) => {
  const t = parseCookies(req).gp_s;
  if (t && sessions[t] === req.params.slug && shops[req.params.slug]) return next();
  res.redirect('/login/' + req.params.slug);
};

module.exports = { setPassword, checkPassword, parseCookies, startSession, needLogin };
