// The three "forgot password" screens: email ID, OTP, new password
const { layout } = require('./layout');
const { esc } = require('../utils/html');

const card = (lang, inner) => layout('Reset password', `
  <div class="card" style="max-width:440px;margin:30px auto">
    <h2 data-i="forgotTitle"></h2>
    ${inner}
    <p><a href="/login" data-i="backLogin"></a></p>
  </div>`, lang);
const error = (key) => (key ? `<p class="err" data-i="${key}"></p>` : '');
const button = (key) => `<div class="row"><button class="btn pink" data-i="${key}"></button></div>`;
const hidden = (id, lang) => `<input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="lang" value="${esc(lang)}">`;

const emailStep = (slug, lang) => card(lang, `
    <form method="POST" action="/forgot${slug ? '/' + encodeURIComponent(slug) : ''}">
      <label data-i="email"></label><input name="email" type="email" autocomplete="email" required autofocus>
      ${button('sendOtp')}
    </form>`);

const otpStep = (id, lang, err) => card(lang, `
    <p data-i="otpSent"></p>
    <form method="POST" action="/reset/code">
      ${hidden(id, lang)}
      <label data-i="otpLabel"></label><input name="otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus>
      ${error(err)}
      ${button('verifyOtp')}
    </form>`);

const passwordStep = (id, lang, err) => card(lang, `
    <form method="POST" action="/reset/password">
      ${hidden(id, lang)}
      <label data-i="resetNew"></label><input name="password" type="password" minlength="6" autocomplete="new-password" required autofocus>
      <label data-i="confirmPw"></label><input name="confirm" type="password" minlength="6" autocomplete="new-password" required>
      ${error(err)}
      ${button('savePw')}
    </form>`);

module.exports = { emailStep, otpStep, passwordStep };
