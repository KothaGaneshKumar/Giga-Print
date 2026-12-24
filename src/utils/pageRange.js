// Used by the server AND the customer's browser (served as /js/page-range.js)
// "1-3,5" -> [0,1,2,4]. Empty means all pages. Also sent to the browser.
function parseRange(text, total) {
  const t = String(text || '').replace(/\s/g, '');
  const out = [];
  for (const part of (t || '1-' + total).split(',')) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return [];
    const a = +m[1], b = +(m[2] || m[1]);
    if (a < 1 || b < a || b > total) return [];
    for (let i = a; i <= b; i++) out.push(i - 1);
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = parseRange;
