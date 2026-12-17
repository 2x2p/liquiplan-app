/* ===== wizard.js: six-chapter setup wizard (input only; it hands the state to the existing calculation) ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, C = LP.core, $ = A.$, el = A.el, t = A.t;
  var W = A.wizard = { open: false, step: 0 };
  var LIST = { events: 'rateEvents', deposits: 'existing', flows: 'streams', offers: 'products' };
  var uid = 0;

  // an edit inside the wizard never starts a calculation: it only marks the result as out of date
  function change(fn, rerender) {
    fn(A.state);
    C.syncBanks(A.state);
    if (LP.presetIds.indexOf(A.state.presetId) >= 0) { A.state.presetId = 'custom'; A.fillSelects(); }
    syncScenario(A.state);
    A.save(); A.markStale();
    if (rerender) W.render();
  }
  function syncScenario(s) {
    var any = (s.rateEvents || []).some(function (e) { return e && e.date && +e.change; });
    if (any && s.rateScenario === 'current') s.rateScenario = 'events';
    if (!any && s.rateScenario === 'events') s.rateScenario = 'current';
  }
  function newId(p) { return p + Date.now().toString(36) + (++uid); }
  function blank(key) {
    if (key === 'events') return { id: newId('v'), date: '', change: 0 };
    if (key === 'deposits') return { id: newId('e'), label: '', type: 'festgeld', bank: A.state.banks.length ? A.state.banks[0].name : '', bankId: A.state.banks.length ? A.state.banks[0].id : undefined, amount: 0, rate: 0, maturity: '', procDays: 0 };
    if (key === 'flows') return { id: newId('s'), name: '', kind: 'income', amount: 0, freq: 'm', start: '', end: '', idx: 0 };
    return { id: newId('p'), term: 0, rate: 0, bank: '', min: 0, max: 0, conv: 'simple', on: true, procDays: 0 };
  }
  function secOn(key) { var s = A.state; s.sec = s.sec || {}; if (s.sec[key] == null) s.sec[key] = (s[LIST[key]] || []).length > 0; return s.sec[key]; }
  function setSec(key, on) { // "No" parks the rows instead of deleting them
    change(function (s) {
      var lk = LIST[key]; s.stash = s.stash || {}; s.sec = s.sec || {};
      if (!on) { if (s[lk].length) s.stash[key] = s[lk]; s[lk] = []; }
      else if (!s[lk].length) { s[lk] = (s.stash[key] && s.stash[key].length) ? s.stash[key] : [blank(key)]; delete s.stash[key]; }
      s.sec[key] = on;
    }, true);
  }
  function setWeekly(on) {
    change(function (s) {
      s.stash = s.stash || {}; s.weekly = s.weekly || { nextDate: '' };
      if (!on) { s.stash.weekly = { tg: s.tg, tgRate: s.tgRate }; s.tg = 0; s.tgRate = 0; }
      else if (s.stash.weekly) { s.tg = s.stash.weekly.tg; s.tgRate = s.stash.weekly.tgRate; delete s.stash.weekly; }
      s.weekly.on = on;
    }, true);
  }
  function sortRows(s) { // rows are sorted once the input is committed
    var byDate = function (k) { return function (a, b) { return (a[k] || '9999').localeCompare(b[k] || '9999'); }; };
    s.rateEvents.sort(byDate('date')); s.existing.sort(byDate('maturity')); s.streams.sort(byDate('start'));
    // Product display order is sorted within each bank; preserve calculation input order.
  }

  // ---------- controls ----------
  function numIn(val, set, o) { // o: { id, min, max, eur (an amount), ph, keepZero }
    o = o || {};
    return A.numField({ id: o.id || ('w' + (++uid)), value: val, min: o.min, max: o.max, eur: o.eur, ph: o.ph, empty: 0, blank: val == null || val === '' || (!o.keepZero && +val === 0) }, set);
  }
  function txtIn(val, set, o) { o = o || {}; var inp = el('input', { type: o.type || 'text', id: o.id || ('w' + (++uid)), placeholder: o.ph, value: val || '' }); inp.addEventListener('change', function () { set(inp.value); }); return inp; }
  function selIn(val, opts, set, o) { o = o || {}; var s = el('select', { id: o.id || ('w' + (++uid)), 'data-names': o.names }); opts.forEach(function (op) { s.appendChild(el('option', { value: op[0], text: op[1] })); }); s.value = String(val); s.addEventListener('change', function () { set(s.value); }); return s; }
  function yesNo(val, set, id) {
    var y = el('button', { type: 'button', id: id + '-yes', 'aria-pressed': val ? 'true' : 'false', text: t('yes'), onclick: function () { if (!val) set(true); } });
    var n = el('button', { type: 'button', id: id + '-no', 'aria-pressed': val ? 'false' : 'true', text: t('no'), onclick: function () { if (val) set(false); } });
    return el('div', { class: 'seg', role: 'group' }, y, n);
  }
  function q(no, text, control, hint, sub) {
    var lab = control.tagName === 'DIV' ? el('span', { text: text }) : el('label', { for: control.id, text: text });
    return el('div', { class: 'q' + (sub ? ' sub' : '') }, el('div', { class: 'ql' }, el('span', { class: 'qn', text: no }), lab, hint ? el('span', { class: 'qh', text: hint }) : null), control);
  }
  function rows(key, fields, titleOf, addLabel) {
    var s = A.state, list = s[LIST[key]], box = el('div');
    if (!list.length) box.appendChild(el('p', { class: 'small muted wiz-norows', text: t('w_noRows') }));
    list.forEach(function (r, i) {
      var card = el('div', { class: 'wrow' }, el('div', { class: 'wrow-head' }, el('span', { text: titleOf(r, i) || (t('w_row') + ' ' + (i + 1)) }), el('div', { class: 'wrow-acts' },
        el('button', { class: 'btn sm ghost', type: 'button', text: t('w_dup'), onclick: function () { change(function (st) { var c = JSON.parse(JSON.stringify(r)); c.id = newId(String(r.id || 'r').charAt(0)); st[LIST[key]].splice(i + 1, 0, c); }, true); } }),
        el('button', { class: 'btn sm ghost danger', type: 'button', text: t('w_del'), onclick: function () { change(function (st) { st[LIST[key]].splice(i, 1); }, true); } }))));
      fields(r, i).forEach(function (n) { card.appendChild(n); });
      box.appendChild(card);
    });
    box.appendChild(el('div', { class: 'wiz-add' },
      el('button', { class: 'btn sm', type: 'button', text: addLabel, onclick: function () { change(function (st) { st[LIST[key]].push(blank(key)); }, true); } }),
      el('button', { class: 'btn sm ghost danger', type: 'button', text: t('w_clear'), disabled: !list.length, onclick: function () { change(function (st) { st[LIST[key]] = []; }, true); } })));
    return box;
  }

  /* A holding's contract in a closed fold that opens by itself while one of its fields holds a value; once opened or
     closed by hand it stays so (W.more, by holding id). Values the calculation refuses are refused at the field. */
  W.more = {};
  function more(r, i) {
    var open = r.id in W.more ? W.more[r.id] : A.holdingHasDetails(r);
    var opening = txtIn(r.startDate || '', function (v) {
      var why = A.openingProblem(v, r.maturity, A.state.startDate);
      if (why) { A.refuse(opening, why, r.startDate || ''); return; }
      A.accept(opening); change(function () { if (v) r.startDate = v; else delete r.startDate; });
    }, { type: 'date', id: 'wfreStart' + i });
    var payout = A.numField({ id: 'wfrePayout' + i, value: r.maturityValue, blank: r.maturityValue == null, empty: null, eur: true, bad: 'fre_badPayout' }, function (v) {
      var kept = r.maturityValue == null ? '' : A.numStr(r.maturityValue, true);
      if (v != null && !(v >= 0)) { A.refuse(payout, t('fre_badPayout', { v: A.numStr(v, true) }), kept); payout.setAttribute('data-kept', kept); return; }
      A.accept(payout); change(function () { if (v == null) delete r.maturityValue; else r.maturityValue = v; });
    });
    payout.setAttribute('inputmode', 'decimal'); payout.setAttribute('data-bad', 'fre_badPayout'); // refused text: drawer.js quotes it below the field
    var proc = A.daysInput({ id: 'wq08c' + i, value: r.procDays, zeroBlank: true, get: function () { return r.procDays; }, set: function (v) { change(function () { r.procDays = v; }); } });
    proc.placeholder = '3';
    var d = el('details', { class: 'wiz-more', open: open }, el('summary', { text: t('fre_holdMore') }),
      q('', t('fre_opening'), opening, t('fre_openingHint')),
      q('', t('f_conv'), selIn(r.conv || 'simple', ['simple', 'annual', 'compound', 'quarterly'].map(function (v) { return [v, t('conv_' + v)]; }), function (v) { change(function () { r.conv = v; }); }, { id: 'wfreConv' + i })),
      q('', t('fre_payout'), payout, t('fre_payoutHint')),
      q('08c', t('q08c'), proc, t('w_procTip')));
    d.addEventListener('toggle', function () { if (d.isConnected) W.more[r.id] = d.open; });
    return d;
  }

  // ---------- chapters ----------
  var CH = [
    function (s, b) { // 1 starting liquidity
      var start = txtIn(s.startDate, function (v) { // not before the opening date of a holding: the calculation refuses that
        var why = C.parseISO(v) ? A.startProblem(v) : '';
        if (why) { A.refuse(start, why, A.state.startDate); return; }
        A.accept(start); if (C.parseISO(v)) change(function (st) { st.startDate = v; });
      }, { type: 'date', id: 'wq00' });
      b.appendChild(q('', t('q00'), start));
      b.appendChild(q('01', t('q01'), numIn(s.giro, function (v) { change(function (st) { st.giro = v; }); }, { id: 'wq01', min: 0, eur: true, ph: '2.500' }), t('q01_tip')));
      var on = !!(s.weekly && s.weekly.on);
      b.appendChild(q('01a', t('q01a'), yesNo(on, setWeekly, 'wq01a')));
      if (on) {
        b.appendChild(q('01b', t('q01b'), numIn(s.tg, function (v) { change(function (st) { st.tg = v; }); }, { id: 'wq01b', min: 0, eur: true, ph: '10.000' }), null, true));
        b.appendChild(q('01c', t('q01c'), numIn(s.tgRate, function (v) { change(function (st) { st.tgRate = v; }); }, { id: 'wq01c', min: 0, step: 0.05, ph: '2,5' }), null, true));
        b.appendChild(q('01d', t('q01d'), txtIn(s.weekly.nextDate, function (v) { change(function (st) { st.weekly.nextDate = v; }); }, { type: 'date', id: 'wq01d' }), t('w_accessTip'), true));
      }
      b.appendChild(q('02', t('q02'), txtIn(s.needStart, function (v) { change(function (st) { st.needStart = v; }); }, { type: 'date', id: 'wq02' }), t('q02_tip')));
      b.appendChild(q('03', t('q03'), numIn(s.need, function (v) { change(function (st) { st.need = v; }); }, { id: 'wq03', min: 0, eur: true, ph: '1.500' })));
    },
    function (s, b) { // 2 economic baseline
      b.appendChild(q('04', t('q04'), numIn(s.needIdx, function (v) { change(function (st) { st.needIdx = v; }); }, { id: 'wq04', step: 0.1, ph: '3,0', keepZero: true }), t('q04_tip')));
      b.appendChild(q('05', t('q05'), numIn(s.baseRate, function (v) { change(function (st) { st.baseRate = v; }); }, { id: 'wq05', step: 0.05, ph: '2,5', keepZero: true }), t('q05_tip')));
      b.appendChild(q('06', t('q06'), numIn(Math.round(s.horizon / 12 * 10) / 10, function (v) { change(function (st) { st.horizon = Math.max(12, Math.min(360, Math.round(v * 12))); }, true); }, { id: 'wq06', min: 1, max: 30, step: 1, ph: '10' })));
    },
    function (s, b) { // 3 rate events
      var on = secOn('events');
      b.appendChild(q('07', t('q07'), yesNo(on, function (v) { setSec('events', v); }, 'wq07'), t('q07_tip')));
      if (on) b.appendChild(rows('events', function (r, i) {
        return [q('07a', t('q07a'), txtIn(r.date, function (v) { change(function () { r.date = v; }); }, { type: 'date', id: 'wq07a' + i })),
          q('07b', t('q07b'), numIn(r.change, function (v) { change(function () { r.change = v; }); }, { id: 'wq07b' + i, step: 0.05, ph: '+0,25 / -0,25' }))];
      }, function (r) { return r.date ? A.dateStr(C.parseISO(r.date)) + ' · ' + (r.change > 0 ? '+' : '') + r.change + ' Pp' : ''; }, t('w_addEvent')));
    },
    function (s, b) { // 4 banks and products (before holdings)
      b.appendChild(q('', t('f_capOn'), yesNo(!!s.bankCap.on, function (v) { change(function (st) { st.bankCap.on = v; }, true); $('wBankCapOn-' + (v ? 'yes' : 'no')).focus({ preventScroll: true }); }, 'wBankCapOn'))); // redraws: shows or hides the field
      if (s.bankCap.on) b.appendChild(q('', t('f_cap'), A.numField({id: 'wBankCap', value: s.bankCap.cap, blank: s.bankCap.cap == null, empty: null, min: 0, eur: true, noNeg: true, bad: 'bim_badLimit', ph: t('bim_uncapped')}, function (v) { change(function (st) { st.bankCap.cap = v; }); A.refreshBankTitles(); }))); // no redraw: the focus stays
      // Preserve parked offers from the legacy wizard; restoration is explicit. An offer whose id is taken gets a new one: none is lost.
      if ((s.stash.offers || []).length) b.appendChild(el('button', {class: 'btn sm', type: 'button', text: t('bim_restoreOffers'), onclick: function () { change(function (st) {
        var ids = Object.create(null); st.products.concat(st.stash.offers).forEach(function (p) { if (p.id != null) ids[p.id] = (ids[p.id] || 0) + 1; });
        st.products.forEach(function (p) { ids[p.id] = 'active'; });
        st.stash.offers.forEach(function (p) { if (p.id == null || ids[p.id] === 'active') { var id; do { id = newId('p'); } while (ids[id]); p.id = id; } ids[p.id] = 'active'; st.products.push(p); });
        delete st.stash.offers; st.sec.offers = true; }, true); }}));
      b.appendChild(A.bankEditor('wizard', change));
      var giro = q('', t('f_giroBank'), selIn(s.giroBankId || '', [['', t('bim_noBank')]].concat(A.bankOptions()), function (v) { change(function (st) { A.setGiroBank(st, v); }); A.refreshNames(); }, { id: 'wGiroBank', names: 'bank' }));
      giro.appendChild(A.giroGuessNote()); b.appendChild(giro); // without a bank, the note names the one the calculations take by its name
      if (s.weekly && s.weekly.on) b.appendChild(q('', t('f_tgBank'), selIn(s.tgBankId || '', [['', t('bim_noBank')]].concat(A.bankOptions()), function (v) { change(function (st) { st.tgBankId = v || undefined; st.tgBank = ''; }); }, {id: 'wTgBank', names: 'bank'})));
    },
    function (s, b) { // 4 ongoing deposits
      var on = secOn('deposits');
      b.appendChild(q('08', t('q08'), yesNo(on, function (v) { setSec('deposits', v); }, 'wq08')));
      if (on && A.noBankHint()) b.appendChild(A.noBankHint());
      if (on) b.appendChild(rows('deposits', function (r, i) {
        var mat = txtIn(r.maturity, function (v) {
          var why = A.maturityProblem(v, r.startDate);
          if (why) { A.refuse(mat, why, r.maturity || ''); return; }
          A.accept(mat); change(function () { r.maturity = v; });
        }, { type: 'date', id: 'wq08a' + i });
        return [q('', t('q08n'), txtIn(r.label, function (v) { change(function () { r.label = v; }, true); }, { id: 'wq08n' + i, ph: '' })),
          q('', t('f_bank'), selIn(r.bankId, A.bankOptions(), function (v) { change(function () { r.bankId = v; }, true); }, { id: 'wq08bank' + i, names: 'bank' })),
          q('08a', t('q08a'), mat),
          q('08b', t('q08b'), numIn(r.amount, function (v) { change(function () { r.amount = v; }); }, { id: 'wq08b' + i, min: 0, eur: true, ph: '10.000' })),
          q('', t('f_rate'), numIn(r.rate, function (v) { change(function () { r.rate = v; }); }, { min: 0, id: 'wfreRate' + i })),
          more(r, i)];
      }, function (r) { return r.label; }, t('w_addDep')));
    },
    function (s, b) { // 5 recurring cash flows
      var on = secOn('flows');
      b.appendChild(q('09', t('q09'), yesNo(on, function (v) { setSec('flows', v); }, 'wq09')));
      if (on) b.appendChild(rows('flows', function (r, i) {
        return [q('', t('q09n'), txtIn(r.name, function (v) { change(function () { r.name = v; }, true); }, { id: 'wq09n' + i, ph: 'Miete' })),
          q('', t('q09t'), selIn(r.kind || 'other', [['income', t('k_income')], ['rent', t('k_rent')], ['other', t('k_other')]], function (v) { change(function () { r.kind = v; }); }, { id: 'wq09t' + i })),
          q('09a', t('q09a'), txtIn(r.start, function (v) { change(function () { r.start = v; }); }, { type: 'date', id: 'wq09a' + i })),
          q('09b', t('q09b'), numIn(r.amount, function (v) { change(function () { r.amount = v; }); }, { id: 'wq09b' + i, eur: true, ph: '200 / -300' })),
          q('09c', t('q09c'), selIn(r.freq || 'm', [['m', t('fr_m')], ['q', t('fr_q')], ['y', t('fr_y')]], function (v) { change(function () { r.freq = v; }); }, { id: 'wq09c' + i })),
          q('09d', t('q09d'), txtIn(r.end, function (v) { change(function () { r.end = v; }); }, { type: 'date', id: 'wq09d' + i }))];
      }, function (r) { return r.name; }, t('w_addFlow')));
    }
  ];
  var TITLES = ['w_ch1', 'w_ch2', 'w_ch3', 'w_ch6', 'w_ch4', 'w_ch5'];

  W.seen = {}; W.menu = false;
  function narrow() { return window.matchMedia('(max-width: 720px)').matches; }
  function stepMeta(k) { // what each chapter holds, at a glance
    var s = A.state;
    if (k === 0) return (+s.giro > 0 || +s.tg > 0 || +s.need > 0) ? 'ok' : t('w_reqShort');
    if (k === 1) return W.seen[1] ? 'ok' : t('w_reqShort');
    if (k === 3) return s.banks.length ? String(s.banks.length) : '–';
    if (k <= 5) { var key = k === 2 ? 'events' : k === 4 ? 'deposits' : 'flows', n = secOn(key) ? (s[LIST[key]] || []).length : 0; return n ? String(n) : '–'; }
    return '';
  }
  W.render = function () {
    if (!W.open) return;
    var steps = $('wizSteps'), body = $('wizBody'), s = A.state, i;
    $('wizard').classList.toggle('show-menu', W.menu && narrow());
    steps.innerHTML = '';
    for (i = 0; i < CH.length; i++) (function (k) {
      var meta = stepMeta(k);
      steps.appendChild(el('li', null, el('button', { type: 'button', class: 'wiz-item', id: 'wizStep' + k, 'aria-current': k === W.step && !(W.menu && narrow()) ? 'step' : null, onclick: function () { W.menu = false; W.go(k); } },
        el('span', { class: 'no', text: k < 6 ? String(k + 1) : '{ }' }), el('span', { class: 'tt', text: t(TITLES[k]) }),
        meta === 'ok' ? el('span', { class: 'meta ok', title: t('w_doneShort') }, el('span', { class: 'sr', text: t('w_doneShort') })) : el('span', { class: 'meta', text: meta }),
        el('span', { class: 'chev', 'aria-hidden': 'true' }))));
    })(i);
    body.className = 'card wiz-body'; body.innerHTML = '';
    body.appendChild(el('h3', { text: (W.step < 6 ? (W.step + 1) + ' · ' : '') + t(TITLES[W.step]) }));
    if (W.step < 6) body.appendChild(el('div', { class: 'wiz-kind', text: W.step < 2 ? t('w_req') : t('w_opt') }));
    CH[W.step](s, body);
    $('wizBack').disabled = W.step === 0;
    $('wizNext').textContent = W.step >= 5 ? t('w_finish') : t('w_next');
  };
  W.go = function (k) { sortRows(A.state); W.step = Math.max(0, Math.min(CH.length - 1, k)); W.seen[W.step] = true; W.render(); window.scrollTo(0, 0); };
  function wizBtn() { var b = $('btnWizard'), k = W.open ? 'analysis' : 'wizard'; b.setAttribute('data-i18n', k); b.textContent = t(k); } // "Analyse" leads back
  W.show = function (k) {
    W.open = true; if (k != null) W.step = k; wizBtn(); W.menu = narrow(); W.seen[W.step] = true; // phones start on the chapter list
    if (A.runSheet) A.runSheet.hide();
    $('app').classList.add('wiz'); $('wizard').classList.remove('hide');
    W.render(); window.scrollTo(0, 0);
  };
  W.hide = function () {
    W.open = false; wizBtn(); $('app').classList.remove('wiz'); $('wizard').classList.add('hide');
    if (A.busy && A.runSheet) A.runSheet.show();
    A.renderSide(); A.fillSelects(); A.renderAll(); A.resizeCharts();
  };
  W.finish = function () { // "Proceed to future projection"
    sortRows(A.state); A.state.wizDone = true; A.save();
    W.hide(); window.scrollTo(0, 0); // no calculation here: the analysis offers "Optimieren"
  };
  var armed = null;
  function reset() { // two taps: there is no confirm dialog inside the viewer
    var b = $('wizReset');
    if (!armed) { b.textContent = t('w_reset') + '?'; b.classList.add('armed'); armed = setTimeout(function () { armed = null; b.textContent = t('w_reset'); b.classList.remove('armed'); }, 4000); return; }
    clearTimeout(armed); armed = null; b.textContent = t('w_reset'); b.classList.remove('armed');
    A.state = A.blankState(A.lang);
    A.view = null; A.save(); A.fillSelects(); A.markStale(); W.step = 0; W.seen = {}; W.render();
  }
  $('wizBack').onclick = function () { W.go(W.step - 1); };
  $('wizNext').onclick = function () { if (W.step >= 5) W.finish(); else W.go(W.step + 1); };
  $('wizToMenu').onclick = function () { W.menu = true; W.render(); window.scrollTo(0, 0); };
  $('wizExample').onclick = function () { // fill the wizard with the demo scenario; nothing is calculated until the analysis is opened
    var keep = A.lang; A.state = A.normalize(LP.presets.demo()); A.state.lang = keep;
    A.save(); A.fillSelects(); A.renderSide(); A.markStale(); W.seen = {}; W.step = 0; W.menu = narrow(); W.render(); A.toast(t('w_exampleLoaded'));
  };
  $('wizReset').onclick = reset;
  $('btnWizard').onclick = function () { if (W.open) W.finish(); else W.show(); };
})();
