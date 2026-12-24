const { FEE } = require('../config');
const { layout } = require('./layout');
const { IP_ATTR, printerFields, langField } = require('./partials');

module.exports = () => layout('GigaPrint', `
  <div class="hero">
    <div>
      <h1>Scan. Upload. Pay. Print.</h1>
      <div class="bar"></div>
      <p class="mu">Put one QR code on your shop door. Customers send their files, see the exact price from your rates, and pay online. It prints by itself, and you get a WhatsApp notification.</p>
      <div class="chips"><span class="chip">Your own rates</span><span class="chip">Fits your printer</span><span class="chip">Prints after payment</span></div>
    </div>
    <form class="card" method="POST" action="/register">
      <h2 data-i="regTitle"></h2>
      <label data-i="shopName"></label><input name="name" required>
      <label data-i="email"></label><input name="email" type="email" required>
      <label data-i="waNum"></label><input name="whatsapp" placeholder="919848000000" required>
      <label data-i="printerIp"></label><input ${IP_ATTR}>
      <label data-i="createPw"></label><input name="password" type="password" minlength="6" required>
      ${printerFields(null)}
      ${langField(null)}
      <p class="mu">A one-time registration fee of Rs ${FEE} is paid on the next step.</p>
      <div class="row"><button class="btn pink" data-i="createBtn"></button></div>
      <p>Already registered? <a href="/login">Log in</a></p>
    </form>
  </div>`, 'en');
