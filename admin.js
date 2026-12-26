const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

module.exports = ({ app, shops, orders, esc, saveData, sessions, parseCookies, checkPassword, setPassword }) => {
  const token = crypto.randomBytes(16).toString('hex');
  const fee = Number(process.env.PLATFORM_FEE_PERCENT || 0);
  const IST = { timeZone: 'Asia/Kolkata' };
  const time = (t) => new Date(t).toLocaleString('en-IN', { ...IST, dateStyle: 'medium', timeStyle: 'short' });
  const date = (t) => new Date(t).toLocaleDateString('en-IN', { ...IST, dateStyle: 'medium' });
  const ymd = (t) => new Date(t).toLocaleDateString('en-CA', IST);
  const monthOf = (t) => ymd(t).slice(0, 7);
  const monthName = (m) => new Date(m + '-15T12:00:00+05:30').toLocaleDateString('en-IN', { ...IST, month: 'short', year: 'numeric' });
  const has = (slug) => Object.prototype.hasOwnProperty.call(shops, slug);

  // Commission due day: same for all shops
  const dueDay = () => Object.values(shops).find((s) => s.dueDay)?.dueDay || Number(process.env.COMMISSION_DUE_DAY) || 5;
  // Commission of a month is due on that day of the NEXT month
  const dueDate = (m) => {
    const [y, mo] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mo, dueDay())).toISOString().slice(0, 10);
  };

  // Unpaid commission (cash orders) of completed months
  const pending = (slug, s) => {
    const current = monthOf(Date.now());
    const by = {};
    orders.forEach((o) => {
      if (o.slug !== slug || !o.counted || o.method !== 'cash') return;
      const m = monthOf(o.createdAt);
      if (m < current && !(s.paid || {})[m]) by[m] = (by[m] || 0) + o.total;
    });
    return Object.keys(by).sort().map((m) => ({
      month: m,
      amount: Math.round(by[m] * fee) / 100,
      due: dueDate(m),
      late: ymd(Date.now()) > dueDate(m),
    })).filter((x) => x.amount > 0);
  };

  const demandText = (list) => {
    const sum = list.reduce((t, x) => t + x.amount, 0);
    const lines = list.map((x) => `${monthName(x.month)}: Rs ${x.amount.toFixed(2)} (due ${date(x.due)}${x.late ? ', OVERDUE' : ''})`);
    return `GigaPrint commission pending: Rs ${sum.toFixed(2)}\n${lines.join('\n')}\nPlease pay to the GigaPrint admin.`;
  };

  // Block unpaid shops, record owner logins, show commission demand
  app.use((req, res, next) => {
    const m = req.path.match(/^\/(s|scan|dashboard|cash|login|logout)\/([^/]+)(\/[^/]*)?/i);
    const s = m && has(m[2]) && shops[m[2]];
    if (!s) return next();
    const area = m[1].toLowerCase();
    const paying = area === 's' && /^\/verify/i.test(m[3] || ''); // let an already paid order finish
    if (s.blocked && area !== 'logout' && !paying) {
      return res.status(403).send('<meta name="viewport" content="width=device-width"><h2 style="font-family:sans-serif;text-align:center;margin-top:20vh">This shop is temporarily unavailable.<br><small>Shop owner: please contact the GigaPrint admin.</small></h2>');
    }

    // Commission notice on the shop owner's dashboard
    if (area === 'dashboard' && req.method === 'GET' && (!m[3] || m[3] === '/')) {
      const send = res.send.bind(res);
      res.send = (body) => {
        const list = pending(m[2], s);
        if (res.statusCode === 200 && list.length && typeof body === 'string' && body.trimStart().startsWith('<')) {
          const banner = `<div style="background:#d32f2f;color:#fff;padding:12px;font-family:sans-serif;white-space:pre-line">${esc(demandText(list))}</div>`;
          body = /<body[^>]*>/i.test(body) ? body.replace(/<body[^>]*>/i, (tag) => tag + banner) : body + banner;
        }
        return send(body);
      };
    }

    res.on('finish', () => {
      const now = Date.now();
      if (area === 'login' && req.method === 'POST' && String(res.getHeader('Location')).startsWith('/dashboard/')) {
        s.logins = [now, ...(s.logins || [])].slice(0, 20);
        s.lastSeen = now;
        saveData();
      }
      if (area === 'dashboard' && req.method === 'GET' && [200, 304].includes(res.statusCode)) s.lastSeen = now;
      if (area === 'logout') s.lastSeen = 0;
    });
    next();
  });

  // ---------- Admin sign-in ----------
  const admins = new Map(); // token -> expiry time. A server restart signs the admin out.
  const fails = new Map();  // ip -> { n, until }
  const HOURS = 8;
  const same = (a, b) => crypto.timingSafeEqual(...[a, b].map((v) => crypto.createHash('sha256').update(String(v)).digest()));
  const signedIn = (req) => admins.get(parseCookies(req).gp_a) > Date.now();
  const isOwner = (req) => Boolean(sessions[parseCookies(req).gp_s]);
  const cookie = (v, age) => `gp_a=${v}; HttpOnly; Path=/admin; SameSite=Strict; Max-Age=${age}`;
  const MSG = {
    bad: 'Wrong email/username or password.',
    role: 'This is a Shop Owner account. It cannot open the Admin Portal.',
    wait: 'Too many wrong attempts. Try again in 15 minutes.',
    setup: 'Admin login is not set up. Add ADMIN_PASSWORD to the .env file and restart.',
  };

  const shell = (body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GigaPrint Admin Portal</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;font:16px system-ui,sans-serif;color:#e8edf6;background:radial-gradient(circle at 12% 18%,#0093c955,transparent 40%),radial-gradient(circle at 88% 30%,#d6006f4d,transparent 40%),radial-gradient(circle at 50% 100%,#ffc70033,transparent 45%),#0a0d14}
header{display:flex;justify-content:space-between;align-items:center;padding:12px 20px;border-bottom:1px solid #ffffff1a}a{color:#38d0ff}summary{cursor:pointer;list-style:none;font-size:1.4rem}
nav{position:absolute;left:12px;top:52px;background:#141b2b;border:1px solid #ffffff26;border-radius:10px;padding:10px 18px;z-index:2}nav a{display:block;padding:7px 0}
main{max-width:400px;margin:8vh auto;padding:28px;background:#ffffff0f;border:1px solid #ffffff26;border-radius:18px;backdrop-filter:blur(14px);box-shadow:0 0 40px #0093c933}
.badge{display:inline-block;border:1px solid #ff3d9a;color:#ff7ab8;border-radius:99px;padding:3px 12px;font-size:12px;font-weight:700;letter-spacing:.08em}
label{display:block;margin:14px 0 5px;font-weight:600;font-size:14px}input{width:100%;padding:11px;border-radius:8px;border:1px solid #ffffff33;background:#0a0d14;color:inherit;font:inherit}
button{font:inherit;cursor:pointer;border-radius:8px}.go{width:100%;margin-top:18px;padding:12px;border:0;font-weight:800;color:#fff;background:linear-gradient(90deg,#0093c9,#d6006f)}
.eye{margin-top:6px;background:none;border:1px solid #ffffff33;color:inherit;font-size:13px;padding:4px 10px}.err{color:#ff8a8a;font-weight:700}.links{display:flex;justify-content:space-between;font-size:14px;margin-top:16px}</style></head><body>
<header><details><summary aria-label="Menu">&#9776;</summary><nav><a href="/">Home</a><a href="/register">Registration</a><a href="/admin/login">Admin Login</a><a href="/login">Shop Owner Login</a></nav></details><b>GigaPrint</b><a href="/login">Login</a></header>
<main>${body}</main></body></html>`;

  // Everything under /admin needs an admin session, except sign-in and password help
  app.use('/admin', (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin' });
    const p = req.path.toLowerCase().replace(/\/+$/, '');
    if (p === '/login' || p === '/forgot' || signedIn(req)) return next();
    res.redirect('/admin/login' + (isOwner(req) ? '?e=role' : ''));
  });

  app.get('/admin/login', (req, res) => {
    if (signedIn(req)) return res.redirect('/admin/dashboard');
    const err = MSG[req.query.e];
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'");
    res.send(shell(`<span class="badge">ADMIN PORTAL &middot; RESTRICTED</span><h1>Sign in</h1>
      ${err ? `<p class="err" role="alert">${err}</p>` : ''}
      <form method="POST" action="/admin/login">
        <label for="u">Email or admin username</label><input id="u" name="user" autocomplete="username" required autofocus>
        <label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required>
        <button type="button" class="eye" onclick="var p=document.getElementById('p'),s=p.type==='password';p.type=s?'text':'password';this.textContent=s?'Hide password':'Show password'">Show password</button>
        <label><input type="checkbox" name="remember" style="width:auto"> Remember me for 7 days</label>
        <button class="go">Sign In</button>
        <p style="font-size:13px">Authorized Giga Print administrators only.</p>
      </form>
      <div class="links"><a href="/admin/forgot">Forgot password?</a><a href="/">&larr; Back to Home</a></div>`));
  });

  app.post('/admin/login', (req, res) => {
    const back = (e) => res.redirect('/admin/login?e=' + e);
    const ADMIN = process.env.ADMIN_PASSWORD;
    if (!ADMIN) return back('setup');
    const ip = req.socket.remoteAddress;
    let f = fails.get(ip);
    if (!f || f.until < Date.now()) f = { n: 0, until: Date.now() + 15 * 60000 };
    if (f.n >= 5) return back('wait');
    const user = String(req.body.user || '').trim().toLowerCase();
    const pw = String(req.body.password || '');
    const names = [process.env.ADMIN_USERNAME || 'admin', process.env.ADMIN_EMAIL].filter(Boolean).map((n) => n.toLowerCase());
    if (names.includes(user) && same(pw, ADMIN)) {
      fails.delete(ip);
      const t = crypto.randomBytes(32).toString('hex');
      const hours = req.body.remember ? 24 * 7 : HOURS;
      admins.set(t, Date.now() + hours * 3600000);
      res.setHeader('Set-Cookie', cookie(t, hours * 3600));
      return res.redirect('/admin/dashboard');
    }
    f.n++; fails.set(ip, f);
    // Say "shop owner" only when that owner's password is also right, so emails cannot be probed
    const owner = Object.values(shops).some((s) => s && String(s.email).toLowerCase() === user && checkPassword(s, pw));
    back(owner ? 'role' : 'bad');
  });

  app.get('/admin/forgot', (req, res) => res.send(shell(`<span class="badge">ADMIN PORTAL</span><h1>Reset password</h1>
    <p>On the server computer, change <b>ADMIN_PASSWORD</b> in the .env file, then restart GigaPrint.</p><a href="/admin/login">Back to Admin Login</a>`)));

  app.post('/admin/logout', (req, res) => {
    admins.delete(parseCookies(req).gp_a);
    res.setHeader('Set-Cookie', cookie('', 0));
    res.redirect('/admin/login');
  });

  app.get('/admin', (req, res) => res.redirect('/admin/dashboard'));

  // All shop actions go through this
  const action = (path, fn) => app.post(path, (req, res) => {
    const slug = req.params.slug;
    if (req.body.token === token && has(slug)) { fn(shops[slug], req, slug); saveData(); }
    res.redirect('/admin');
  });

  action('/admin/block/:slug', (s, req) => { s.blocked = req.body.block === '1'; });

  action('/admin/reminded/:slug', (s) => { s.remindedAt = Date.now(); });

  action('/admin/paid/:slug', (s, req, slug) => {
    const months = String(req.body.months || '').split(',');
    pending(slug, s).filter((x) => months.includes(x.month)).forEach((x) => {
      s.paid = { ...s.paid, [x.month]: { at: Date.now(), amount: x.amount } };
    });
  });

  action('/admin/registered/:slug', (s, req) => {
    const t = Date.parse(req.body.date + 'T12:00:00+05:30');
    if (t) s.registeredAt = t;
  });

  action('/admin/delete/:slug', (s, req, slug) => {
    if (req.body.confirm !== slug) return;
    // Keep old orders as records, but detach them so a new shop with this name starts fresh
    const archived = `${slug}~deleted${Date.now()}`;
    orders.forEach((o) => { if (o.slug === slug) o.slug = archived; });
    delete shops[slug];
  });

  // Reset a shop owner's password. The new one is shown once, so the admin can pass it on.
  app.post('/admin/password/:slug', (req, res) => {
    const slug = req.params.slug;
    if (req.body.token !== token || !has(slug)) return res.redirect('/admin');
    const typed = String(req.body.pw || '').trim();
    if (typed && typed.length < 6) return res.status(400).send(shell('<h1>Password too short</h1><p>Use at least 6 characters.</p><a href="/admin/dashboard">Back</a>'));
    const pw = typed || crypto.randomBytes(6).toString('base64url');
    const s = shops[slug];
    setPassword(s, pw);
    Object.keys(sessions).forEach((t) => { if (sessions[t] === slug) delete sessions[t]; }); // log out old sessions
    s.passwordResetAt = Date.now();
    saveData();
    let phone = String(s.whatsapp || '').replace(/\D/g, '').replace(/^0/, '');
    if (phone.length === 10) phone = '91' + phone;
    const msg = `Hello ${s.name}, your new GigaPrint password is: ${pw}\nLog in with ${s.email}, then change it in your Profile.`;
    res.send(shell(`<span class="badge">ADMIN PORTAL</span><h1>Password changed</h1>
      <p>Shop: <b>${esc(s.name)}</b><br>Email: ${esc(s.email)}<br>New password: <b>${esc(pw)}</b></p>
      <p>Note it now. It is not shown again.</p>
      <p><a href="https://wa.me/${phone}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener noreferrer">Send by WhatsApp</a></p>
      <a href="/admin/dashboard">Back to dashboard</a>`));
  });

  app.post('/admin/dueday', (req, res) => {
    const d = Number(req.body.day);
    if (req.body.token === token && Number.isInteger(d) && d >= 1 && d <= 28) {
      Object.values(shops).forEach((s) => { s.dueDay = d; });
      saveData();
    }
    res.redirect('/admin');
  });

  // Owner photo, visible to the admin only
  app.get('/admin/photo/:slug', (req, res) => {
    const slug = req.params.slug;
    const file = has(slug) && path.resolve('photos', slug + '-owner');
    if (!file || !fs.existsSync(file)) return res.sendStatus(404);
    const data = fs.readFileSync(file);
    const type = data[0] === 0xff ? 'image/jpeg' : data[0] === 0x89 ? 'image/png' : 'image/webp';
    res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' }).send(data);
  });

  app.get('/admin/dashboard', (req, res) => {
    const month = /^\d{4}-\d{2}$/.test(req.query.m) ? req.query.m : monthOf(Date.now());
    let total = 0, cashTotal = 0, online = 0, due = 0, i = 0;
    const hidden = `<input type="hidden" name="token" value="${token}">`;

    // Only shops that are not waiting for the registration payment
    const paidList = Object.entries(shops).filter(([, s]) => s && s.paid !== false);
    const rows = [];

    const cards = paidList.map(([slug, s]) => {
      const list = orders.filter((o) => o.slug === slug && o.counted && monthOf(o.createdAt) === month);
      const sum = list.reduce((t, o) => t + o.total, 0);
      const cash = list.filter((o) => o.method === 'cash').reduce((t, o) => t + o.total, 0);
      const on = Date.now() - (s.lastSeen || 0) < 120000;
      const owe = pending(slug, s);
      const oweSum = owe.reduce((t, x) => t + x.amount, 0);
      total += sum; cashTotal += cash; due += oweSum; if (on && !s.blocked) online++;

      const url = (a) => `/admin/${a}/${encodeURIComponent(slug)}`;
      const joined = s.registeredAt || s.createdAt;
      const first = orders.filter((o) => o.slug === slug).map((o) => +new Date(o.createdAt)).sort((a, b) => a - b)[0];
      const regText = joined ? date(joined) : first ? `not recorded (first order ${date(first)})` : 'not recorded';

      let phone = String(s.whatsapp || '').replace(/\D/g, '').replace(/^0/, '');
      if (phone.length === 10) phone = '91' + phone;

      const reminded = s.remindedAt && monthOf(s.remindedAt) === monthOf(Date.now());

      const demand = owe.length
        ? `<div class="due">${owe.map((x) => `<div>${monthName(x.month)}: <b>Rs ${x.amount.toFixed(2)}</b> by ${date(x.due)} ${x.late ? '<span class="tag red">Overdue</span>' : ''}</div>`).join('')}
            <a class="btn go" href="sms:+${phone}?body=${encodeURIComponent(`Hello ${s.name},\n${demandText(owe)}`)}" data-r="${url('reminded')}">Send SMS reminder</a>
            <small>${reminded ? 'SMS opened on ' + date(s.remindedAt) : 'Not reminded this month'}</small>
            <form method="POST" action="${url('paid')}" onsubmit="return confirm('Payment received?')">${hidden}
              <input type="hidden" name="months" value="${owe.map((x) => x.month).join(',')}"><button class="go">Mark as paid</button></form></div>`
        : '<p><small>No commission pending</small></p>';

      const history = Object.entries(s.paid || {}).sort().reverse()
        .map(([m, p]) => `<div>${monthName(m)}: Rs ${p.amount.toFixed(2)}, paid ${date(p.at)}</div>`).join('');

      const status = s.blocked ? 'Blocked' : on ? 'Online' : 'Offline';
      rows.push(`<tr><td>${esc(s.name)}</td><td><span class="tag ${status}">${status}</span></td><td>${list.length}</td><td>Rs ${sum.toFixed(2)}</td><td>Rs ${(sum * fee / 100).toFixed(2)}</td><td>Rs ${oweSum.toFixed(2)}</td></tr>`);
      const rate = (v) => (v === undefined ? '-' : 'Rs ' + esc(String(v)));
      const profile = `<details><summary>Owner profile</summary>
          <div>Email: ${esc(s.email)}</div><div>WhatsApp: ${esc(s.whatsapp)}</div>
          <div>Printer model: ${esc(s.model || '-')}</div><div>Printer IP: ${esc(s.printerIp || '-')}</div><div>Location: ${esc(s.location || '-')}</div>
          <div>B/W single / double: ${rate(s.rateBwSingle)} / ${rate(s.rateBwDouble)}</div>
          <div>Color single / double: ${s.color ? rate(s.rateColorSingle) + ' / ' + rate(s.rateColorDouble) : 'No color'}</div></details>`;

      return `<div class="card ${s.blocked ? 'off' : ''}" style="animation-delay:${i++ * 0.08}s">
        <div class="top"><div class="av">${s.ownerPhoto ? `<img src="${url('photo')}?v=${Number(s.ownerPhoto)}" alt="">` : esc(String(s.name).charAt(0).toUpperCase())}</div>
          <div><b>${esc(s.name)}</b><br><small>${esc(s.email)}<br>${esc(s.whatsapp)}</small></div></div>
        <p>${s.blocked ? '<span class="tag red">Blocked</span>' : on ? '<span class="dot"></span> Online now' : 'Offline'}<br>
          <small>Last login: ${s.logins && s.logins[0] ? time(s.logins[0]) : 'not recorded yet'}</small></p>
        <div class="nums"><span>Orders<b>${list.length}</b></span><span>Income<b>Rs ${sum.toFixed(2)}</b></span>
          <span>Your ${fee}%<b>Rs ${(sum * fee / 100).toFixed(2)}</b></span><span>Cash share this month<b>Rs ${(cash * fee / 100).toFixed(2)}</b></span></div>
        ${demand}
        ${profile}
        <details><summary>Login history</summary>${(s.logins || []).map((t) => `<div>${time(t)}</div>`).join('') || 'Nothing yet'}</details>
        <details><summary>Payment history</summary>${history || 'Nothing yet'}</details>
        <details><summary>Reset password</summary>
          <form method="POST" action="${url('password')}" onsubmit="return confirm('Change this shop owner\\'s password?')">${hidden}
            <input name="pw" minlength="6" autocomplete="off" placeholder="Leave empty to generate"> <button>Change password</button></form></details>
        <details><summary>Set registration date</summary>
          <form method="POST" action="${url('registered')}">${hidden}
            <input type="date" name="date" required value="${joined ? ymd(joined) : ''}"> <button>Save</button></form></details>
        <form method="POST" action="${url('block')}" onsubmit="return confirm('Are you sure?')">${hidden}
          <input type="hidden" name="block" value="${s.blocked ? 0 : 1}">
          <button class="${s.blocked ? 'go' : 'stop'}">${s.blocked ? 'Unblock account' : 'Block account'}</button></form>
        <form method="POST" action="${url('delete')}" data-slug="${esc(slug)}" onsubmit="this.confirm.value=prompt('This cannot be undone. Type ' + this.dataset.slug + ' to delete');return this.confirm.value===this.dataset.slug">
          ${hidden}<input type="hidden" name="confirm"><button class="del">Delete shop</button></form>
        <p class="reg"><small>Registered on: ${regText}</small></p></div>`;
    }).join('');

    // Income of the last 12 months that have orders
    const ids = new Set(paidList.map(([slug]) => slug));
    const byMonth = {};
    orders.forEach((o) => {
      if (!o.counted || !ids.has(o.slug)) return;
      const m = monthOf(o.createdAt);
      const x = byMonth[m] || (byMonth[m] = { n: 0, total: 0 });
      x.n++; x.total += o.total;
    });
    const months = Object.keys(byMonth).sort().reverse().slice(0, 12)
      .map((m) => `<tr><td>${monthName(m)}</td><td>${byMonth[m].n}</td><td>Rs ${byMonth[m].total.toFixed(2)}</td><td>Rs ${(byMonth[m].total * fee / 100).toFixed(2)}</td></tr>`).join('');

    const report = `<details class="rep"><summary>📊 Shop reports</summary><div class="set">
      <h2>Shop status (${monthName(month)})</h2><div class="tw"><table>
        <tr><th>Shop</th><th>Status</th><th>Orders</th><th>Income</th><th>Commission</th><th>Pending</th></tr>
        ${rows.join('') || '<tr><td colspan="6">No shops yet.</td></tr>'}</table></div>
      <h2>Monthly income</h2><div class="tw"><table>
        <tr><th>Month</th><th>Orders</th><th>Income</th><th>Your commission</th></tr>
        ${months || '<tr><td colspan="4">No income yet.</td></tr>'}</table></div></div></details>`;

    const recent = paidList.map(([, s]) => s).flatMap((s) => (s.logins || []).map((t) => ({ t, name: s.name })))
      .sort((a, b) => b.t - a.t).slice(0, 8)
      .map((x) => `<div class="row"><b>${esc(x.name)}</b><span>${time(x.t)}</span></div>`).join('');

    const stat = (label, value, money) => `<div class="stat">${label}<b data-n="${value}" data-m="${money ? 1 : 0}">0</b></div>`;

    res.send(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GigaPrint Admin</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;background:#0f1624;color:#e8edf6;padding:20px}
main{max-width:1000px;margin:auto}h1{margin:0}h1:after{content:"";display:block;height:6px;width:150px;margin-top:6px;border-radius:4px;background:linear-gradient(90deg,#0093c9,#d6006f,#ffc700,#0093c9);background-size:200%;animation:flow 3s linear infinite}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin:18px 0}
.stat,.card,.log,.set{background:#18223a;border:1px solid #2c3955;border-radius:14px;padding:16px;animation:up .5s both}
.stat b{display:block;font-size:1.9rem;color:#ffc700}.card{transition:transform .2s,border-color .2s}.card:hover{transform:translateY(-4px);border-color:#38bdf0}
.off{opacity:.65;border-color:#d32f2f}.top{display:flex;gap:12px;align-items:center}small{color:#9aa6bb}
.av{width:46px;height:46px;border-radius:50%;background:#d6006f;display:grid;place-items:center;font-weight:800;flex:none}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#3ddc9f;animation:pulse 1.4s infinite}
.tag{padding:2px 10px;border-radius:99px}.red{background:#d32f2f}
.nums{display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:13px;color:#9aa6bb}.nums b{display:block;font-size:17px;color:#e8edf6}
.due{border:1px solid #ffc700;border-radius:10px;padding:10px;margin-top:12px}
details{margin:12px 0}button,.btn,input[type=month],input[type=date],input[type=number]{font:inherit;border:0;border-radius:8px;padding:10px 14px}
button,.btn{display:block;width:100%;margin-top:8px;color:#fff;font-weight:700;cursor:pointer;text-align:center;text-decoration:none;background:#2c3955}
.stop{background:#d32f2f}.go{background:#12805c}.del{background:none;border:1px solid #d32f2f;color:#ff8a8a}
.row{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #2c3955}
.rep>summary{display:inline-block;padding:8px 14px;border-radius:8px;background:#0093c9;font-weight:700;cursor:pointer;list-style:none}
.tw{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px;border-bottom:1px solid #2c3955;white-space:nowrap}
.Online{background:#12805c}.Offline{background:#2c3955}.Blocked{background:#d32f2f}
.av{overflow:hidden}.av img{width:100%;height:100%;object-fit:cover}.reg{border-top:1px solid #2c3955;padding-top:10px;margin-bottom:0}
@keyframes up{from{opacity:0;transform:translateY(24px)}}@keyframes flow{to{background-position:200%}}
@keyframes pulse{0%{box-shadow:0 0 0 0 #3ddc9f99}100%{box-shadow:0 0 0 10px #3ddc9f00}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style>
<main><form method="POST" action="/admin/logout" style="float:right"><button>Log out</button></form><h1>Master Admin</h1>${report}<p><form><input type="month" name="m" value="${month}" onchange="this.form.submit()"></form></p>
<form class="set" method="POST" action="/admin/dueday">${hidden}
  Commission due date: day <input type="number" name="day" min="1" max="28" value="${dueDay()}" required> of every month (for the previous month)
  <button>Save due date</button></form>
<div class="grid">${stat('Shops', paidList.length)}${stat('Online now', online)}${stat('Total income (Rs)', total, 1)}${stat('Your commission (Rs)', total * fee / 100, 1)}${stat('Cash share this month (Rs)', cashTotal * fee / 100, 1)}${stat('Pending from past months (Rs)', due, 1)}</div>
<div class="grid">${cards || 'No shops yet.'}</div>
<div class="log"><h2>Recent logins</h2>${recent || 'No logins recorded yet.'}</div></main>
<script>
document.querySelectorAll('[data-n]').forEach(function (e) {
  var end = +e.dataset.n, start = performance.now();
  (function step(now) {
    var p = Math.max(0, Math.min(1, (now - start) / 900));
    e.textContent = (end * p).toFixed(+e.dataset.m ? 2 : 0);
    if (p < 1) requestAnimationFrame(step);
  })(start);
});
document.querySelectorAll('[data-r]').forEach(function (a) {
  a.addEventListener('click', function () {
    fetch(a.dataset.r, { method: 'POST', body: new URLSearchParams({ token: '${token}' }), keepalive: true, redirect: 'manual' });
  });
});
setInterval(function () { if (!document.querySelector('details[open]') && document.activeElement.tagName !== 'INPUT') location.reload(); }, 60000);
</script>`);
  });
};