/* ===== views/actions.js: action list (what to do, and when) ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, V = LP.views, C = LP.core, $ = A.$, el = A.el, t = A.t, esc = A.esc;
  var trancheDates = V.trancheDates, trancheTotals = V.trancheTotals; // ladder.js
  var trancheBank = V.trancheBank; // shared.js

  /* An account of a FIFORev plan in words (views/fiforev-result.js gives references, so that a change of language needs no
     new calculation): the bank, "· Tagesgeld" for its overnight account, "· product · term" for a new deposit; the current
     account the engine adds when no bank holds it is "Girokonto". Without a reference, the engine's own text. */
  function freAccount(ref, fallback) {
    if (!ref) return fallback == null || fallback === '' ? '–' : String(fallback);
    var bank = ref.bank == null ? t('fre_nameGiro') : ref.bank;
    if (ref.savings) return ref.bank == null ? t('fre_nameSavings') : V.depName(bank, t('fre_nameSavings'));
    if (ref.product) return V.depName(bank, ref.product.label) + (ref.product.term ? ' · ' + ref.product.term + ' ' + t('months_short') : '');
    return bank;
  }
  V.freAccount = freAccount;

  function buildActions(v) {
    var P = v.P, sim = v.sim, out = [];
    if (v.engine === 'fifo') return v.plannedActions.map(function (r) { // FIFORev: dated instructions; from/to keep the engine's own words for the JSON export
      var d = C.parseISO(r[0]), type = r[1] === 'placement' ? 'place' : r[1] === 'maturity' ? 'mat' : r[1] === 'top up funds' ? 'top-up' : r[1], meta = r[7] || {};
      var from = freAccount(meta.fromRef, r[2]), to = meta.external ? t('fre_outside') : freAccount(meta.toRef, r[3]), via = (meta.viaRefs || []).map(function (x) { return freAccount(x); }).join(' → ');
      if (via && !meta.external) to = t('fre_via', { p: to, v: via });
      return Object.assign({ type: type, action: r[1], sort: d, when: A.dateStr(d, false), date: r[0], amount: r[4], rate: r[5] == null ? null : r[5] / 100, product: to, bank: from, from: r[2], to: r[3], due: '', locked: r[6] }, meta,
        { text: t('fre_action_' + type) + ' ' + A.eur2(r[4]) + ' · ' + from + (to !== '–' ? ' → ' + to : '') });
    });
    sim.tranches.forEach(function (tr) {
      var d = trancheDates(P, tr), tot = trancheTotals(tr);
      if (tr.kind !== 'existing') {
        var label = String((P.products[tr.k] || {}).label || '').trim(), name = trancheBank(P, tr); // name: bank and product name, for the sentences
        var prod = t('fg') + ' ' + tr.term + ' ' + t('months_short') + (label ? ' · ' + label : ''); // the table's Product column, beside its Bank column
        var kind = t('fg') + ' ' + tr.term + ' ' + t('months_short');
        out.push({ type: 'place', sort: d.order, pinned: tr.pinned, when: d.now ? t('a_now', { d: A.dateStr(d.order, true) }) : t('a_until', { d: A.dateStr(d.order, true) }),
          text: t('a_place', { a: A.eur(tr.amount), L: tr.term, b: name || '–', r: A.pct(tr.rate * 100), d: A.dateStr(d.due) }),
          amount: tr.amount, product: prod, bank: tr.bank, rate: tr.rate, due: A.dateStr(d.due) });
        if (tr.due < P.H) { var pay = tr.conv === 'annual' ? tr.amount * (1 + tr.rate * (tr.term - 12 * Math.floor((tr.term - 1) / 12)) / 12) : tot.payout;
          out.push({ type: 'mat', sort: d.due, when: A.dateStr(d.due, true), text: t('a_mature', { p: kind + ' (' + (name || '–') + ')', a: A.eur2(pay) }), amount: pay, product: prod, bank: tr.bank, rate: tr.rate, due: '' }); }
      } else if (tr.due < P.H && d.due) out.push({ type: 'mat', sort: d.due, when: A.dateStr(d.due, true), text: t('a_matEx', { l: tr.label || t('d_existing'), b: tr.bank || '–', a: A.eur2(tr.final==null?tot.payout:tr.final) }),
        amount: tr.final==null?tot.payout:tr.final, product: tr.label && tr.label !== tr.bank ? tr.label : t('seriesEx'), bank: tr.bank, rate: tr.rate, due: '' });
    });
    out.sort(function (a, b) { return C.cmpDate(a.sort, b.sort) || (a.type === 'mat' ? -1 : 1); });
    return out;
  }
  function renderActions() {
    var v = A.view, box = $('acts'), st = $('actStanding'); box.innerHTML = ''; st.innerHTML = '';
    if (!v) { st.classList.add('hide'); box.appendChild(el('div', { class: 'empty', text: A.lastError ? t('v_hint') : A.busy ? V.busyText() : t('k_notRun') })); return; }
    st.classList.remove('hide');
    var P = v.P, prev = C.ymOf(P.idx0 - 1), d0 = C.penultimateBusinessDay(prev.y, prev.m), mi = 0;
    if (C.cmpDate(d0, P.start) < 0) { var cur = C.ymOf(P.idx0); d0 = C.penultimateBusinessDay(cur.y, cur.m); mi = Math.min(1, P.H - 1); }
    st.innerHTML = A.term('t1', 'T+1') + ' · ' + esc(t('a_standing', { d: A.dateStr(d0, true), a: A.eur(P.outflow[mi]) }));
    if(v.engine==='fifo')st.textContent=t('fre_actionNote');
    // one table, grouped by date: a header row per date with its sums, then one row per action in fixed columns
    var groups = [], g = null, showMat = $('actShowMat').checked;
    buildActions(v).forEach(function (a) {
      if (a.type === 'mat' && !showMat) return;
      if (!g || g.when !== a.when) { g = { when: a.when, items: [] }; groups.push(g); }
      g.items.push(a);
    });
    if (!groups.length) { box.appendChild(el('div', { class: 'empty', text: t('a_none') })); return; }
    var cols = [['c_type', 'l'], ['c_amount', ''], ['c_product', 'l'], ['c_bank', 'l'], ['c_rate', ''], ['c_due', '']];
    if(v.engine==='fifo'){cols[2]=['fre_from','l'];cols[3]=['fre_to','l'];cols[5]=['fre_locked',''];}
    var tbl = el('table', { class: 'tbl acts-tbl' }), body = el('tbody');
    tbl.appendChild(el('thead', null, el('tr', null, cols.map(function (c,i) { return el('th', { class: c[1], scope: 'col', text: t(c[0]) }); }))));
    groups.forEach(function (gr) {
      var sp = 0, sm = 0, np=0, nm=0; gr.items.forEach(function (a) { if (a.type === 'place') {sp += a.amount;np++;} else if(a.type==='mat') {sm += a.amount;nm++;} });
      var sum = [(v.engine!=='fifo'?sp:np>1) ? t('sum_place', { a: v.engine==='fifo'?A.eur2(sp):A.eur(sp) }) : '', (v.engine!=='fifo'?sm:nm>1) ? t('sum_mat', { a: v.engine==='fifo'?A.eur2(sm):A.eur(sm) }) : ''].filter(Boolean).join(' · ');
      body.appendChild(el('tr', { class: 'grp' }, el('td', { colspan: cols.length }, el('span', { class: 'grp-when', text: gr.when }), el('span', { class: 'grp-sum', text: sum }))));
      gr.items.forEach(function (a) {
        var mat = a.type === 'mat', fifo=v.engine==='fifo';
        body.appendChild(el('tr', { class: a.type },
          el('td', { class: 'l', 'data-l': t('c_type') }, el('span', { class: 'tag', text: fifo?t('fre_action_'+a.type):mat ? t('t_mature') : t('t_place') }), a.pinned ? el('span', { class: 'tag', text: t('t_pinned') }) : null),
          el('td', { class: 'amt', 'data-l': t('c_amount'), text: v.engine==='fifo'||mat ? A.eur2(a.amount) : A.eur(a.amount) }),
          el('td', { class: 'l', 'data-l': fifo?t('fre_from'):t('c_product'), text: fifo?a.bank:a.product }),
          el('td', { class: 'l', 'data-l': fifo?t('fre_to'):t('c_bank'), text: fifo?a.product:a.bank || '–' }),
          el('td', { 'data-l': t('c_rate'), text: a.rate ? A.pct(a.rate * 100) : '–' }),
          el('td', { 'data-l': fifo?t('fre_locked'):t('c_due'), text: v.engine==='fifo'?A.eur2(a.locked):a.due || '–' })));
      });
    });
    tbl.appendChild(body); box.appendChild(tbl);
  }

  A.renderActions = renderActions; A.buildActions = buildActions;

  V.buildActions = buildActions; V.renderActions = renderActions;
})();
