const crypto = require('crypto');

// Each shop's Razorpay secret is saved encrypted. KEY_ENCRYPT_SECRET in .env is the lock: never change it later.
const ENC = crypto.createHash('sha256').update(process.env.KEY_ENCRYPT_SECRET || '').digest();
if (!process.env.KEY_ENCRYPT_SECRET) console.log('Add KEY_ENCRYPT_SECRET to .env, or shops cannot save Razorpay keys');
const lock = (text) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', ENC, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
};
const unlock = (saved) => {
  try {
    const [iv, tag, data] = String(saved).split('.').map((x) => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', ENC, iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch (e) { return ''; }
};
const canPay = (s) => Boolean(s.rzpKey && unlock(s.rzpSecretEnc));

const sign = (text, k) => crypto.createHmac('sha256', k).update(text).digest('hex');

module.exports = { lock, unlock, canPay, sign };
