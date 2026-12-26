// GigaPrint landing page. Edit site.json for gallery, founder details and manual counts.
const fs = require('fs');
const path = require('path');

module.exports = ({ app, shops, orders, esc, bg }) => {
  const site = () => {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'site.json'), 'utf8')); }
    catch (e) { console.log('site.json error:', e.message); return {}; }
  };
  const stats = () => {
    const c = site();
    return {
      shops: Object.values(shops).filter((s) => s.paid !== false && !s.blocked).length,
      prints: orders.filter((o) => o.counted).reduce((t, o) => t + o.pages * o.copies, 0),
      locations: c.locationsCovered ?? new Set(Object.values(shops).filter((s) => s.paid !== false && !s.blocked && s.location).map((s) => s.location.trim().toLowerCase())).size,
      kiosks: c.offlineKiosks ?? null,
    };
  };
  app.get('/api/stats', (req, res) => res.set('Cache-Control', 'no-store').json(stats()));

  app.get('/', (req, res) => {
    const c = site(), f = c.founder || {}, n = stats();
    const minutes = Number(process.env.FILE_TIMEOUT_MINUTES || 60);
    const logo = fs.existsSync(path.join(__dirname, 'public', 'logo.png'));
    const mark = (cls) => logo ? `<img class="${cls}" src="/media/logo.png" alt="Giga Print logo">` : `<b class="${cls}">Giga Print</b>`;
    const kpi = [['shops', 'Registered shops', 'M3 10l2-6h14l2 6M5 10v10h14V10'], ['prints', 'Pages printed', 'M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7z'], ['locations', 'Locations covered', 'M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12zM12 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'], ['kiosks', 'Offline kiosks', 'M6 3h12v18H6zM9 7h6M9 11h6M11 17h2']]
      .map(([k, label, d]) => `<div class="kpi"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg><b data-k="${k}" data-v="${n[k] ?? ''}">${n[k] ?? '—'}</b><span><i></i>${label}</span></div>`).join('');
    const registered = Object.values(shops).filter((s) => s.paid !== false && !s.blocked && s.location)
      .map((s) => ({ name: s.name, city: s.location, type: 'partner' }));
    const cards = [...registered, ...(c.gallery || [])].map((g) => `<button class="shot" data-type="${esc(g.type)}" data-name="${esc(g.name)}" data-info="${esc([g.city, g.status, g.hours].filter(Boolean).join(', '))}">
      ${g.image ? `<img src="${esc(g.image)}" alt="" loading="lazy">` : '<span class="ph">Photo coming soon</span>'}<strong>${esc(g.name)}</strong><small>${esc(g.city)}</small></button>`).join('');
    const contact = [['Founder', f.name], ['Email', f.email, 'mailto:'], ['Phone', f.phone, 'tel:'], ['Location', f.location]]
      .filter((x) => x[1]).map(([l, v, h]) => `<p>${l}: ${h ? `<a href="${h}${esc(v)}">${esc(v)}</a>` : esc(v)}</p>`).join('') || '<p>Contact details coming soon.</p>';

    const links = [['#hero', 'Home'], ['#stats', 'Live stats'], ['#how-it-works', 'How it works'], ['#about', 'About Giga Print'], ['#gallery', 'Location gallery'], ['#help-center', 'Help center'], ['/register', 'Get started'], ['/login', 'Shop owner login']]
      .map(([h, t]) => `<a href="${h}">${t}</a>`).join('');
    const social = Object.entries(c.socials || {}).filter(([, u]) => /^https:\/\//.test(u)).map(([k, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(k)}</a>`).join(' ');

    res.send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Giga Print: scan, upload, print</title>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;800&display=swap" rel="stylesheet">
<style>
:root{--k:#0f172a;--c:#06b6d4;--m:#ec4899;--y:#facc15;--s:#94a3b8}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:70px}
body{margin:0;background:var(--k);color:#fff;font:16px/1.65 "Plus Jakarta Sans",system-ui,sans-serif}
a{color:inherit}h1,h2,h3{line-height:1.15;margin:0 0 14px}h1{font-size:clamp(2.2rem,6vw,4.2rem);letter-spacing:-.03em}h2{font-size:2rem}
p{color:#cbd5e1}
.top{position:fixed;inset:0 0 auto;z-index:5;height:66px;display:flex;justify-content:space-between;align-items:center;padding:0 20px;transition:.3s}
.top.on{background:#0f172ac7;backdrop-filter:blur(12px)}.brand{text-decoration:none;font-weight:800;display:flex;align-items:center;gap:8px}
.ni{height:40px;width:auto;object-fit:contain}
.icon{background:none;border:0;color:#fff;font-size:1.6rem;cursor:pointer}
#menu{margin:0 0 0 auto;height:100dvh;max-height:100dvh;width:min(300px,85vw);border:0;padding:20px;background:#111c33;color:#fff}
#menu[open]{display:flex;flex-direction:column;animation:in .25s ease-out}#menu::backdrop{background:#0009}
#menu a{padding:9px 0;text-decoration:none}#menu .adm{margin-top:auto;border:1px solid var(--m);border-radius:8px;text-align:center;color:#f9a8d4}
@keyframes in{from{transform:translateX(100%)}}
#hero{min-height:100svh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:90px 20px 70px;position:relative;background:radial-gradient(circle at 12% 25%,#06b6d433,transparent 38%),radial-gradient(circle at 88% 30%,#ec48992e,transparent 38%),radial-gradient(circle at 50% 100%,#facc151f,transparent 40%)}
.hl{display:block;width:min(360px,80vw);max-height:28svh;object-fit:contain;margin-bottom:24px;font-size:2.6rem}
#hero h1{max-width:820px}#hero p{max-width:560px}
.go{display:inline-block;background:var(--c);color:var(--k);font-weight:800;padding:14px 36px;border-radius:10px;text-decoration:none;transition:translate .2s,box-shadow .2s}.go:hover{translate:0 -3px;box-shadow:0 10px 30px #06b6d466}
.down{position:absolute;bottom:14px;font-size:1.8rem;text-decoration:none;animation:bob 1.6s ease-in-out infinite alternate}@keyframes bob{to{transform:translateY(8px)}}
section:not(#hero){padding:80px max(20px,(100% - 1080px)/2)}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:20px}
.box,.kpi{background:#ffffff0a;border:1px solid #ffffff1a;border-radius:14px;padding:22px}
.kpi svg{width:30px;height:30px;fill:none;stroke:var(--c);stroke-width:1.7}.kpi:nth-child(2) svg{stroke:var(--m)}.kpi:nth-child(3) svg{stroke:var(--y)}
.kpi b{display:block;font-size:2.8rem;font-variant-numeric:tabular-nums}.kpi i{display:inline-block;width:8px;height:8px;border-radius:50%;background:#10b981;margin-right:8px;animation:blink 1.6s infinite}@keyframes blink{50%{opacity:.25}}
.live{color:var(--s);font-size:14px}
.steps{list-style-position:inside;padding:0}.steps h3{display:inline}
.tabs{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:20px}.tabs button{font:inherit;color:#fff;background:none;border:1px solid var(--s);border-radius:99px;padding:6px 16px;cursor:pointer}.tabs button[aria-pressed=true]{background:var(--c);border-color:var(--c);color:var(--k)}
.shot{font:inherit;color:inherit;text-align:left;background:#ffffff0a;border:0;border-radius:12px;padding:0 0 12px;overflow:hidden;cursor:pointer}.shot[hidden]{display:none}
.shot img,.ph{display:grid;place-items:center;width:100%;aspect-ratio:4/3;object-fit:cover;background:#1e293b;margin-bottom:10px}.shot strong,.shot small{display:block;padding:0 14px}
#box{width:min(720px,94vw);border:0;border-radius:14px;padding:20px;background:#111c33;color:#fff}#box::backdrop{background:#000d}#box img{width:100%;max-height:60vh;object-fit:contain}
#box button{font:inherit;padding:6px 14px;margin-right:8px;cursor:pointer}
footer{border-top:4px solid;border-image:linear-gradient(90deg,var(--c) 33%,var(--m) 0 66%,var(--y) 0) 1}footer a{display:inline-block;padding:3px 0;overflow-wrap:anywhere}
:focus-visible{outline:3px solid var(--y);outline-offset:2px}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}html{scroll-behavior:auto}}
</style></head><body>
<header class="top"><a class="brand" href="#hero">${logo ? mark('ni') : ''}Giga Print</a><button class="icon" id="open" aria-label="Open menu" aria-haspopup="dialog">&#9776;</button></header>
<dialog id="menu" aria-label="Site menu"><form method="dialog"><button class="icon" aria-label="Close menu">&times;</button></form>${links}<a class="adm" href="/admin/login">Admin login</a></dialog>
<main>
<section id="hero">${mark('hl')}<h1>Print Smarter. Anywhere, Instantly.</h1><p>One QR scan connects you to a nearby print shop or offline kiosk. Upload, see your price, pay and collect.</p><a class="go" href="/register">Get Started</a><p>Already a shop owner? <a href="/login">Sign in</a></p><a class="down" href="#stats" aria-label="Scroll to live stats">&#8964;</a></section>
<section id="stats"><h2>Giga Print right now</h2><p class="live" id="upd">Updates every 30 seconds</p><div class="cols">${kpi}</div></section>
<section id="how-it-works"><h2>How it works</h2><ol class="cols steps"><li class="box"><h3>Scan the QR code</h3><p>Find it at a Giga Print shop or kiosk. No account needed.</p></li><li class="box"><h3>Upload and set up</h3><p>Send a PDF, DOCX or image, then choose color, copies and pages.</p></li><li class="box"><h3>Pay and collect</h3><p>Pay online or in cash where offered. Your file is deleted automatically.</p></li></ol></section>
<section id="about" class="cols"><div><h2>About Giga Print</h2><p>Students and offices lose time to queues, USB drives and email attachments. Giga Print lets them send a file straight from their phone.</p><p>Uploaded files are removed after printing or after about ${minutes} minutes. Order totals are kept for the shop’s records.</p></div>
<div class="box"><h3>For partner shops</h3><p>Orders queue automatically, payments are digital and there is less crowding at the counter.</p><a class="go" href="/register">Register your shop</a></div></section>
<section id="gallery"><h2>Where you can print</h2>
<div class="tabs">${[['all', 'All'], ['partner', 'Partner shops'], ['campus', 'Campus hubs'], ['kiosk', 'Offline kiosks']].map(([k, l]) => `<button data-f="${k}" aria-pressed="${k === 'all'}">${l}</button>`).join('')}</div>
<div class="cols">${cards}</div><p id="none" hidden>No locations in this group yet.</p></section>
</main>
<footer><section id="help-center" class="cols">
<div><h3>Giga Print</h3><p>Scan. Upload. Print.<br>&copy; ${new Date().getFullYear()} Giga Print</p>${social}</div>
<div><h3>Quick links</h3><a href="#hero">Home</a><br><a href="#stats">Live stats</a><br><a href="#about">About</a><br><a href="#gallery">Gallery</a><br><a href="/register">Register shop</a><br><a href="/admin/login">Admin login</a></div>
<div><h3>Help and support</h3>${(c.faqs || []).map(([q, t]) => `<details><summary>${esc(q)}</summary><p>${esc(t)}</p></details>`).join('')}</div>
<div><h3>Contact</h3>${contact}</div></section></footer>
<dialog id="box" aria-label="Location photo"><img alt=""><h3></h3><p></p><button id="prev">Previous</button><button id="next">Next</button><button id="close">Close</button></dialog>
<script>
(function(){
var $=function(i){return document.getElementById(i)},all=function(s){return Array.from(document.querySelectorAll(s))},calm=matchMedia('(prefers-reduced-motion: reduce)').matches,seen=false;
var menu=$('menu');$('open').onclick=function(){menu.showModal()};menu.onclick=function(e){if(e.target===menu||e.target.tagName==='A')menu.close()};
function bar(){document.querySelector('.top').classList.toggle('on',scrollY>20)}addEventListener('scroll',bar,{passive:true});bar();
function count(el,to){var from=Number(el.textContent)||0,t0;if(calm){el.textContent=to;return}
requestAnimationFrame(function step(t){t0=t0||t;var p=Math.min(1,(t-t0)/900);el.textContent=Math.round(from+(to-from)*p);if(p<1)requestAnimationFrame(step)})}
new IntersectionObserver(function(e,o){if(!e[0].isIntersecting)return;o.disconnect();seen=true;all('[data-v]').forEach(function(b){if(b.dataset.v!==''){b.textContent='0';count(b,+b.dataset.v)}})},{threshold:.2}).observe($('stats'));
setInterval(function(){fetch('/api/stats').then(function(r){return r.json()}).then(function(d){all('[data-k]').forEach(function(b){var v=d[b.dataset.k];if(v!==null&&seen&&String(v)!==b.dataset.v){b.dataset.v=v;count(b,v)}});$('upd').textContent='Last updated live at '+new Date().toLocaleTimeString()}).catch(function(){})},30000);
all('[data-f]').forEach(function(t){t.onclick=function(){var n=0;all('[data-f]').forEach(function(x){x.setAttribute('aria-pressed',x===t)});all('.shot').forEach(function(s){s.hidden=t.dataset.f!=='all'&&s.dataset.type!==t.dataset.f;if(!s.hidden)n++});$('none').hidden=n>0}});
var box=$('box'),img=box.querySelector('img'),list=[],i=0;
function show(k){i=(k+list.length)%list.length;var s=list[i],p=s.querySelector('img');img.hidden=!p;if(p)img.src=p.src;box.querySelector('h3').textContent=s.dataset.name;box.querySelector('p').textContent=s.dataset.info}
all('.shot').forEach(function(s){s.onclick=function(){list=all('.shot').filter(function(x){return !x.hidden});show(list.indexOf(s));box.showModal()}});
$('prev').onclick=function(){show(i-1)};$('next').onclick=function(){show(i+1)};$('close').onclick=function(){box.close()};
box.onkeydown=function(e){if(e.key==='ArrowLeft')show(i-1);if(e.key==='ArrowRight')show(i+1)};
})();
</script></body></html>`);
  });
};