// One-time codes for password reset. Kept in memory: a server restart cancels them.
const crypto = require('crypto');

const LIFE = 10 * 60 * 1000;  // a code works for 10 minutes
const WAIT = 60 * 1000;       // one new code per minute
const PER_HOUR = 5;           // and at most 5 per hour for a shop
const TRIES = 5;              // wrong guesses allowed per code

const requests = new Map();   // request id -> { slug, hash, expires, tries, verified }
const history = new Map();    // slug -> { id, times }
const hash = (code) => crypto.createHash('sha256').update(code).digest();
const newId = () => crypto.randomBytes(24).toString('hex');

const live = (id) => {
  const r = requests.get(id);
  if (r && r.expires > Date.now()) return r;
  requests.delete(id);
  return null;
};

// Returns { id, code }. code is empty when nothing new should be sent.
function create(slug) {
  if (!slug) return { id: newId(), code: '' }; // unknown number: looks the same to the visitor
  const h = history.get(slug) || { id: '', times: [] };
  h.times = h.times.filter((t) => Date.now() - t < 60 * 60 * 1000);
  if (h.times.length >= PER_HOUR || Date.now() - (h.times.at(-1) || 0) < WAIT) return { id: h.id || newId(), code: '' };
  requests.delete(h.id); // only the newest code works
  const id = newId(), code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  requests.set(id, { slug, hash: hash(code), expires: Date.now() + LIFE, tries: 0, verified: false });
  history.set(slug, { id, times: [...h.times, Date.now()] });
  return { id, code };
}

function verify(id, code) {
  const r = live(id);
  if (!r || r.verified || r.tries >= TRIES) return false;
  r.tries++;
  r.verified = crypto.timingSafeEqual(r.hash, hash(String(code || '').trim()));
  return r.verified;
}

const verifiedShop = (id) => { const r = live(id); return r && r.verified ? r.slug : ''; };
const finish = (id) => requests.delete(id);

module.exports = { create, verify, verifiedShop, finish };
