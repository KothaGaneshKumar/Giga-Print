const MODELS = require('../config/printerModels');
const LANGS = require('../i18n');
const { esc } = require('../utils/html');

const IP_ATTR = 'name="printerIp" placeholder="192.168.1.50" maxlength="15" inputmode="decimal" pattern="([0-9]{1,3}\\.){3}[0-9]{1,3}" required';

// Printer model, ticks and rate boxes. Used in registration and in the dashboard.
const printerFields = (s) => {
  const cur = s || { model: 'epson_l3250', color: true, duplex: false, rateBwSingle: 2, rateBwDouble: 1.5, rateColorSingle: 10, rateColorDouble: 8 };
  const opts = Object.keys(MODELS).map((k) => `<option value="${k}" ${cur.model === k ? 'selected' : ''}>${esc(MODELS[k].name)}</option>`).join('');
  return `
  <label data-i="printerModel" for="pm"></label><select name="model" id="pm">${opts}</select>
  <label class="chk"><input type="checkbox" name="hasColor" id="pc" ${cur.color ? 'checked' : ''}><span data-i="hasColor"></span></label>
  <label class="chk"><input type="checkbox" name="hasDuplex" id="pd" ${cur.duplex ? 'checked' : ''}><span data-i="hasDuplex"></span></label>
  <h2 style="margin-top:18px" data-i="ratesHead"></h2>
  <div class="two">
    <div id="rBwS"><label data-i="bw+single"></label><input name="rateBwSingle" type="number" step="0.5" min="0" value="${cur.rateBwSingle}"></div>
    <div id="rBwD"><label data-i="bw+double"></label><input name="rateBwDouble" type="number" step="0.5" min="0" value="${cur.rateBwDouble}"></div>
    <div id="rCS"><label data-i="color+single"></label><input name="rateColorSingle" type="number" step="0.5" min="0" value="${cur.rateColorSingle}"></div>
    <div id="rCD"><label data-i="color+double"></label><input name="rateColorDouble" type="number" step="0.5" min="0" value="${cur.rateColorDouble}"></div>
  </div>
  <script>var MODELS = ${JSON.stringify(MODELS)};</script>
  <script src="/js/printer-fields.js"></script>`;
};

// The owner picks ONE second language. English is always shown, so "English only" is also allowed.
const langField = (s) => {
  const cur = s && LANGS[s.lang] ? s.lang : 'en';
  const opts = Object.keys(LANGS).map((k) =>
    `<option value="${k}" ${cur === k ? 'selected' : ''}>${esc(LANGS[k].name)}</option>`).join('');
  return `
  <label data-i="langHead" for="lg"></label>
  <select name="lang" id="lg" onchange="SEC=this.value;applyI18n()">${opts}</select>`;
};

module.exports = { IP_ATTR, printerFields, langField };
