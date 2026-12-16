// A browser-side smoke test of the bank editor, called by check.mjs. Uses only made-up data.
// Pass the function itself to page.evaluate (no dependencies inside the function). Real key presses and taps are not
// possible from inside the page; the tests check what makes them work: a value edit leaves the editor's elements in
// place (so the focus and a pending click survive), and a structural edit gives the focus back to the same control.
export async function bankEditorSmoke() {
  const A = LP.app, $ = (id) => document.getElementById(id), results = [], orig = JSON.parse(JSON.stringify(A.state)), lang = A.lang;
  const wasWizard = A.wizard.open, wizStep = A.wizard.step, confirm = window.confirm, folds = A.bankFolds, toasts = $('toasts').children.length;
  const check = (name, ok) => { results.push({ name, ok: !!ok }); };
  const ed = (host) => $(host + '-bank-editor');
  const k = (host, key) => [...ed(host).querySelectorAll('[data-bim-k]')].find((n) => n.getAttribute('data-bim-k') === key);
  const type = (inp, v) => { inp.focus(); inp.value = v; inp.dispatchEvent(new Event('change', { bubbles: true })); };
  const tick = () => new Promise((r) => setTimeout(r, 30)); // fold titles follow a value edit a moment later
  const pick = (sel, v) => { sel.focus(); sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); };
  const plan = () => ({
    v: 1, wizDone: true, startDate: '2030-01-01', horizon: 36, giro: 200000, tg: 0, tgRate: 0, need: 2000, lead: 0, denom: 100, buffer: 0,
    bankCap: { on: true, cap: 50000 },
    banks: [{ id: 'tb-n', name: 'Nordbank Test' }, { id: 'tb-s', name: 'Südbank Test', cap: 30000 }],
    products: [
      { id: 'tp-1', bankId: 'tb-n', label: 'Flex', term: 12, rate: 3, min: 0, max: 0, conv: 'simple', on: true },
      { id: 'tp-2', bankId: 'tb-n', label: 'Plus', term: 12, rate: 3.2, min: 0, max: 0, conv: 'simple', on: true },
      { id: 'tp-3', bankId: 'tb-s', label: '', term: 24, rate: 3.4, min: 0, max: 0, conv: 'simple', on: true },
    ],
    existing: [], streams: [], oneoffs: [], pins: [{ id: 'tn-1', month: '2030-03', productId: 'tp-2', amount: 5000 }],
  });
  const panel = (open) => {
    if (A.wizard.open) A.wizard.hide();
    A.applyState(plan()); A.state.wizDone = true;
    A.bankFolds = { drawer: Object.assign(Object.create(null), open || {}) }; A.renderSide();
    document.querySelectorAll('#sideBody > details.grp').forEach((d) => { d.open = d.id === 'grp-banks' || d.id === 'grp-pins' || d.id === 'grp-tax'; });
  };
  try {
    $('langEn').click(); window.confirm = () => true;
    for (const host of ['drawer', 'wizard']) {
      const open = { 'b:tb-n': true, 'p:tp-1': true, 'b:tb-s': true };
      panel(open); if (host === 'wizard') { A.bankFolds.wizard = Object.assign(Object.create(null), open); A.wizard.show(3); }
      // a value edit stores the value, keeps the element and the focus, and updates the fold title
      let inp = k(host, 'p:tp-1:rate'); type(inp, '3,6'); await tick();
      check(host + ': a rate edit is stored', A.state.products.find((p) => p.id === 'tp-1').rate === 3.6);
      check(host + ': a rate edit keeps the field and its focus', inp.isConnected && document.activeElement === inp);
      check(host + ': the product title shows the new rate', k(host, 'S:p:tp-1').textContent.includes('3,60 %'));
      inp = k(host, 'b:tb-n:name'); const add = k(host, 'b:tb-n:addProduct'), n0 = A.state.products.length;
      type(inp, 'Nordbank Neu'); await tick();
      check(host + ': a bank rename keeps the field and its focus', inp.isConnected && document.activeElement === inp && A.state.banks.find((b) => b.id === 'tb-n').name === 'Nordbank Neu');
      check(host + ': the bank title shows the new name and counts the products', k(host, 'S:b:tb-n').textContent.startsWith('Nordbank Neu · 2 products'));
      check(host + ': "Add product" is still in place after the edit, so the next click lands', add.isConnected);
      add.focus(); add.click();
      check(host + ': "Add product" after an edit adds the product', A.state.products.length === n0 + 1);
      check(host + ': after "Add product" the focus is back on "Add product"', document.activeElement && document.activeElement.getAttribute('data-bim-k') === 'b:tb-n:addProduct');
      // move a product; a pinned one stays
      pick(k(host, 'p:tp-1:bank'), 'tb-s');
      const moved = k(host, 'S:p:tp-1');
      check(host + ': a product moves to another bank', A.state.products.find((p) => p.id === 'tp-1').bankId === 'tb-s' && A.state.products.find((p) => p.id === 'tp-1').bank === 'Südbank Test');
      check(host + ': the moved product stays open under its new bank', moved && moved.parentElement.open && moved.parentElement.parentElement.closest('details').getAttribute('data-bim-key') === 'b:tb-s');
      check(host + ': the focus follows the moved product', document.activeElement === k(host, 'p:tp-1:bank'));
      A.bankFolds[host]['p:tp-2'] = true; if (host === 'wizard') A.wizard.render(); else A.renderSide();
      const pinnedSel = k(host, 'p:tp-2:bank'), pinnedFold = k(host, 'S:p:tp-2').parentElement;
      check(host + ': a pinned product cannot move, and the fold says why', pinnedSel.disabled && pinnedFold.textContent.includes(LP.app.t('bim_productStays')));
      check(host + ': a pinned product cannot be removed, and the fold says why', k(host, 'p:tp-2:remove').disabled && pinnedFold.textContent.includes(LP.app.t('bim_productReferenced')));
      pick(pinnedSel, 'tb-s');
      check(host + ': a pinned product stays with its bank', A.state.products.find((p) => p.id === 'tp-2').bankId === 'tb-n');
      // a bank's own limit refuses a negative number and keeps the old value; 0 is a valid limit
      inp = k(host, 'b:tb-s:cap'); type(inp, '-5000');
      check(host + ': a negative bank limit is refused and flagged', A.state.banks.find((b) => b.id === 'tb-s').cap === 30000 && inp.getAttribute('aria-invalid') === 'true');
      type(inp, '0');
      check(host + ': a typed 0 is a valid bank limit', A.state.banks.find((b) => b.id === 'tb-s').cap === 0 && !inp.hasAttribute('aria-invalid'));
      if (host === 'wizard') {
        inp = $('wBankCap'); type(inp, '−5000');
        check('wizard: a negative global limit is refused and flagged', A.state.bankCap.cap === 50000 && inp.getAttribute('aria-invalid') === 'true');
        type(inp, '45.000'); await tick();
        check('wizard: the global limit keeps its field and focus, and the bank titles follow', A.state.bankCap.cap === 45000 && inp.isConnected && document.activeElement === inp && k('wizard', 'S:b:tb-n').textContent.includes('45.000'));
        A.wizard.hide();
      }
    }
    // the global limit in the panel
    panel();
    let cap = $('in-cap'); cap.value = '-5000'; cap.dispatchEvent(new Event('change'));
    check('panel: a negative global limit is refused and flagged', A.state.bankCap.cap === 50000 && cap.getAttribute('aria-invalid') === 'true');
    type(cap, '40.000'); await tick();
    check('panel: the global limit keeps its field and focus, and the bank titles follow', A.state.bankCap.cap === 40000 && cap.isConnected && document.activeElement === cap && k('drawer', 'S:b:tb-n').textContent.includes('40.000'));
    const on = $('in-capon'); on.focus(); on.click(); await tick();
    check('panel: the limit switch keeps its focus, and the bank titles follow', !A.state.bankCap.on && on.isConnected && document.activeElement === on && k('drawer', 'S:b:tb-n').textContent.includes(LP.app.t('bim_uncapped')));
    // the pin selector names a product by bank and product name
    const opts = [...$('n0-prod').options].map((o) => o.textContent);
    check('pin selector shows "bank · product name"', opts.some((t) => t.startsWith('Nordbank Test · Flex · ')) && opts.some((t) => t.startsWith('Nordbank Test · Plus · ')) && opts.some((t) => t.startsWith('Südbank Test · 24 ')));
    A.bankFolds.drawer['p:tp-1'] = true; A.renderSide();
    type(k('drawer', 'p:tp-1:label'), 'Flex Neu');
    check('pin selector follows a renamed product', [...$('n0-prod').options].find((o) => o.value === 'tp-1').textContent.startsWith('Nordbank Test · Flex Neu · '));
    // the calculation input carries the product name
    const P = LP.core.prepare(A.state), pp = P.products.find((p) => p.id === 'tp-2');
    check('prepared products carry the product name', pp && pp.label === 'Plus' && pp.bank === 'Nordbank Test');
    // restoring a parked offer whose id is taken keeps both
    const st = plan(); st.stash = { offers: [{ id: 'tp-1', bank: 'Altbank Test', label: 'Alt', term: 6, rate: 2, min: 0, max: 0, conv: 'simple', on: true }] };
    A.applyState(st); A.wizard.show(3);
    const restore = [...document.querySelectorAll('#wizBody button')].find((b) => b.textContent === LP.app.t('bim_restoreOffers'));
    if (restore) restore.click();
    const ids = A.state.products.map((p) => p.id);
    check('restoring a parked offer with a taken id keeps both', !!restore && A.state.products.length === 4 && new Set(ids).size === 4 && A.state.products.some((p) => p.label === 'Alt') && A.state.products.find((p) => p.id === 'tp-1').label === 'Flex');
    A.wizard.hide();
    // a bank's route and protection group: in a sub-fold that opens by itself when a value is set; values the
    // calculations refuse (days outside 0 to 365, a reference bank that leads back, a negative group limit) are refused at the field
    const flagged = (inp) => inp.getAttribute('aria-invalid') === 'true' && !!$(inp.id + '-err');
    const routes = plan(); routes.banks[0].outgoingDays = 2; routes.banks[0].referenceBankId = 'tb-s'; routes.giroBankId = 'tb-s';
    if (A.wizard.open) A.wizard.hide(); A.applyState(routes); A.state.wizDone = true; A.bankFolds = { drawer: Object.create(null) }; A.renderSide();
    check('panel: the route sub-fold is open where a value is set and closed elsewhere', k('drawer', 'S:b:tb-n:more').parentElement.open && !k('drawer', 'S:b:tb-s:more').parentElement.open);
    let days = k('drawer', 'b:tb-n:outgoing'); type(days, '400');
    check('panel: 400 transfer days are refused and the old value kept', A.state.banks.find((b) => b.id === 'tb-n').outgoingDays === 2 && flagged(days));
    type(days, '3'); check('panel: 3 transfer days are stored and the message goes', A.state.banks.find((b) => b.id === 'tb-n').outgoingDays === 3 && !$(days.id + '-err'));
    A.bankFolds.drawer['b:tb-s'] = A.bankFolds.drawer['b:tb-s:more'] = true; A.renderSide();
    const ref = k('drawer', 'b:tb-s:reference');
    check('panel: a bank whose money would come back is not offered as reference bank', ![...ref.options].some((o) => o.value === 'tb-n'));
    ref.appendChild(new Option('x', 'tb-n')); pick(ref, 'tb-n'); await tick(); // as from a list drawn before the other bank changed
    check('panel: a reference-bank loop is refused', !A.state.banks.find((b) => b.id === 'tb-s').referenceBankId && flagged(ref));
    type(k('drawer', 'b:tb-n:group'), 'Gruppe'); await tick(); type(k('drawer', 'b:tb-n:groupcap'), '70.000'); await tick();
    type(k('drawer', 'b:tb-s:group'), 'Gruppe'); await tick();
    check('panel: a bank joining a group takes the group limit', A.state.banks.every((b) => b.groupId === 'Gruppe' && b.groupCap === 70000));
    const gcap = k('drawer', 'b:tb-s:groupcap'); type(gcap, '-1');
    check('panel: a negative group limit is refused', A.state.banks.every((b) => b.groupCap === 70000) && flagged(gcap));
    check('panel: the current-account bank and a reference bank cannot be removed', k('drawer', 'b:tb-s:remove').disabled);
    let prep = true; try { LP.core.prepare(A.state); } catch (e) { prep = e.message; }
    check('panel: the edited routes and groups are accepted by the calculation', prep === true);
    // without a named bank, holdings point to "Banks & products"
    A.applyState(A.blankState('en')); A.state.wizDone = true; A.renderSide();
    check('holdings without a bank point to "Banks & products"', $('grp-exist').textContent.includes(LP.app.t('bim_noBankYet', { ch: LP.app.t('bim_banksProducts') })));
  } catch (e) { results.push({ name: String(e.message || e), ok: false }); }
  finally {
    window.confirm = confirm; if (A.wizard.open) A.wizard.hide();
    A.applyState(orig); A.state.wizDone = orig.wizDone; A.bankFolds = folds;
    $(lang === 'en' ? 'langEn' : 'langDe').click();
    if (wasWizard) A.wizard.show(wizStep); else { A.wizard.step = wizStep; A.renderSide(); }
    while ($('toasts').children.length > toasts) $('toasts').lastChild.remove();
    A.markStale();
  }
  return results;
}
