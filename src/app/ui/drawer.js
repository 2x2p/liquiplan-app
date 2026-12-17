/* ===== ui/drawer.js: inputs drawer ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, C = LP.core, $ = A.$, el = A.el, t = A.t, S = A.solver;

  var uid = 0;
  function field(o) { // {label(html), type (default: a number), value, set(v), min, max, eur (an amount), options:[[v,label]], id, inputmode}
    var id = o.id || ('f' + (++uid)), inp;
    if (o.type === 'select') {
      inp = el('select', { id: id, 'data-names': o.names }); // names: 'bank' or 'product' when the options are those (see A.refreshNames)
      o.options.forEach(function (op) { inp.appendChild(el('option', { value: op[0], text: op[1] })); });
      inp.value = String(o.value);
    } else if (!o.type || o.type === 'number') inp = A.numField({ id: id, value: o.value, min: o.min, max: o.max, eur: o.eur, blank: o.value == null, empty: Object.prototype.hasOwnProperty.call(o, 'empty') ? o.empty : 0, noNeg: o.noNeg, bad: o.bad }, o.set);
    else inp = el('input', { id: id, type: o.type, value: o.value == null ? '' : o.value });
    if (o.inputmode) inp.setAttribute('inputmode', o.inputmode); // a field without a minimum that still takes no minus sign (it refuses negatives itself)
    if (o.bad) inp.setAttribute('data-bad', o.bad); // the words for refused text, also below the field once it is flagged
    if (o.type && o.type !== 'number') inp.addEventListener('change', function () { o.set(inp.value); });
    return el('label', { class: 'f', for: id }, el('span', { html: o.label }), inp);
  }
  function check(label, value, set, id) {
    id = id || ('c' + (++uid));
    var inp = el('input', { type: 'checkbox', id: id, checked: value, onchange: function () { set(inp.checked); } });
    return el('label', { class: 'chk', for: id }, inp, el('span', { html: label }));
  }
  function group(key, title, open, body) { return el('details', { class: 'grp', id: 'grp-' + key, open: open }, el('summary', { html: title }), el('div', { class: 'grp-body' }, body)); }
  function touch(fn, rerender) { // apply an input change
    fn(A.state);
    C.syncBanks(A.state);
    if (LP.presetIds.indexOf(A.state.presetId) >= 0) { A.state.presetId = 'custom'; A.fillSelects(); }
    A.save(); if (rerender) A.renderSide();
    A.markStale(); // no automatic recalculation: results wait for "Optimieren"
  }
  A.touch = touch;

  /* Refused entries. Both calculations refuse some values outright (see prepare and syncBanks in core.js), so the forms
     never store them: the field keeps its previous value, is flagged, and says why right below itself. The toast is
     the one every refused number shows. A.accept takes the flag and the message away again. */
  function note(inp, msg) {
    var id = inp.id + '-err', n = document.getElementById(id);
    if (!msg) { if (n) n.remove(); if (inp.getAttribute('aria-describedby') === id) inp.removeAttribute('aria-describedby'); return; }
    if (!n) { n = el('span', { class: 'f-err', id: id }); inp.insertAdjacentElement('afterend', n); }
    n.textContent = msg; inp.setAttribute('aria-describedby', id);
  }
  A.refuse = function (inp, msg, prev) { if (prev !== undefined) inp.value = prev; inp.setAttribute('aria-invalid', 'true'); note(inp, msg); A.toast(msg, true); };
  /* A field already flagged gets text that is no number at all ("abc" after a refused "-1"): the number field refuses it
     on its own, before the field's check runs. The message below the field then quotes what was just typed (in the
     words of the field's check where it has its own, data-bad), and the field shows the value that stays. Dates and
     lists are not its business: their kept value is no number either, and the reason below them stays. */
  document.addEventListener('change', function (e) {
    var inp = e.target, n = inp && inp.id && document.getElementById(inp.id + '-err');
    if (!n || inp.tagName !== 'INPUT' || inp.type !== 'text') return; // number fields only: a refused date or list entry keeps its own reason
    if (!n || inp.getAttribute('aria-invalid') !== 'true' || inp.value.trim() === '' || A.parseNum(inp.value) === A.parseNum(inp.value)) return;
    n.textContent = t(inp.getAttribute('data-bad') || 'n_bad', { v: inp.value.slice(0, 24) });
    if (inp.hasAttribute('data-kept')) inp.value = inp.getAttribute('data-kept');
  });
  A.accept = function (inp) { inp.removeAttribute('aria-invalid'); note(inp, null); };
  // processing, transfer and notice days: whole days from 0 to 365, as both calculations require
  A.validDays = function (v) { return typeof v === 'number' && isFinite(v) && Math.round(v) === v && v >= 0 && v <= 365; };
  // a number field of days: `get` reads the stored value, `set` stores a valid one; anything else is refused at the field
  A.daysInput = function (o) { // o: { id, value, get(), set(v), zeroBlank (0 is shown as an empty field, as in the wizard) }
    var kept = function () { var was = +o.get() || 0; return o.zeroBlank && !was ? '' : A.numStr(was); };
    var inp = A.numField({ id: o.id, value: o.value, blank: o.zeroBlank && !+o.value, empty: 0 }, function (v) {
      if (!A.validDays(v)) { A.refuse(inp, t('fre_badDays', { v: A.numStr(v) }), kept()); inp.setAttribute('data-kept', kept()); return; }
      A.accept(inp); o.set(v);
    });
    inp.setAttribute('inputmode', 'numeric'); inp.setAttribute('data-bad', 'fre_badDays'); return inp;
  };
  /* A holding's opening date: before its maturity and no later than the day the balances apply to, which is the plan's
     start date unless the plan file carries a balance date (balanceAsOfDate, no field in the app). The same rule as
     LP.core.checkPlan, so that no edit leaves a plan the next start would set aside. Returns the reason, or ''. */
  A.openingProblem = function (opening, maturity, start) {
    var o = C.parseISO(opening), m = C.parseISO(maturity), s = C.parseISO(start), b = C.parseISO(A.state.balanceAsOfDate);
    if (!opening || !o) return '';
    if (m && C.cmpDate(o, m) >= 0) return t('fre_badOpeningMat', { d: A.dateStr(m) });
    if (b) return C.cmpDate(o, b) > 0 ? t('fre_badOpeningBalance', { d: A.dateStr(b) }) : '';
    if (s && C.cmpDate(o, s) > 0) return t('fre_badOpeningStart', { d: A.dateStr(s) });
    return '';
  };
  A.maturityProblem = function (maturity, opening) { var m = C.parseISO(maturity), o = C.parseISO(opening); return m && o && C.cmpDate(o, m) >= 0 ? t('fre_badMaturityOpening', { d: A.dateStr(o) }) : ''; };
  // a new start date must not lie before the opening date of any holding (parked ones included: they come back unchanged),
  // nor before a balance date the plan file carries, nor more than ten years after it
  A.startProblem = function (start) {
    var s = C.parseISO(start), st = A.state, list = st.existing.concat((st.stash || {}).deposits || []), i, o, b = C.parseISO(st.balanceAsOfDate);
    var day = function (d) { return Date.UTC(d.y, d.m - 1, d.d) / 86400000; };
    if (s && b && (C.cmpDate(b, s) > 0 || day(s) - day(b) > 3660)) return t('fre_badStartBalance', { d: A.dateStr(b) });
    for (i = 0; s && i < list.length; i++) { o = C.parseISO(list[i].startDate); if (o && C.cmpDate(o, s) > 0) return t('fre_badStartOpening', { l: list[i].label || t('newExist'), d: A.dateStr(o) }); }
    return '';
  };
  // the extra fields of a bank and of a holding sit in a closed fold that opens by itself while one of them holds a value
  A.bankHasRoute = function (b) { return !!(b.referenceBankId || +b.incomingDays || +b.outgoingDays || b.dayConvention === 'CALENDAR' || b.groupId); };
  A.holdingHasDetails = function (x) { return !!(x.startDate || x.maturityValue != null || +x.procDays || (x.conv && x.conv !== 'simple')); };
  /* Without an assigned current-account bank, both calculations take the one bank named "Hausbank", "Home Bank" or
     "Bank0" (prepare in core.js, the FIFORev adapter). The forms say so below the select. */
  A.giroGuess = function (s) {
    if (s.giroBankId) return null;
    var m = s.banks.filter(function (b) { return ['home bank', 'hausbank', 'bank0'].indexOf(String(b.name).trim().toLowerCase()) >= 0; });
    return m.length === 1 ? m[0] : null;
  };
  A.giroGuessNote = function () { var p = el('p', { class: 'small muted', 'data-giro-guess': '' }); fillGuess(p); return p; };
  function fillGuess(p) { var g = A.giroGuess(A.state), text = g ? t('fre_giroGuess', { b: g.name }) : ''; if (p.textContent !== text) p.textContent = text; p.hidden = !g; }
  function setGiroBank(st, v) { if (v) st.giroBankId = v; else delete st.giroBankId; }
  A.setGiroBank = setGiroBank;
  function dup(key, i) { return el('button', { class: 'btn sm ghost', type: 'button', text: t('w_dup'), onclick: function () { touch(function (st) { var c = JSON.parse(JSON.stringify(st[key][i])); c.id = key[0] + Date.now().toString(36); st[key].splice(i + 1, 0, c); }, true); } }); }

  // One shared editor for the setup wizard and analysis drawer. Display sorting never changes solver input order.
  A.bankOptions = function () {
    return A.state.banks.slice().sort(function (a, b) { return a.name.localeCompare(b.name, A.lang); }).map(function (b) { return [b.id, b.name || t('bim_unassigned')]; });
  };
  // the names in the selects outside a redraw (holdings, overnight account, pins) follow an edit made in the bank editor
  A.refreshNames = function () {
    var s = A.state, banks = Object.create(null);
    s.banks.forEach(function (b) { banks[b.id] = b; });
    document.querySelectorAll('select[data-names="bank"] option').forEach(function (o) { var b = banks[o.value]; if (b) set(o, b.name || t('bim_unassigned')); });
    document.querySelectorAll('select[data-names="product"] option').forEach(function (o) { var p = s.products.filter(function (q) { return q.id === o.value; })[0]; if (p) set(o, A.productName(p)); });
    function set(o, text) { if (o.textContent !== text) o.textContent = text; }
    document.querySelectorAll('[data-giro-guess]').forEach(fillGuess); // a renamed bank may now be, or no longer be, the guessed one
  };
  // a product in a list: its deposit name ("bank · product name", see LP.views.depName), its term and its rate
  A.productName = function (p) { return LP.views.depName(p.bank, p.label) + ' · ' + p.term + ' ' + t('months_short') + ' · ' + A.pct(+p.rate); };
  // without a named bank a holding cannot be assigned to one: say where banks are added (holdings in the panel and the wizard)
  A.noBankHint = function () { return A.state.banks.some(function (b) { return b.name; }) ? null : el('p', { class: 'small muted', text: t('bim_noBankYet', { ch: t('bim_banksProducts') }) }); };
  // the bank titles show the global limit a bank falls back to: a change of the global limit updates them in place
  var shown = {};
  A.refreshBankTitles = function () { Object.keys(shown).forEach(function (h) { if (shown[h].root.isConnected) shown[h].refresh(); }); };
  A.bankEditor = function (host, apply) {
    var s = A.state, root = el('div', { class: 'bim-editor', id: host + '-bank-editor' });
    var folds = A.bankFolds || (A.bankFolds = {}), opened = folds[host] || (folds[host] = Object.create(null)), titles = [];
    // Capture current state synchronously: toggle events may not have fired before a field change.
    // A fold that opens by itself (data-bim-auto) is remembered only once it differs from that, or was remembered before.
    function remember() { root.querySelectorAll('details[data-bim-key]').forEach(function (d) { var k = d.getAttribute('data-bim-key'), a = d.getAttribute('data-bim-auto'); if (a == null || k in opened || d.open !== (a === '1')) opened[k] = d.open; }); }
    /* Two kinds of edit. A structural one (add, duplicate, remove, an individual limit switched on or off) redraws the
       editor and gives the focus back to the control with the same key, or to the nearest fold that is left.
       A value edit stores the value and updates the fold titles and the names in place. It does not redraw, so the
       focus goes where Tab, a click or a tap takes it, and that click lands on the control it was aimed at. */
    function focusKeys() {
      var a = document.activeElement, keys = [], n;
      if (!a || !root.contains(a)) return keys;
      for (n = a; n && n !== root; n = n.parentNode) {
        if (n.getAttribute && n.getAttribute('data-bim-k')) keys.push(n.getAttribute('data-bim-k'));
        if (n.tagName === 'DETAILS' && n.getAttribute('data-bim-key')) keys.push('S:' + n.getAttribute('data-bim-key'));
      }
      keys.push('add'); return keys;
    }
    function edit(fn, after) {
      var keys = focusKeys(), now, nodes, i, j;
      remember(); apply(function (st) { fn(st); if (after) after(); }, true);
      now = document.getElementById(host + '-bank-editor'); if (!now || !keys.length) return;
      nodes = now.querySelectorAll('[data-bim-k]');
      for (i = 0; i < keys.length; i++) for (j = 0; j < nodes.length; j++)
        if (nodes[j].getAttribute('data-bim-k') === keys[i] && !nodes[j].disabled && nodes[j].getClientRects().length) { nodes[j].focus({ preventScroll: true }); return; }
    }
    // A title changes only where its text does, a moment later, and in its own text node: WebKit drops a click or a tap on
    // an element whose text is replaced while the click is handled (the value is stored on the blur that the click causes).
    function refresh() { setTimeout(function () { titles.forEach(function (x) { var s = x.text(), n = x.span.firstChild; if (x.span.textContent === s) return; if (n && n.nodeType === 3 && !n.nextSibling) n.nodeValue = s; else x.span.textContent = s; }); }, 0); }
    function update(o, k, v) { apply(function () { o[k] = v; }, false); A.refreshNames(); refresh(); }
    shown[host] = { root: root, refresh: refresh }; // the global limit fields refresh the titles too (A.refreshBankTitles)
    function key(node, k) { (node.tagName === 'BUTTON' ? node : node.querySelector('input, select')).setAttribute('data-bim-k', k); return node; } // a stable name for the focus
    function fold(k, text, children, auto) { // auto (true or false): a sub-fold that is open while its fields hold a value, until it is opened or closed by hand
      var span = el('span', { text: text() }), sub = auto != null;
      var d = el('details', { class: 'grp bim-fold' + (sub ? ' bim-more' : ''), 'data-bim-key': k, 'data-bim-auto': sub ? (auto ? '1' : '0') : null, open: k in opened ? !!opened[k] : !!auto }, el('summary', { 'data-bim-k': 'S:' + k }, span), el('div', { class: 'grp-body' }, children));
      titles.push({ span: span, text: text });
      d.addEventListener('toggle', function () { if (d.isConnected) opened[k] = d.open; }); return d;
    }
    function btn(label, fn, disabled) { return el('button', { type: 'button', class: 'btn sm', text: label, onclick: fn, disabled: !!disabled }); }
    function num(label, o, k, opt, fix) { // a number of a bank or product, stored as `fix` makes it and shown as stored
      opt = opt || {};
      var f = field({ label: label, value: o[k] == null ? opt.dflt : o[k], min: opt.min, max: opt.max, eur: opt.eur, noNeg: opt.noNeg, bad: opt.bad, empty: 'empty' in opt ? opt.empty : 0, set: function (v) {
        if (opt.set && opt.set(v) === false) return;
        update(o, k, fix ? fix(v) : v); f.querySelector('input').value = A.numStr(o[k], opt.eur);
      } });
      return f;
    }
    function days(label, o, k) { // processing or transfer days of a bank or product: whole days from 0 to 365, others refused
      var f = el('label', { class: 'f' }), inp = A.daysInput({ id: 'f' + (++uid), value: o[k] == null ? 0 : o[k], get: function () { return o[k]; }, set: function (v) { update(o, k, v); } });
      f.setAttribute('for', inp.id); f.appendChild(el('span', { html: label })); f.appendChild(inp); return f;
    }
    function nextId(prefix, records) { var id; do { id = prefix + Date.now().toString(36) + '-' + (++uid); } while (records.some(function (q) { return q.id === id; })); return id; }
    function allProducts(st) { return st.products.concat((st.stash || {}).offers || []); }
    function productCount(b) { return allProducts(s).filter(function (p) { return p.bankId === b.id; }).length; }
    function listed(b) { return s.products.filter(function (p) { return p.bankId === b.id; }); } // what a bank's fold lists: parked offers are not among them
    function holdings() { return s.existing.concat((s.stash || {}).deposits || []); }
    function usedBank(b) { return s.banks.some(function(q){return q.referenceBankId===b.id;}) || holdings().some(function(x){return x.bankId===b.id;}) || s.tgBankId===b.id || s.giroBankId===b.id || allProducts(s).some(function(p){return p.bankId===b.id && hasPin(p);}); }
    function bankById(id) { for (var i = 0; i < s.banks.length; i++) if (s.banks[i].id === id) return s.banks[i]; return null; }
    function leadsBack(b, id) { var q = bankById(id), seen = Object.create(null); while (q && !seen[q.id]) { if (q === b) return true; seen[q.id] = true; q = q.referenceBankId ? bankById(q.referenceBankId) : null; } return !!q; } // b's money would come back to b
    function hasPin(p) { return s.pins.some(function (x) { return x.productId === p.id; }) || holdings().some(function(x){return x.productId===p.id;}); }
    function copyName(name, list, key) { var base = name.replace(/ \(copy(?: \d+)?\)$/i,'').replace(/ \(Kopie(?: \d+)?\)$/i,''); var n=1, v; do { v = t('bim_copySuffix') + (n === 1 ? '' : ' ' + n); v = base ? base + ' (' + v + ')' : v.charAt(0).toUpperCase() + v.slice(1); n++; } while(list.some(function(x){return x[key]===v;})); return v; }
    function bankTitle(b) {
      var inherited = C.bankLimit({ bankCap: s.bankCap }, b.name), cap = b.cap != null ? A.eur(b.cap) : inherited === null ? t('bim_uncapped') : t('bim_inherit') + ': ' + A.eur(inherited);
      var n = listed(b).length;
      return (b.name || t('bim_unassigned')) + ' · ' + t(n === 1 ? 'bim_nProduct' : 'bim_nProducts', { n: n }) + ' · ' + cap;
    }
    function productTitle(p) { return (p.label ? p.label + ' · ' : '') + (p.term || '?') + ' ' + t('months_short') + ' · ' + A.pct(+p.rate || 0) + (p.on === false ? ' · ' + t('bim_inactive') : ''); }
    root.appendChild(el('p', { class: 'small muted', text: t('bim_hint') }));
    root.appendChild(el('div', { class: 'bim-actions' }, key(btn(t('bim_add'), function () {
      edit(function (st) { var n = 1, name; do { name = t('f_bank') + ' ' + n++; } while (st.banks.some(function (b) { return b.name === name; })); var b = { id: nextId('bank-', st.banks), name: name }; st.banks.push(b); opened['b:' + b.id] = true; });
    }), 'add'), key(btn(t('bim_expand'), function () { root.querySelectorAll('details[data-bim-key]').forEach(function (d) { d.open = true; }); remember(); }), 'expand'),
      key(btn(t('bim_collapse'), function () { root.querySelectorAll('details[data-bim-key]').forEach(function (d) { d.open = false; }); remember(); }), 'collapse')));
    var convOpts = [['simple', t('conv_simple')], ['annual', t('conv_annual')], ['compound', t('conv_compound')], ['quarterly', t('conv_quarterly')]];
    // the group names already in use, offered while a group name is typed
    var groupList = el('datalist', { id: host + '-groups' });
    s.banks.map(function (b) { return b.groupId; }).filter(function (g, i, a) { return g && a.indexOf(g) === i; }).sort().forEach(function (g) { groupList.appendChild(el('option', { value: g })); });
    root.appendChild(groupList);
    function groupCap(g) { for (var i = 0; i < s.banks.length; i++) if (s.banks[i].groupId === g && s.banks[i].groupCap != null) return s.banks[i].groupCap; return null; }
    /* A bank's way to the current account and its protection group. Only values both calculations accept are stored:
       a reference bank that would lead the money back in a circle, days outside 0 to 365 and a negative group limit
       are refused at the field. A group has one limit, stored on every bank of the group, so the limits never differ. */
    function routeFields(b, bk) {
      var ref = field({ label: t('fre_reference'), type: 'select', value: b.referenceBankId || '', names: 'bank',
        options: [['', t('fre_direct')]].concat(A.bankOptions().filter(function (o) { return !leadsBack(b, o[0]); })), set: function (v) {
          var sel = ref.querySelector('select');
          if (v && leadsBack(b, v)) { A.refuse(sel, t('fre_badRoute', { b: b.name }), b.referenceBankId || ''); return; }
          A.accept(sel); edit(function () { if (v) b.referenceBankId = v; else delete b.referenceBankId; }); // redraws: the other banks' lists follow
        } });
      var gname = field({ label: t('fre_group'), type: 'text', value: b.groupId || '', set: function (v) {
        v = v.trim(); if (v === (b.groupId || '')) { gname.querySelector('input').value = v; return; }
        edit(function () { var cap = v ? groupCap(v) : null; if (v) b.groupId = v; else delete b.groupId; if (cap != null) b.groupCap = cap; else delete b.groupCap; }); // joins the group's limit
      } });
      gname.querySelector('input').setAttribute('list', host + '-groups'); gname.querySelector('input').setAttribute('autocomplete', 'off');
      var gcap = b.groupId ? field({ label: t('fre_groupcap'), value: groupCap(b.groupId), empty: null, eur: true, inputmode: 'decimal', set: function (v) {
        var inp = gcap.querySelector('input');
        if (v != null && !(v >= 0)) { var was = groupCap(b.groupId); A.refuse(inp, t('bim_badLimit', { v: A.numStr(v, true) }), was == null ? '' : A.numStr(was, true)); return; }
        A.accept(inp); edit(function (st) { st.banks.forEach(function (q) { if (q.groupId !== b.groupId) return; if (v == null) delete q.groupCap; else q.groupCap = v; }); });
      } }) : null;
      if (gcap) gcap.querySelector('input').placeholder = t('bim_uncapped');
      return [key(ref, bk + ':reference'), el('p', { class: 'small muted', text: t('fre_referenceHint') }),
        el('div', { class: 'f2' }, key(days(t('fre_incoming'), b, 'incomingDays'), bk + ':incoming'), key(days(t('fre_outgoing'), b, 'outgoingDays'), bk + ':outgoing')),
        key(field({ label: t('fre_dayConvention'), type: 'select', value: b.dayConvention || 'WEEKDAY', options: [['WEEKDAY', t('fre_weekday')], ['CALENDAR', t('fre_calendar')]], set: function (v) { update(b, 'dayConvention', v); } }), bk + ':days'),
        el('p', { class: 'small muted', text: t('fre_daysHint') }),
        key(gname, bk + ':group'), gcap ? key(gcap, bk + ':groupcap') : null,
        el('p', { class: 'small muted', text: t('fre_groupHint') })];
    }
    s.banks.slice().sort(function (a, b) { return a.name.localeCompare(b.name, A.lang); }).forEach(function (b) {
      var bk = 'b:' + b.id, individual = b.cap != null, inherited = C.bankLimit({ bankCap: s.bankCap }, b.name);
      var nameF = field({ label: t('f_bank'), type: 'text', value: b.name, set: function (v) {
        v = v.trim(); if (!v || s.banks.some(function (q) { return q !== b && q.name === v; })) { A.toast(t('bim_duplicate'), true); nameF.lastChild.value = b.name; return; }
        update(b, 'name', v); nameF.lastChild.value = v;
      } });
      var children = [key(nameF, bk + ':name'), key(check(t('bim_individual'), individual, function (v) { edit(function (st) { var now = C.bankLimit({ bankCap: st.bankCap }, b.name); if (v) b.cap = now === null ? 100000 : now; else delete b.cap; }); }), bk + ':individual'),
        individual ? key(num(t('f_cap'), b, 'cap', { min: 0, eur: true, empty: null, noNeg: true, bad: 'bim_badLimit', set: function (v) { if (v == null) { edit(function () { delete b.cap; }); return false; } } }), bk + ':cap') : null, // an empty field returns to the global limit
        fold(bk + ':more', function () { return t('fre_bankMore'); }, routeFields(b, bk), A.bankHasRoute(b)),
        el('div', { class: 'bim-actions' }, key(btn(t('bim_addProduct'), function () { edit(function (st) { var p = {id: nextId('p', st.products.concat((st.stash || {}).offers || [])), bankId: b.id, bank: b.name, label: '', term: 12, rate: 0, min: 0, max: 0, conv: 'simple', on: true, procDays: 0}; st.products.push(p); st.sec.offers = true; opened[bk] = opened['p:' + p.id] = true; }); }), bk + ':addProduct'),
          key(btn(t('bim_duplicateBank'), function(){ edit(function(st){var c=JSON.parse(JSON.stringify(b)); c.id=nextId('bank-',st.banks); c.name=copyName(b.name,st.banks,'name'); st.banks.push(c); [st.products,(st.stash||{}).offers||[]].forEach(function(list){list.filter(function(p){return p.bankId===b.id;}).forEach(function(p){var q=JSON.parse(JSON.stringify(p));q.id=nextId('p',allProducts(st));q.bankId=c.id;q.bank=c.name;list.push(q);});}); opened['b:'+c.id]=true;}); }), bk + ':duplicate'),
          key(btn(t('bim_removeBank'), function () { if (usedBank(b)) { A.toast(t('bim_bankInUse'), true); return; } if (window.confirm(t('bim_confirmRemoveBank',{name:b.name,n:productCount(b)}))) edit(function (st) { st.products=st.products.filter(function(p){return p.bankId!==b.id;}); if(st.stash.offers) st.stash.offers=st.stash.offers.filter(function(p){return p.bankId!==b.id;}); st.sec.offers=st.products.length>0; st.banks.splice(st.banks.indexOf(b), 1); }); }, usedBank(b)), bk + ':remove')),
        usedBank(b) ? el('p',{class:'small muted',text:t('bim_bankInUse')}) : null];
      listed(b).sort(function (a, b) { return (+a.term || 0) - (+b.term || 0); }).forEach(function (p) {
        var pk = 'p:' + p.id, pinned = hasPin(p);
        // move to another bank: the fold opens under the new bank; a pin or a holding keeps the product where it is
        var move = field({ label: t('f_bank'), type: 'select', value: p.bankId, options: A.bankOptions(), names: 'bank', set: function (v) {
          if (v === p.bankId || hasPin(p)) return;
          edit(function (st) { var to = st.banks.filter(function (q) { return q.id === v; })[0]; if (!to) return; p.bankId = to.id; p.bank = to.name; opened['b:' + to.id] = opened[pk] = true; });
        } });
        move.lastChild.disabled = pinned;
        children.push(fold(pk, function () { return productTitle(p); }, [
          key(field({ label: t('bim_productName'), type: 'text', value: p.label || '', set: function (v) { update(p, 'label', v.trim()); } }), pk + ':label'),
          key(move, pk + ':bank'), pinned ? el('p', { class: 'small muted', text: t('bim_productStays') }) : null,
          key(check(t('f_on'), p.on !== false, function (v) { update(p, 'on', v); }), pk + ':on'),
          el('div', { class: 'f2' }, key(num(t('f_term'), p, 'term', { min: 1, max: 240 }, function (v) { return Math.max(1, Math.round(v)); }), pk + ':term'), key(num(t('f_rate'), p, 'rate', { min: 0 }), pk + ':rate')),
          el('div', { class: 'f2' }, key(num(t('f_min'), p, 'min', { min: 0, eur: true }), pk + ':min'), key(num(t('f_max'), p, 'max', { min: 0, eur: true }), pk + ':max')),
          key(field({ label: t('f_conv'), type: 'select', value: p.conv || 'simple', options: convOpts, set: function (v) { update(p, 'conv', v); } }), pk + ':conv'),
          key(days(t('q10d'), p, 'procDays'), pk + ':procDays'),
          el('p', { class: 'small muted', text: t('w_procTip') }),
          el('div', { class: 'bim-actions' }, key(btn(t('bim_duplicateProduct'), function () { edit(function (st) { var c = JSON.parse(JSON.stringify(p)); c.id = nextId('p', allProducts(st)); c.label = copyName(c.label || '', allProducts(st).filter(function (q) { return q.bankId === b.id; }), 'label'); st.products.push(c); opened['p:' + c.id] = true; }); }), pk + ':duplicate'),
            key(btn(t('bim_removeProduct'), function () { if (!hasPin(p)) edit(function (st) { st.products.splice(st.products.indexOf(p), 1); st.sec.offers=st.products.length>0; }); }, pinned), pk + ':remove')),
          pinned ? el('p', { class: 'small muted', text: t('bim_productReferenced') }) : null
        ]));
      });
      root.appendChild(fold(bk, function () { return bankTitle(b); }, children));
    });
    return root;
  };

  A.renderSide = function () {
    var s = A.state, body = $('sideBody'), openMap = {};
    Array.prototype.forEach.call(body.querySelectorAll('details.grp'), function (d) { openMap[d.id] = d.open; });
    var isOpen = function (k, def) { return ('grp-' + k) in openMap ? openMap['grp-' + k] : def; };
    var scroll = $('side').scrollTop;
    body.innerHTML = '';
    var hz = el('span', { id: 'hzLabel', text: t('f_horizon', { n: s.horizon }) });
    var slider = el('input', { type: 'range', id: 'in-horizon', min: 12, max: 360, step: 1, value: s.horizon, 'aria-labelledby': 'hzLabel',
      oninput: function () { hz.textContent = t('f_horizon', { n: slider.value }); }, onchange: function () { touch(function (st) { st.horizon = +slider.value; }); } });
    body.appendChild(group('base', t('grp_base'), isOpen('base', true), [
      field({ id: 'in-start', label: t('f_start'), type: 'date', value: s.startDate, set: function (v) {
        var inp = $('in-start'), why = C.parseISO(v) ? A.startProblem(v) : '';
        if (why) { A.refuse(inp, why, A.state.startDate); return; }
        A.accept(inp); if (C.parseISO(v)) touch(function (st) { st.startDate = v; });
      } }),
      el('div', { class: 'f' }, hz, slider),
      el('div', { class: 'f2' }, field({ id: 'in-giro', label: A.term('giro', t('f_giro')), value: s.giro, min: 0, eur: true, set: function (v) { touch(function (st) { st.giro = v; }); } }),
        field({ id: 'in-girobank', label: t('f_giroBank'), type: 'select', value: s.giroBankId || '', options: [['', t('bim_noBank')]].concat(A.bankOptions()), names: 'bank', set: function (v) { touch(function (st) { setGiroBank(st, v); }); A.refreshNames(); } })),
      A.giroGuessNote(),
      el('div', { class: 'f2' }, field({ id: 'in-tg', label: A.term('tg', t('f_tg')), value: s.tg, min: 0, eur: true, set: function (v) { touch(function (st) { st.tg = v; }); } }),
        field({ id: 'in-tgbank', label: t('f_tgBank'), type: 'select', value: s.tgBankId || '', options: [['', t('bim_noBank')]].concat(A.bankOptions()), names: 'bank', set: function (v) { touch(function (st) { st.tgBankId = v || undefined; st.tgBank = ''; }); } })),
      el('div', { class: 'f2' }, field({ id: 'in-tgrate', label: t('f_tgRate'), value: s.tgRate, min: 0, step: 0.05, set: function (v) { touch(function (st) { st.tgRate = v; }); } }), el('span'))
    ]));
    /* The overnight account's access and interest credit. Without an interval the two calculations differ (MILP credits
       monthly as in 1.6, FIFORev yearly), so the select offers "not set" and the hint below it says what each assumes. */
    var creditHint = el('p', { class: 'small muted', id: 'fre-credithint' }), freq = field({ id: 'fre-creditfreq', label: t('fre_creditfreq'), type: 'select', value: s.payoutFrequency || '',
      options: [['', t('fre_notSet')], ['MONTHLY', t('fre_monthly')], ['QUARTERLY', t('fre_quarterly')], ['ANNUAL', t('fre_annual')]],
      set: function (v) { touch(function (st) { if (v) st.payoutFrequency = v; else delete st.payoutFrequency; }); creditState(); } });
    function creditState() { // with a credit date and no interval, both calculations credit yearly: the empty option and the hint say so
      var st = A.state, dated = !!st.nextCreditDate;
      freq.querySelector('option[value=""]').textContent = t(dated ? 'fre_notSetYearly' : 'fre_notSet');
      creditHint.textContent = t(st.payoutFrequency ? 'fre_creditHintSet' : dated ? 'fre_creditHintDate' : 'fre_creditHintNone');
    }
    creditState();
    body.appendChild(group('fre-savings', t('fre_savingsTitle'), isOpen('fre-savings', false), [
      check(t('fre_weekly'), !!s.weekly.on, function (v) { touch(function (st) { st.weekly.on = v; }, true); }, 'fre-weekly'),
      field({ id: 'fre-access', label: t('fre_access'), type: 'date', value: s.weekly.nextDate || '', set: function (v) { touch(function (st) { st.weekly.nextDate = v; }); } }),
      el('div', { class: 'f2' }, field({ id: 'fre-credit', label: t('fre_credit'), type: 'date', value: s.nextCreditDate || '', set: function (v) { touch(function (st) { if (v) st.nextCreditDate = v; else delete st.nextCreditDate; }); creditState(); } }), freq),
      creditHint,
      el('label', { class: 'f', for: 'fre-notice' }, el('span', { text: t('fre_notice') }), A.daysInput({ id: 'fre-notice', value: s.withdrawalDays || 0, get: function () { return A.state.withdrawalDays; }, set: function (v) { touch(function (st) { st.withdrawalDays = v; }); } })),
      el('p', { class: 'small muted', text: t('fre_savingsNote') })]));
    body.appendChild(group('need', t('grp_need'), isOpen('need', true), [
      el('div', { class: 'f2' }, field({ id: 'in-need', label: t('f_need'), value: s.need, min: 0, eur: true, set: function (v) { touch(function (st) { st.need = v; }); } }),
        field({ id: 'in-needidx', label: A.term('idx', t('f_needIdx')), value: s.needIdx, step: 0.1, set: function (v) { touch(function (st) { st.needIdx = v; }); } })),
      el('div', { class: 'f2' }, field({ id: 'in-buffer', label: A.term('sockel', t('f_buffer')), value: s.buffer, min: 0, eur: true, set: function (v) { touch(function (st) { st.buffer = v; }); } }),
        field({ id: 'in-denom', label: A.term('denom', t('f_denom')), type: 'select', value: s.denom, options: [[50, '50'], [100, '100'], [500, '500'], [1000, '1.000']], set: function (v) { touch(function (st) { st.denom = +v; }); } })),
      field({ id: 'in-needstart', label: t('f_needStart'), type: 'date', value: s.needStart || '', set: function (v) { touch(function (st) { st.needStart = v; }); } }),
      field({ id: 'in-lead', label: A.term('lead', t('f_lead')), type: 'select', value: s.lead, options: [[0, t('f_lead0')], [1, t('f_lead1')], [3, t('f_lead3')]], set: function (v) { touch(function (st) { st.lead = +v; }); } })
    ]));
    body.appendChild(group('banks', t('bim_banksProducts'), isOpen('banks', false), [A.bankEditor('drawer', touch)]));
    // existing holdings
    var exRows = s.existing.map(function (x, i) {
      var xid = 'x' + i + '-';
      return el('div', { class: 'rowcard' },
        el('div', { class: 'rowcard-head' }, el('span', { text: x.label || t('newExist') }), el('span', null, dup('existing', i), el('button', { class: 'btn sm ghost', type: 'button', text: t('remove'), onclick: function () { touch(function (st) { st.existing.splice(i, 1); }, true); } }))),
        el('div', { class: 'f2' }, field({ id: xid + 'label', label: t('f_label'), type: 'text', value: x.label || '', set: function (v) { touch(function () { x.label = v; }, true); } }),
          field({ id: xid + 'type', label: t('f_type'), type: 'select', value: x.type || 'festgeld', options: [['festgeld', t('ty_festgeld')], ['spar', t('ty_spar')]], set: function (v) { touch(function () { x.type = v; }); } })),
        el('div', { class: 'f2' }, field({ id: xid + 'amount', label: t('f_amount'), value: x.amount, min: 0, eur: true, set: function (v) { touch(function () { x.amount = v; }); } }),
          field({ id: xid + 'rate', label: t('f_rate'), value: x.rate, min: 0, step: 0.05, set: function (v) { touch(function () { x.rate = v; }); } })),
        el('div', { class: 'f2' }, field({ id: xid + 'mat', label: t('f_maturity'), type: 'date', value: x.maturity, set: function (v) {
          var inp = $(xid + 'mat'), why = C.parseISO(v) ? A.maturityProblem(v, x.startDate) : '';
          if (why) { A.refuse(inp, why, x.maturity || ''); return; }
          A.accept(inp); if (C.parseISO(v)) touch(function () { x.maturity = v; });
        } }),
          field({ id: xid + 'bank', label: t('f_bank'), type: 'select', value: x.bankId || '', options: A.bankOptions(), names: 'bank', set: function (v) { touch(function () { x.bankId = v; }, true); } })),
        (function (d) { d.classList.add('grp-sub'); return d; })(group('xm-' + x.id, t('fre_holdMore'), isOpen('xm-' + x.id, A.holdingHasDetails(x)), holdingFields(x, xid))));
    });
    /* A holding's contract: opening date, interest convention, final payout and processing days. Only values both
       calculations accept are stored (see A.openingProblem, A.validDays); the rest is refused at the field. */
    function holdingFields(x, xid) {
      // each hint directly below its field: in two columns side by side, in one column (narrow panels) one after the other
      var hinted = function (f, hint) { return el('div', { class: 'f-hinted' }, f, hint ? el('p', { class: 'small muted', text: hint }) : null); };
      return [el('div', { class: 'f2 f2-hints' }, hinted(field({ id: xid + 'opening', label: t('fre_opening'), type: 'date', value: x.startDate || '', set: function (v) {
          var inp = $(xid + 'opening'), why = A.openingProblem(v, x.maturity, A.state.startDate);
          if (why) { A.refuse(inp, why, x.startDate || ''); return; }
          A.accept(inp); touch(function () { if (v) x.startDate = v; else delete x.startDate; });
        } }), t('fre_openingHint')),
        hinted(field({ id: xid + 'conv', label: t('f_conv'), type: 'select', value: x.conv || 'simple', options: ['simple', 'annual', 'compound', 'quarterly'].map(function (v) { return [v, t('conv_' + v)]; }), set: function (v) { touch(function () { x.conv = v; }); } }))),
        el('div', { class: 'f2 f2-hints' }, hinted(field({ id: xid + 'payout', label: t('fre_payout'), value: x.maturityValue, empty: null, eur: true, inputmode: 'decimal', bad: 'fre_badPayout', set: function (v) {
          var inp = $(xid + 'payout'), kept = x.maturityValue == null ? '' : A.numStr(x.maturityValue, true);
          if (v != null && !(v >= 0)) { A.refuse(inp, t('fre_badPayout', { v: A.numStr(v, true) }), kept); inp.setAttribute('data-kept', kept); return; }
          A.accept(inp); touch(function () { if (v == null) delete x.maturityValue; else x.maturityValue = v; });
        } }), t('fre_payoutHint')),
        hinted(el('label', { class: 'f', for: xid + 'proc' }, el('span', { text: t('q08c') }), A.daysInput({ id: xid + 'proc', value: x.procDays || 0, get: function () { return x.procDays; }, set: function (v) { touch(function () { x.procDays = v; }); } })), t('w_procTip')))];
    }
    body.appendChild(group('exist', t('grp_exist'), isOpen('exist', false), [A.noBankHint(), el('div', { class: 'rows' }, exRows),
      el('button', { class: 'btn sm', type: 'button', text: t('add'), onclick: function () { touch(function (st) { st.existing.push({ id: 'e' + Date.now().toString(36), label: t('newExist'), type: 'festgeld', bank: st.banks.length ? st.banks[0].name : '', bankId: st.banks.length ? st.banks[0].id : undefined, amount: 10000, rate: 2, maturity: C.iso(C.parseISO(st.startDate).y + 1, C.parseISO(st.startDate).m, 15) }); }, true); } })]));
    // recurring streams
    var stRows = s.streams.map(function (r, i) {
      var rid = 'r' + i + '-';
      return el('div', { class: 'rowcard' },
        el('div', { class: 'rowcard-head' }, el('span', { text: r.name || t('newStream') }), el('span', null, dup('streams', i), el('button', { class: 'btn sm ghost', type: 'button', text: t('remove'), onclick: function () { touch(function (st) { st.streams.splice(i, 1); }, true); } }))),
        el('div', { class: 'f2' }, field({ id: rid + 'name', label: t('f_name'), type: 'text', value: r.name || '', set: function (v) { touch(function () { r.name = v; }, true); } }),
          field({ id: rid + 'amt', label: t('f_amountPM'), value: r.amount, eur: true, set: function (v) { touch(function () { r.amount = v; }); } })),
        el('div', { class: 'f2' }, field({ id: rid + 'freq', label: t('f_freq'), type: 'select', value: r.freq || 'm', options: [['m', t('fr_m')], ['q', t('fr_q')], ['y', t('fr_y')]], set: function (v) { touch(function () { r.freq = v; }); } }),
          field({ id: rid + 'idx', label: t('f_idx'), value: r.idx || 0, step: 0.1, set: function (v) { touch(function () { r.idx = v; }); } })),
        el('div', { class: 'f2' }, field({ id: rid + 'from', label: t('f_from'), type: 'date', value: r.start || '', set: function (v) { touch(function () { r.start = v; }); } }),
          field({ id: rid + 'to', label: t('f_to'), type: 'date', value: r.end || '', set: function (v) { touch(function () { r.end = v; }); } })));
    });
    body.appendChild(group('streams', t('grp_streams'), isOpen('streams', false), [el('div', { class: 'rows' }, stRows),
      el('button', { class: 'btn sm', type: 'button', text: t('add'), onclick: function () { touch(function (st) { st.streams.push({ id: 's' + Date.now().toString(36), name: t('newStream'), amount: 100, freq: 'm', start: '', end: '', idx: 0 }); }, true); } })]));
    // one-offs
    var ooRows = s.oneoffs.map(function (o, i) {
      var oid = 'o' + i + '-';
      return el('div', { class: 'rowcard' },
        el('div', { class: 'rowcard-head' }, el('span', { text: o.label || t('newOne') }), el('span', null, dup('oneoffs', i), el('button', { class: 'btn sm ghost', type: 'button', text: t('remove'), onclick: function () { touch(function (st) { st.oneoffs.splice(i, 1); }, true); } }))),
        field({ id: oid + 'label', label: t('f_label'), type: 'text', value: o.label || '', set: function (v) { touch(function () { o.label = v; }, true); } }),
        el('div', { class: 'f2' }, field({ id: oid + 'date', label: t('f_date'), type: 'date', value: o.date, set: function (v) { if (C.parseISO(v)) touch(function () { o.date = v; }); } }),
          field({ id: oid + 'amt', label: t('f_amountPM'), value: o.amount, eur: true, set: function (v) { touch(function () { o.amount = v; }); } })));
    });
    body.appendChild(group('one', t('grp_one'), isOpen('one', false), [el('div', { class: 'rows' }, ooRows),
      el('button', { class: 'btn sm', type: 'button', text: t('add'), onclick: function () { touch(function (st) { var d = C.parseISO(st.startDate); st.oneoffs.push({ id: 'o' + Date.now().toString(36), date: C.iso(d.y + 2, d.m, 15), amount: -5000, label: t('newOne') }); }, true); } })]));
    // pins
    var prodOpts = s.products.map(function (p) { return [p.id, A.productName(p)]; });
    var pinRows = s.pins.map(function (pn, i) {
      var nid = 'n' + i + '-';
      return el('div', { class: 'rowcard' },
        el('div', { class: 'rowcard-head' }, el('span', { text: t('newPin') + ' ' + (i + 1) }), el('span', null, dup('pins', i), el('button', { class: 'btn sm ghost', type: 'button', text: t('remove'), onclick: function () { touch(function (st) { st.pins.splice(i, 1); }, true); } }))),
        field({ id: nid + 'prod', label: t('f_prod'), type: 'select', value: pn.productId, options: prodOpts, names: 'product', set: function (v) { touch(function () { pn.productId = v; }); } }),
        field({ id: nid + 'month', label: t('f_month'), type: 'month', value: String(pn.month || '').slice(0, 7), set: function (v) { if (C.parseISO(v)) touch(function () { pn.month = v; }); } }),
        field({ id: nid + 'amt', label: t('f_amount'), value: pn.amount, min: 0, eur: true, set: function (v) { touch(function () { pn.amount = v; }); } }));
    });
    body.appendChild(group('pins', A.term('pin', t('grp_pins')), isOpen('pins', false), [pinRows.length ? el('div', { class: 'rows' }, pinRows) : el('p', { class: 'small muted', text: t('pinNone') }),
      el('button', { class: 'btn sm', type: 'button', text: t('add'), disabled: !s.products.length, onclick: function () { touch(function (st) { var d = C.parseISO(st.startDate), m0 = C.ymOf(C.ymIdx(d.y, d.m) + (d.d === 1 ? 0 : 1)); st.pins.push({ id: 'n' + Date.now().toString(36), month: m0.y + '-' + C.pad(m0.m), productId: st.products[0].id, amount: Math.max(5000, +st.products[0].min || 0) }); }, true); } })]));
    // tax and deposit guarantee
    body.appendChild(group('tax', t('grp_tax'), isOpen('tax', false), [
      check(A.term('abg', t('f_taxOn')), s.tax.on, function (v) { touch(function (st) { st.tax.on = v; }); }, 'in-taxon'),
      el('div', { class: 'f2' }, field({ id: 'in-church', label: t('f_church'), type: 'select', value: s.tax.church, options: [[0, t('ch0')], [8, t('ch8')], [9, t('ch9')]], set: function (v) { touch(function (st) { st.tax.church = +v; }); } }),
        field({ id: 'in-allow', label: A.term('spb', t('f_allow')), type: 'select', value: s.tax.allowance, options: [[1000, '1.000'], [2000, '2.000'], [0, '0']], set: function (v) { touch(function (st) { st.tax.allowance = +v; }); } })),
      check(A.term('esi', t('f_capOn')), s.bankCap.on, function (v) { touch(function (st) { st.bankCap.on = v; }); A.refreshBankTitles(); }, 'in-capon'), // no redraw: the focus stays
      (function (f) { f.lastChild.placeholder = t('bim_uncapped'); return f; })(field({ id: 'in-cap', label: t('f_cap'), value: s.bankCap.cap, min: 0, eur: true, empty: null, noNeg: true, bad: 'bim_badLimit', set: function (v) { touch(function (st) { st.bankCap.cap = v; }); A.refreshBankTitles(); } })) // an empty field is no limit: say so
    ]));
    body.appendChild(group('solver', t('grp_solver'), isOpen('solver', false), [
      check(A.term('maxdep', t('f_maxOn')), s.trancheCap.on, function (v) { touch(function (st) { st.trancheCap.on = v; }); }, 'in-maxon'),
      field({ id: 'in-max', label: t('f_maxN'), value: s.trancheCap.max, min: 1, max: 999, empty: 6, set: function (v) { touch(function (st) { st.trancheCap.max = Math.max(1, Math.round(v)); }, true); } }),
      el('p', { class: 'small muted', text: t('f_maxHint') }),
      A.rateOpt(check(t('r_scen'), A.compareRates, function (v) { A.setCompareRates(v); }, 'in-compare-rates')), // shown only when FIFORev takes part (views/fiforev-comparison.js)
      A.rateOpt(el('p', { class: 'small muted', text: t('sc_optionalHint') })),
      check(A.term('nolimit', t('f_unlimited')), s.unlimited, function (v) { touch(function (st) { st.unlimited = v; }); }, 'in-unlimited'),
      el('p', { class: 'small muted', text: t('f_unlimitedHint') }),
      field({ id: 'in-naive', label: A.term('base', t('f_naive')), value: s.naiveReserve, min: 0, max: 24, step: 1, set: function (v) { touch(function (st) { st.naiveReserve = v; }); } }),
      el('div', { class: 'small muted', id: 'chainInfo' })
    ]));
    $('side').scrollTop = scroll;
    A.renderChainInfo();
  };
  A.renderChainInfo = function () {
    var n = $('chainInfo'); if (!n) return;
    var parts = (S.info.chain || []).map(function (c) { return (c.name === 'embedded' ? new LP.solve.EmbeddedBackend().name : c.name) + ': ' + (c.ok ? 'ok' : '✕ ' + (c.error || '')); });
    (S.info.demoted || []).forEach(function (d) { parts.push(t('s_demoted', { n: d.name, w: d.why })); });
    n.textContent = t('s_chain') + ' — ' + (parts.join(' · ') || '…');
  };
})();
