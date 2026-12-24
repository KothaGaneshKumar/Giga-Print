const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

module.exports = ({ app, shops, orders, esc, saveData }) => {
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
    const m = req.path.match(/^\/(s|dashboard|cash|login|logout)\/([^/]+)(\/[^/]*)?/i);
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

  const auth = (req, res, next) => {
    const d = Buffer.from((req.headers.authorization || '').split(' ')[1] || '', 'base64').toString();
    if (!process.env.ADMIN_PASSWORD || d.slice(d.indexOf(':') + 1) !== process.env.ADMIN_PASSWORD) {
      return res.set('WWW-Authenticate', 'Basic').sendStatus(401);
    }
    next();
  };

  // All shop actions go through this
  const action = (path, fn) => app.post(path, auth, (req, res) => {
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

  app.post('/admin/dueday', auth, (req, res) => {
    const d = Number(req.body.day);
    if (req.body.token === token && Number.isInteger(d) && d >= 1 && d <= 28) {
      Object.values(shops).forEach((s) => { s.dueDay = d; });
      saveData();
    }
    res.redirect('/admin');
  });

  // Owner photo, visible to the admin only
  app.get('/admin/photo/:slug', auth, (req, res) => {
    const slug = req.params.slug;
    const file = has(slug) && path.resolve('photos', slug + '-owner');
    if (!file || !fs.existsSync(file)) return res.sendStatus(404);
    const data = fs.readFileSync(file);
    const type = data[0] === 0xff ? 'image/jpeg' : data[0] === 0x89 ? 'image/png' : 'image/webp';
    res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' }).send(data);
  });

  app.get('/admin', auth, (req, res) => {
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
          <div>Printer model: ${esc(s.model || '-')}</div><div>Printer IP: ${esc(s.printerIp || '-')}</div>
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
<link rel="stylesheet" href="/css/admin.css">
<main><h1>Master Admin</h1>${report}<p><form><input type="month" name="m" value="${month}" onchange="this.form.submit()"></form></p>
<form class="set" method="POST" action="/admin/dueday">${hidden}
  Commission due date: day <input type="number" name="day" min="1" max="28" value="${dueDay()}" required> of every month (for the previous month)
  <button>Save due date</button></form>
<div class="grid">${stat('Shops', paidList.length)}${stat('Online now', online)}${stat('Total income (Rs)', total, 1)}${stat('Your commission (Rs)', total * fee / 100, 1)}${stat('Cash share this month (Rs)', cashTotal * fee / 100, 1)}${stat('Pending from past months (Rs)', due, 1)}</div>
<div class="grid">${cards || 'No shops yet.'}</div>
<div class="log"><h2>Recent logins</h2>${recent || 'No logins recorded yet.'}</div></main>
<script>var ADMIN_TOKEN = '${token}';</script>
<script src="/js/admin.js"></script>`);
  });
};
