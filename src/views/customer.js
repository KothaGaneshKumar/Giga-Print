const { layout } = require('./layout');
const { esc } = require('../utils/html');

module.exports = (slug, s) => {
  const modeOpts = '<option value="bw" data-o="bw"></option>' + (s.color ? '<option value="color" data-o="color"></option>' : '');
  const sidesOpts = '<option value="single" data-o="single"></option>' + (s.duplex ? '<option value="double" data-o="double"></option>' : '');

  return layout(s.name, `
  <h1 style="font-size:2.4rem">${esc(s.name)}</h1>
  <div class="chips" id="chips"></div>
  <div class="card" style="margin-top:20px">
    <h2 data-i="send"></h2>
    <label for="cname" data-i="name_"></label><input id="cname" data-p="name_">
    <label for="file" data-i="doc"></label><input id="file" type="file" accept=".pdf,.jpg,.jpeg,.png">
    <div class="two">
      <div><label for="mode" data-i="type"></label><select id="mode">${modeOpts}</select></div>
      <div><label for="sides" data-i="sides"></label><select id="sides">${sidesOpts}</select></div>
    </div>
    <label for="copies" data-i="copies"></label><input id="copies" type="number" min="1" value="1">
    <label for="range">Pages to print</label><input id="range" placeholder="All, or 1-3,5">
    <label for="paper">Paper size</label><select id="paper"><option value="A4">A4</option><option value="A3">A3</option><option value="legal">Legal</option></select>
    <div id="preview" style="margin-top:12px"></div>
    <div class="two">
      <div><label for="nup">Pages per sheet</label><select id="nup"><option value="1">1</option><option value="2">2 in 1</option><option value="4">4 in 1</option><option value="6">6 in 1</option></select></div>
      <div><label for="orient">Orientation</label><select id="orient"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></div>
    </div>
    <label for="method">Payment</label><select id="method"><option value="online">Online (Razorpay)</option><option value="cash">Cash at counter</option></select>
    <p class="mu" style="margin:18px 0 0" data-i="total"></p>
    <div class="total" id="total">Rs 0.00</div>
    <div class="mu" id="detail"></div>
    <div class="row"><button class="btn pink" id="pay" disabled>Place order</button></div>
    <p id="msg" style="font-weight:600;margin-top:14px"></p>
    <div id="notice" aria-live="polite"></div>
  </div>
    <script>
    var SLUG = ${JSON.stringify(slug)};
    var RATES = ${JSON.stringify({
      bw_single: s.rateBwSingle, bw_double: s.rateBwDouble, color_single: s.rateColorSingle, color_double: s.rateColorDouble,
    })};
    var CAN = ${JSON.stringify({ color: !!s.color, duplex: !!s.duplex })};
  </script>
  <script src="/js/customer.js"></script>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"></script>
  <script src="/js/page-range.js"></script>
  <script src="/js/checkout.js"></script>`, s.lang);
};
