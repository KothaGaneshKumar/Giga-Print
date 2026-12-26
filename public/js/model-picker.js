// Printer model picker: click the model box, type to search, tap a result
document.querySelectorAll('select[name="model"]').forEach(function (sel) {
  function make(tag, cls) { var e = document.createElement(tag); e.className = cls; return e; }
  function flat(t) { return t.toLowerCase().split(' ').join('').split('-').join(''); }
  var btn = make('button', 'btn ghost mbtn'), box = make('div', 'mbox'), q = make('input', ''), list = make('div', 'mlist');
  btn.type = 'button'; q.type = 'search'; q.placeholder = 'Search model, e.g. L3250'; q.autocomplete = 'off';
  box.hidden = true; box.appendChild(q); box.appendChild(list);
  sel.style.display = 'none'; sel.after(btn, box);
  function label() { btn.textContent = sel.options[sel.selectedIndex].text + ' ▾'; }
  function close() { box.hidden = true; btn.focus(); }
  function fill() {
    list.textContent = '';
    var words = q.value.toLowerCase().split(' ').filter(Boolean);
    Array.from(sel.options).forEach(function (o) {
      var name = flat(o.text);
      if (o.value !== 'other' && !words.every(function (w) { return name.indexOf(flat(w)) >= 0; })) return;
      var item = make('button', o.value === sel.value ? 'mitem act' : 'mitem');
      item.type = 'button'; item.textContent = o.text;
      item.onclick = function () { sel.value = o.value; sel.dispatchEvent(new Event('change')); label(); close(); };
      list.appendChild(item);
    });
  }
  btn.onclick = function () { box.hidden = !box.hidden; if (!box.hidden) { q.value = ''; fill(); q.focus(); } };
  q.oninput = fill;
  q.onkeydown = function (e) {
    if (e.key === 'Enter') { e.preventDefault(); if (list.firstChild) list.firstChild.click(); }
    if (e.key === 'Escape') close();
  };
  label();
});

