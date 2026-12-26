const QRCode = require('qrcode');
const { BASE } = require('../config');
const { orders } = require('../data/store');
const { canPay } = require('../services/secrets');
const { STK, hidden, monthKey, monthLabel, monthShort, monthSummary } = require('../services/orders');
const { esc } = require('../utils/html');
const { layout } = require('./layout');
const { IP_ATTR, printerFields, langField } = require('./partials');

const decideButtons = (slug, o) => 'Collect cash' +
  ['accept', 'reject'].map((a) => `<form method="POST" action="/dashboard/${slug}/${a}/${o.id}"><button class="btn" style="padding:6px 12px">${a === 'accept' ? 'Accept and print' : 'Reject'}</button></form>`).join('');

module.exports = async (slug, s, query) => {
  const mine = orders.filter((o) => o.slug === slug && !hidden(o));
  const rows = mine.map((o) => `<tr>
    <td>${o.id}</td><td>${esc(o.customer)}</td><td>${esc(o.file)}</td>
    <td>${o.pages} x ${o.copies}</td><td data-o="${o.mode}+${o.sides}"></td>
    <td>Rs ${o.total.toFixed(2)}</td>
    <td><span class="tag ${o.status === 'Printed' ? 'ok' : /failed|expired/.test(o.status) ? 'no' : ''}" data-o="${STK[o.status] || o.status}">${esc(o.status)}</span></td>
    <td>${/pending|Verify/.test(o.status) ? decideButtons(slug, o) : o.status === 'Printing...' ? '' : `<form method="POST" action="/dashboard/${slug}/reprint/${o.id}"><button class="btn" style="padding:6px 12px" data-o="reprint"></button></form>`}</td></tr>`).join('');

  // Income figures
  const now = new Date();
  const curKey = monthKey(now);
  const keys = [...new Set([curKey, ...mine.filter((o) => o.createdAt).map((o) => monthKey(o.createdAt))])].sort().reverse();
  const key = keys.includes(query.m) ? query.m : curKey;
  const sm = monthSummary(slug, key);
  const smNow = monthSummary(slug, curKey);
  const todayIncome = mine
    .filter((o) => o.counted && o.createdAt && new Date(o.createdAt).toDateString() === now.toDateString())
    .reduce((a, o) => a + o.total, 0);
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthEnd = key === curKey && now.getDate() === lastDay;

  // Bars for the last 6 months
  const last6 = [];
  for (let i = 5; i >= 0; i--) last6.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  const vals = last6.map((k) => monthSummary(slug, k).total);
  const max = Math.max(...vals, 1);
  const bars = last6.map((k, i) => {
    const h = vals[i] ? Math.max(8, Math.round((vals[i] / max) * 130)) : 3;
    return `<div class="bcol"><div class="bval">Rs ${Math.round(vals[i])}</div><div class="bbar ${k === key ? 'sel' : ''}" style="height:${h}px"></div><div class="blab">${monthShort(k)}</div></div>`;
  }).join('');

  const link = `${BASE}/s/${slug}`;
  const qr = await QRCode.toDataURL(link, { width: 220 });
  const stat = (k, v, cls) => `<div class="card stat"><div class="mu" data-i="${k}"></div><div class="total" style="font-size:${cls || '1.7rem'}">${v}</div></div>`;
  const initial = esc((s.name || '?').trim().charAt(0).toUpperCase());

  return layout('Dashboard', `
  <script>var SLUG = ${JSON.stringify(slug)};</script>
  <div class="dhead">
    <div class="pwrap">
      <div class="avatar">${s.ownerPhoto ? `<img src="/dashboard/${slug}/photo?v=${s.ownerPhoto}" alt="Owner">` : initial}</div>
      <button type="button" class="cam" aria-label="Change profile photo" title="Change profile photo" onclick="this.focus();document.getElementById('op').click()">📷</button>
      <form method="POST" action="/dashboard/${slug}/photo" enctype="multipart/form-data">
        <input id="op" name="ownerPhoto" type="file" accept="image/jpeg,image/png,image/webp" hidden onchange="if(this.files[0]){if(this.files[0].size>5242880){alert('Choose a photo under 5 MB.');this.value=''}else this.form.submit()}">
      </form>
    </div>
    <div class="grow"><h1>${esc(s.name)}</h1><div class="mu">${esc(s.email)}</div></div>
    ${query.saved ? '<span class="chip saved" data-o="saved"></span>' : ''}
    ${query.e === 'photo' ? '<p class="err">Choose a JPG, PNG or WEBP photo under 5 MB.</p>' : ''}
    <span class="tag" id="ps">Checking printer…</span>
    <script src="/js/dashboard/printer-status.js"></script>
    <form method="POST" action="/logout/${slug}"><button class="btn ghost" data-i="logout"></button></form>
  </div>

  <div id="cashAlert" class="card" role="alert" hidden style="border:3px solid #e91e63;font-weight:700;cursor:pointer"></div>
  <script src="/js/dashboard/cash-alert.js"></script>

  <div class="tabs" role="tablist">
    <button class="nv" id="pv" type="button" aria-label="Previous">&#8249;</button>
    <button class="tb" role="tab" data-t="orders" data-i="tabOrders" type="button"></button>
    <button class="tb" role="tab" data-t="income" data-i="tabIncome" type="button"></button>
    <button class="tb" role="tab" data-t="rates" data-i="tabRates" type="button"></button>
    <button class="tb" role="tab" data-t="profile" data-i="tabProfile" type="button"></button>
    <button class="nv" id="nx" type="button" aria-label="Next">&#8250;</button>
  </div>

  <div class="panel" id="p-orders">
    <div class="three">
      ${stat('todayIncome', 'Rs ' + todayIncome.toFixed(2))}
      ${stat('monthIncome', 'Rs ' + smNow.total.toFixed(2))}
      ${stat('allOrders', mine.length)}
    </div>
    <div class="card"><h2 data-i="ordersH"></h2><div class="tw"><table>
      <tr><th data-i="thOrder"></th><th data-i="cust"></th><th data-i="thFile"></th><th data-i="thPages"></th><th data-i="type"></th><th data-i="total"></th><th data-i="thStatus"></th><th></th></tr>
      ${rows || '<tr><td colspan="8" class="mu" data-o="noOrders"></td></tr>'}
    </table></div></div>
  </div>

  <div class="panel" id="p-income">
    <div class="card">
      <h2 data-i="monthHead"></h2>
      ${monthEnd ? '<div class="chips" style="margin:0 0 10px"><span class="chip" data-o="endBanner"></span></div>' : ''}
      <label for="mm" data-i="month"></label>
      <select id="mm" onchange="location.href='/dashboard/${slug}?m=' + this.value + '#income'">${keys.map((k) => `<option value="${k}" ${k === key ? 'selected' : ''}>${monthLabel(k)}</option>`).join('')}</select>
      <div class="two" style="margin-top:14px">
        ${stat('sAmount', 'Rs ' + sm.total.toFixed(2), '2.2rem')}
        ${stat('sOrders', sm.orders)}
        ${stat('sPages', sm.bwPages + sm.colorPages)}
        ${stat('sCopies', sm.copies)}
        ${stat('sBw', sm.bwPages + ' (Rs ' + sm.bwAmount.toFixed(2) + ')')}
        ${stat('sColor', sm.colorPages + ' (Rs ' + sm.colorAmount.toFixed(2) + ')')}
        ${stat('sSingle', sm.singlePages)}
        ${stat('sDouble', sm.doublePages)}
      </div>
      <p class="mu" style="margin-top:4px" data-i="keptNote"></p>
    </div>
    <div class="card"><h2 data-i="sixMonths"></h2><div class="bars">${bars}</div></div>
  </div>

  <div class="panel" id="p-rates">
    <form class="card" method="POST" action="/dashboard/${slug}/rates">
      <h2 data-i="myPrinter"></h2>
      ${printerFields(s)}
      <div class="row"><button class="btn pink" data-i="saveBtn"></button></div>
    </form>
  </div>

  <div class="panel" id="p-profile">
    <form class="card" method="POST" action="/dashboard/${slug}/profile" autocomplete="off">
      <input type="text" name="fakeusernameremembered" autocomplete="off" tabindex="-1" aria-hidden="true" style="position:absolute;opacity:0;height:0;width:0;border:0;padding:0">
      <input type="password" name="fakepasswordremembered" autocomplete="off" tabindex="-1" aria-hidden="true" style="position:absolute;opacity:0;height:0;width:0;border:0;padding:0">
      <h2 data-i="profileHead"></h2>
      <div class="mu">📅 Registered on: ${s.registeredAt ? new Date(s.registeredAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : 'Not recorded'}</div>
      <label data-i="shopName"></label><input name="name" value="${esc(s.name)}" required>
      <label data-i="email"></label><input name="email" type="email" value="${esc(s.email)}" required>
      <label data-i="waNum"></label><input name="whatsapp" value="${esc(s.whatsapp)}" required>
      <label data-i="printerIp"></label><input ${IP_ATTR} value="${esc(s.printerIp || '')}">
      ${query.e === 'ip' ? '<p class="err">Enter the printer\'s local IP address, like 192.168.1.50.</p>' : ''}
      ${langField(s)}
      <label>Your Razorpay Key ID</label><input name="rzpKey" value="${esc(s.rzpKey || '')}" placeholder="rzp_test_..." autocomplete="off">
      ${query.e === 'rzp' ? '<p class="err">That is not a Razorpay Key ID. It should look like rzp_test_... or rzp_live_..., copied from your Razorpay dashboard\'s API Keys page &mdash; not a script or embed code.</p>' : ''}
      ${query.e === 'env' ? '<p class="err">Server setup is incomplete: add KEY_ENCRYPT_SECRET to the .env file and restart the server.</p>' : ''}
      ${query.e === 'nosecret' ? '<p class="err">Enter the Key Secret that belongs to this Key ID.</p>' : ''}
      <label>Your Razorpay Key Secret ${canPay(s) ? '(saved. Leave empty to keep it)' : ''}</label><input name="rzpSecret" type="password" autocomplete="off" readonly onfocus="this.removeAttribute('readonly')">
      <label data-i="newPw"></label><input name="newPw" type="password" minlength="6" autocomplete="off" readonly onfocus="this.removeAttribute('readonly')">
      ${query.e === 'short' ? '<p class="err" data-i="pwShort"></p>' : ''}
      <div class="row"><button class="btn pink" data-i="profileSaveBtn"></button></div>
    </form>
    <div class="card" style="text-align:center">
      <h2 data-i="custLink"></h2>
      <img src="${qr}" width="180" alt="QR code">
      <p><a href="${link}">${link}</a></p>
    </div>
  </div>

  <script src="/js/dashboard/tabs.js"></script>`, s.lang);
};
