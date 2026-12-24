const { orders } = require('../data/store');

// Order status text (kept in English in the code) mapped to a translation key
const STK = { 'Paid': 'stPaid', 'Paid (demo)': 'stPaid', 'Printing...': 'stPrinting', 'Printed': 'stPrinted', 'Print failed': 'stFailed', 'File expired': 'stExpired' };
// Orders that were created but not paid yet are not shown to the owner
const hidden = (o) => o.status === 'Awaiting payment' || o.status.startsWith('Rejected');

// ---------- Monthly totals: use only the saved order records, not the files ----------
const monthKey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const monthLabel = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5)) - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
const monthShort = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5)) - 1, 1).toLocaleString('en-IN', { month: 'short' });

function monthSummary(slug, key) {
  const r = { orders: 0, copies: 0, bwPages: 0, colorPages: 0, singlePages: 0, doublePages: 0, bwAmount: 0, colorAmount: 0, total: 0 };
  orders.forEach((o) => {
    if (o.slug !== slug || !o.counted || !o.createdAt || monthKey(o.createdAt) !== key) return;
    const p = o.pages * o.copies;
    r.orders++; r.copies += o.copies; r.total += o.total;
    if (o.mode === 'color') { r.colorPages += p; r.colorAmount += o.total; } else { r.bwPages += p; r.bwAmount += o.total; }
    if (o.sides === 'double') r.doublePages += p; else r.singlePages += p;
  });
  return r;
}

module.exports = { STK, hidden, monthKey, monthLabel, monthShort, monthSummary };
