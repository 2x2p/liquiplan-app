/* ===== ui/drawer.js: inputs drawer ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, C = LP.core, $ = A.$, el = A.el, t = A.t, S = A.solver;

  var uid = 0;
  function field(o) { // {label(html), type (default: a number), value, set(v), min, max, eur (an amount), options:[[v,label]], id}
    var id = o.id || ('f' + (++uid)), inp;
    if (o.type === 'select') {
      inp = el('select', { id: id, 'data-names': o.names }); // names: 'bank' or 'product' when the options are those (see A.refreshNames)
      o.options.forEach(function (op) { inp.appendChild(el('option', { value: op[0], text: op[1] })); });
      inp.value = String(o.value);
    } else if (!o.type || o.type === 'number') inp = A.numField({ id: id, value: o.value, min: o.min, max: o.max, eur: o.eur, blank: o.value == null, empty: Object.prototype.hasOwnProperty.call(o, 'empty') ? o.empty : 0, noNeg: o.noNeg, bad: o.bad }, o.set);
    else inp = el('input', { id: id, type: o.type, value: o.value == null ? '' : o.value });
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
    function remember() { root.querySelectorAll('details[data-bim-key]').forEach(function (d) { opened[d.getAttribute('data-bim-key')] = d.open; }); }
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
    function fold(k, text, children) {
      var span = el('span', { text: text() });
      var d = el('details', { class: 'grp bim-fold', 'data-bim-key': k, open: !!opened[k] }, el('summary', { 'data-bim-k': 'S:' + k }, span), el('div', { class: 'grp-body' }, children));
      titles.push({ span: span, text: text });
      d.addEventListener('toggle', function () { if (d.isConnected) opened[k] = d.open; }); return d;
    }
    function btn(label, fn, disabled) { return el('button', { type: 'button', class: 'btn sm', text: label, onclick: fn, disabled: !!disabled }); }
    function num(label, o, k, opt, fix) { // a number of a bank or product, stored as `fix` makes it and shown as stored
      opt = opt || {};
      var f = field({ label: label, value: o[k] == null ? opt.dflt : o[k], min: opt.min, max: opt.max, eur: opt.eur, noNeg: opt.noNeg, bad: opt.bad, empty: 'empty' in opt ? opt.empty : 0, set: function (v) {
        if (opt.set && opt.set(v) === false) return;
        update(o, k, fix ? fix(v) : v); f.lastChild.value = A.numStr(o[k], opt.eur);
      } });
      return f;
    }
    function nextId(prefix, records) { var id; do { id = prefix + Date.now().toString(36) + '-' + (++uid); } while (records.some(function (q) { return q.id === id; })); return id; }
    function allProducts(st) { return st.products.concat((st.stash || {}).offers || []); }
    function productCount(b) { return allProducts(s).filter(function (p) { return p.bankId === b.id; }).length; }
    function listed(b) { return s.products.filter(function (p) { return p.bankId === b.id; }); } // what a bank's fold lists: parked offers are not among them
    function holdings() { return s.existing.concat((s.stash || {}).deposits || []); }
    function usedBank(b) { return s.banks.some(function(q){return q.referenceBankId===b.id;}) || holdings().some(function(x){return x.bankId===b.id;}) || s.tgBankId===b.id || allProducts(s).some(function(p){return p.bankId===b.id && hasPin(p);}); }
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
    s.banks.slice().sort(function (a, b) { return a.name.localeCompare(b.name, A.lang); }).forEach(function (b) {
      var bk = 'b:' + b.id, individual = b.cap != null, inherited = C.bankLimit({ bankCap: s.bankCap }, b.name);
      var nameF = field({ label: t('f_bank'), type: 'text', value: b.name, set: function (v) {
        v = v.trim(); if (!v || s.banks.some(function (q) { return q !== b && q.name === v; })) { A.toast(t('bim_duplicate'), true); nameF.lastChild.value = b.name; return; }
        update(b, 'name', v); nameF.lastChild.value = v;
      } });
      var children = [key(nameF, bk + ':name'), key(check(t('bim_individual'), individual, function (v) { edit(function (st) { var now = C.bankLimit({ bankCap: st.bankCap }, b.name); if (v) b.cap = now === null ? 100000 : now; else delete b.cap; }); }), bk + ':individual'),
        individual ? key(num(t('f_cap'), b, 'cap', { min: 0, eur: true, empty: null, noNeg: true, bad: 'bim_badLimit', set: function (v) { if (v == null) { edit(function () { delete b.cap; }); return false; } } }), bk + ':cap') : null, // an empty field returns to the global limit
        key(field({label:t('fre_reference'),type:'select',value:b.referenceBankId||'',options:[['',t('fre_direct')]].concat(A.bankOptions().filter(function(o){var q=s.banks.find(function(x){return x.id===o[0];});while(q){if(q===b)return false;q=s.banks.find(function(x){return x.id===q.referenceBankId;});}return true;})),set:function(v){update(b,'referenceBankId',v);}}),bk+':reference'),
        key(num(t('fre_incoming'),b,'incomingDays',{min:0,max:365,dflt:0},Math.round),bk+':incoming'),key(num(t('fre_outgoing'),b,'outgoingDays',{min:0,max:365,dflt:0},Math.round),bk+':outgoing'),
        key(field({label:t('fre_dayConvention'),type:'select',value:b.dayConvention||'WEEKDAY',options:[['WEEKDAY',t('fre_weekday')],['CALENDAR',t('fre_calendar')]],set:function(v){update(b,'dayConvention',v);}}),bk+':days'),
        key(field({label:t('fre_group'),type:'text',value:b.groupId||'',set:function(v){apply(function(){b.groupId=v.trim();delete b.groupCap;},true);}}),bk+':group'),
        b.groupId?key(field({label:t('fre_groupcap'),value:(s.banks.find(q=>q.groupId===b.groupId&&q.groupCap!=null)||{}).groupCap,empty:null,min:0,eur:true,set:function(v){apply(function(){s.banks.filter(q=>q.groupId===b.groupId).forEach(q=>{if(v==null)delete q.groupCap;else q.groupCap=v;});},true);}}),bk+':groupcap'):null,
        el('div', { class: 'bim-actions' }, key(btn(t('bim_addProduct'), function () { edit(function (st) { var p = {id: nextId('p', st.products.concat((st.stash || {}).offers || [])), bankId: b.id, bank: b.name, label: '', term: 12, rate: 0, min: 0, max: 0, conv: 'simple', on: true, procDays: 0}; st.products.push(p); st.sec.offers = true; opened[bk] = opened['p:' + p.id] = true; }); }), bk + ':addProduct'),
          key(btn(t('bim_duplicateBank'), function(){ edit(function(st){var c=JSON.parse(JSON.stringify(b)); c.id=nextId('bank-',st.banks); c.name=copyName(b.name,st.banks,'name'); st.banks.push(c); [st.products,(st.stash||{}).offers||[]].forEach(function(list){list.filter(function(p){return p.bankId===b.id;}).forEach(function(p){var q=JSON.parse(JSON.stringify(p));q.id=nextId('p',allProducts(st));q.bankId=c.id;q.bank=c.name;list.push(q);});}); opened['b:'+c.id]=true;}); }), bk + ':duplicate'),
          key(btn(t('bim_removeBank'), function () { if (!usedBank(b) && window.confirm(t('bim_confirmRemoveBank',{name:b.name,n:productCount(b)}))) edit(function (st) { st.products=st.products.filter(function(p){return p.bankId!==b.id;}); if(st.stash.offers) st.stash.offers=st.stash.offers.filter(function(p){return p.bankId!==b.id;}); st.sec.offers=st.products.length>0; st.banks.splice(st.banks.indexOf(b), 1); }); }, usedBank(b)), bk + ':remove')),
        usedBank(b) ? el('p',{class:'small muted',text:t('bim_bankReferenced')}) : null];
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
          key(num(t('q10d'), p, 'procDays', { min: 0, dflt: 0 }, Math.round), pk + ':procDays'),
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
      field({ id: 'in-start', label: t('f_start'), type: 'date', value: s.startDate, set: function (v) { if (C.parseISO(v)) touch(function (st) { st.startDate = v; }); } }),
      el('div', { class: 'f' }, hz, slider),
      el('div', { class: 'f2' }, field({ id: 'in-giro', label: A.term('giro', t('f_giro')), value: s.giro, min: 0, eur: true, set: function (v) { touch(function (st) { st.giro = v; }); } }),
        field({ id: 'in-tg', label: A.term('tg', t('f_tg')), value: s.tg, min: 0, eur: true, set: function (v) { touch(function (st) { st.tg = v; }); } })),
      el('div', { class: 'f2' }, field({ id: 'in-tgrate', label: t('f_tgRate'), value: s.tgRate, min: 0, step: 0.05, set: function (v) { touch(function (st) { st.tgRate = v; }); } }),
        field({ id: 'in-tgbank', label: t('f_tgBank'), type: 'select', value: s.tgBankId || '', options: [['', t('bim_unassigned')]].concat(A.bankOptions()), names: 'bank', set: function (v) { touch(function (st) { st.tgBankId = v || undefined; st.tgBank = ''; }); } }))
    ]));
    body.appendChild(group('fre-savings',t('fre_savings'),isOpen('fre-savings',false),[
      check(t('fre_weekly'),!!s.weekly?.on,function(v){touch(function(st){st.weekly.on=v;},true);},'fre-weekly'),
      field({id:'fre-access',label:t('fre_access'),type:'date',value:s.weekly?.nextDate||'',set:function(v){touch(function(st){st.weekly.nextDate=v;});}}),
      field({id:'fre-credit',label:t('fre_credit'),type:'date',value:s.nextCreditDate||'',set:function(v){touch(function(st){st.nextCreditDate=v;});}}),
      field({id:'fre-creditfreq',label:t('fre_creditfreq'),type:'select',value:s.payoutFrequency||'ANNUAL',options:[['MONTHLY',t('fre_monthly')],['QUARTERLY',t('fre_quarterly')],['ANNUAL',t('fre_annual')]],set:function(v){touch(function(st){st.payoutFrequency=v;});}}),
      field({id:'fre-notice',label:t('fre_notice'),value:s.withdrawalDays||0,min:0,max:365,set:function(v){touch(function(st){st.withdrawalDays=Math.round(v);});}}),
      el('p',{class:'small muted',text:t('fre_savingsLimit')})]));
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
        el('div', { class: 'f2' }, field({ id: xid + 'mat', label: t('f_maturity'), type: 'date', value: x.maturity, set: function (v) { if (C.parseISO(v)) touch(function () { x.maturity = v; }); } }),
          field({ id: xid + 'bank', label: t('f_bank'), type: 'select', value: x.bankId || '', options: A.bankOptions(), names: 'bank', set: function (v) { touch(function () { x.bankId = v; }, true); } })),
        el('div',{class:'f2'},field({id:xid+'opening',label:t('fre_opening'),type:'date',value:x.startDate||'',set:function(v){touch(function(){x.startDate=v;});}}),field({id:xid+'payout',label:t('fre_payout'),value:x.maturityValue,empty:null,min:0,eur:true,set:function(v){touch(function(){if(v==null)delete x.maturityValue;else x.maturityValue=v;});}})),
        field({id:xid+'proc',label:t('q08c'),value:x.procDays||0,min:0,max:365,set:function(v){touch(function(){x.procDays=Math.round(v);});}}),
        field({id:xid+'conv',label:t('f_conv'),type:'select',value:x.conv||'simple',options:['simple','annual','compound','quarterly'].map(function(v){return [v,t('conv_'+v)];}),set:function(v){touch(function(){x.conv=v;});}}));
    });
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
