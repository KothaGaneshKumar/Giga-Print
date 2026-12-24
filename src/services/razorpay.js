// ---------- Razorpay settings (keys come from the .env file, never from this code) ----------
const RZP_KEY = process.env.RAZORPAY_KEY_ID;
const RZP_SECRET = process.env.RAZORPAY_KEY_SECRET;
console.log(RZP_KEY && RZP_SECRET ? 'Razorpay: ' + (RZP_KEY.startsWith('rzp_test_') ? 'TEST mode' : 'LIVE mode') : 'Razorpay keys are missing in the .env file');

// Without the last two values this uses the ADMIN account from .env
async function rzp(method, url, body, key = RZP_KEY, secret = RZP_SECRET) {
  try {
    const r = await fetch('https://api.razorpay.com/v1' + url, {
      method,
      headers: { Authorization: 'Basic ' + Buffer.from(key + ':' + secret).toString('base64'), 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) console.log('Razorpay error:', JSON.stringify(data));
    return { ok: r.ok, data };
  } catch (e) { console.log('Razorpay error:', e.message); return { ok: false, data: {} }; }
}

module.exports = { rzp, RZP_KEY, RZP_SECRET };
