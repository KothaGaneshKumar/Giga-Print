const LANGS = require('../i18n');
const { esc } = require('../utils/html');

// Every page shows English plus the second language (sec). Styles are in public/css/main.css
const layout = (title, body, sec) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@400;600;800&display=swap" rel="stylesheet">
<link href="/css/main.css" rel="stylesheet">
<script>
  var LANGS = ${JSON.stringify(LANGS)};
  var SEC = ${JSON.stringify(sec && LANGS[sec] ? sec : 'en')};
</script>
<script src="/js/i18n.js"></script></head><body>
<header><span style="background:#0093c9"></span><span style="background:#d6006f"></span><span style="background:#ffc700"></span> GigaPrint</header>
<div class="deco" aria-hidden="true">
<svg style="right:2%;bottom:4%;width:190px" viewBox="0 0 200 200" fill="none" stroke="#14213d" stroke-width="5" stroke-linejoin="round" stroke-linecap="round">
<g stroke="#0093c9"><path d="M62 42q38-32 76 0"/><path d="M78 58q22-18 44 0"/><circle cx="100" cy="72" r="3"/></g>
<rect x="35" y="95" width="130" height="62" rx="12" fill="#fff"/><rect x="62" y="135" width="76" height="52" fill="#fff"/>
<path d="M76 152h48M76 168h34" stroke="#d6006f"/><circle cx="146" cy="113" r="5" fill="#ffc700" stroke="none"/></svg>
<span style="left:3%;top:14%">🖨️</span><span style="right:5%;top:20%;animation-delay:-2s">📶</span>
<span style="left:6%;top:52%;animation-delay:-4s">📄</span><span style="right:4%;top:48%;animation-delay:-1s">☁️</span>
<span style="left:4%;bottom:8%;animation-delay:-3s">📱</span>
</div>
<div class="wrap">${body}</div>
<script>applyI18n();</script>
<script src="/js/model-picker.js"></script></body></html>`;

// A small centred card, used for simple messages
const page = (title, body) => layout(title, `<div class="card" style="max-width:460px;margin:auto">${body}</div>`, 'en');

module.exports = { layout, page };
