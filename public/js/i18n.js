// L: text in one language. Keys joined with + are joined with a comma.
function L(c, k) { return k.split('+').map(function (p) { return (LANGS[c] && LANGS[c][p]) || LANGS.en[p] || p; }).join(', '); }
function tr(k) { var e = L('en', k); if (SEC === 'en') return e; var s = L(SEC, k); return s === e ? e : e + '<small class="sec">' + s + '</small>'; }
function plain(k) { var e = L('en', k); if (SEC === 'en') return e; var s = L(SEC, k); return s === e ? e : e + ' / ' + s; }
function applyI18n() {
  document.querySelectorAll('[data-i]').forEach(function (e) { e.innerHTML = tr(e.getAttribute('data-i')); });
  document.querySelectorAll('[data-o]').forEach(function (e) { e.textContent = plain(e.getAttribute('data-o')); });
  document.querySelectorAll('[data-p]').forEach(function (e) { e.placeholder = plain(e.getAttribute('data-p')); });
}

