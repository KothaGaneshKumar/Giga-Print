const crypto = require('crypto');
const { BASE, WA_VERSION } = require('../config');
const { shops, saveData } = require('../data/store');

// ---------- WhatsApp messages ----------
const waNumber = (n) => { let d = String(n).replace(/\D/g, ''); if (d.length === 10) d = '91' + d; return d; };

async function waSend(to, payload) {
  try {
    const r = await fetch(`https://graph.facebook.com/${WA_VERSION}/${process.env.WA_PHONE_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.WA_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: waNumber(to), ...payload }),
    });
    const d = await r.json();
    if (!r.ok) console.log('WhatsApp error:', JSON.stringify(d));
    return d;
  } catch (e) { console.log('WhatsApp error:', e.message); }
}

const alertOwner = (o) => {
  let link = `${BASE}/dashboard/${o.slug}`;
  if (o.method === 'cash') {
    o.key = crypto.randomBytes(12).toString('hex'); // secret part of the one-tap link
    link = `${BASE}/cash/${o.slug}/${o.id}/${o.key}`;
    saveData();
  }
  if (!process.env.WA_TOKEN) return console.log('WhatsApp alert not sent: WA_TOKEN is not set');
  const kind = o.method === 'cash' ? 'CASH. Tap to accept or reject' : 'paid by Razorpay';
  const name = String(o.customer || 'Customer').replace(/\s+/g, ' ').trim() || 'Customer';
  // WhatsApp delivers plain text only within 24 hours of the owner's last message; a template works any time
  const payload = process.env.WA_TEMPLATE
    ? { type: 'template', template: { name: process.env.WA_TEMPLATE, language: { code: process.env.WA_TEMPLATE_LANG || 'en' },
        components: [{ type: 'body', parameters: [o.id, name, o.total.toFixed(2), link].map((text) => ({ type: 'text', text })) }] } }
    : { type: 'text', text: { body: `New order ${o.id} from ${name}: Rs ${o.total.toFixed(2)}, ${kind}: ${link}` } };
  waSend(shops[o.slug].whatsapp, payload);
};

module.exports = { waSend, alertOwner };
