const { layout } = require('./layout');
const { esc } = require('../utils/html');

module.exports = (slug, s, e) => {
  const first = !s.pwHash; // shops made before logins existed set their password on first visit
  const err = e ? `<p class="err" data-i="${e === 'short' ? 'pwShort' : 'wrongPw'}"></p>` : '';
  return layout('Login', `
  <div class="card" style="max-width:440px;margin:30px auto">
    <h2 data-i="${first ? 'createPwTitle' : 'loginTitle'}"></h2>
    <p><strong>${esc(s.name)}</strong></p>
    <form method="POST" action="/login/${slug}">
      <label data-i="${first ? 'createPw' : 'password'}"></label>
      <input type="password" name="password" minlength="${first ? 6 : 1}" required autofocus>
      ${err}
      <div class="row"><button class="btn pink" data-i="${first ? 'createPwBtn' : 'loginBtn'}"></button></div>
    </form>
    <p><a href="/forgot/${slug}" data-i="forgot"></a></p>
  </div>`, s.lang);
};
