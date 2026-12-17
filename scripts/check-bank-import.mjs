// A browser-side regression check for files coming in, called by check.mjs. Uses only made-up data.
// Pass the function itself to page.evaluate (no dependencies outside it). It goes through the Export / Import menu
// as a reader would, answers the confirmations itself, and returns [{ name, ok }]. The state, the language,
// window.confirm and the dialogs are put back as they were.
export async function bankImportSmoke() {
  const A = LP.app, $ = (id) => document.getElementById(id), results = [];
  const orig = JSON.parse(JSON.stringify(A.state)), lang = A.lang, confirm = window.confirm;
  const store = 'liquiditaetsplaner:' + A.docId, toastsBefore = new Set($('toasts').children);
  const check = (name, ok) => { results.push({ name, ok: !!ok }); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  let asked = [];
  const answer = (yes) => { asked = []; window.confirm = (m) => { asked.push(String(m)); return yes; }; };
  const menu = (id) => { if (!$('menuExport').classList.contains('open')) $('btnMenu').click(); $(id).click(); };
  const close = () => { if ($('modal').classList.contains('open')) $('modalClose').click(); };
  const lastError = () => { const e = Array.from($('toasts').querySelectorAll('.toast.err')).filter((n) => !toastsBefore.has(n)); return e.length ? e[e.length - 1].textContent : ''; };
  const clearToasts = () => { Array.from($('toasts').children).forEach((n) => { if (!toastsBefore.has(n)) n.remove(); }); };
  const autosave = () => { try { return localStorage.getItem(store); } catch (e) { return null; } };
  // import a text through a menu entry; returns whether the state and the autosave stayed as they were, and the message
  async function via(id, obj, yes = true) {
    await wait(400); clearToasts(); answer(yes); // a pending autosave lands first
    const before = JSON.stringify(A.state), saved = autosave();
    menu(id); $('modalText').value = typeof obj === 'string' ? obj : JSON.stringify(obj); $('modalApply').click();
    const open = $('modal').classList.contains('open'); close();
    await wait(400);
    return { same: JSON.stringify(A.state) === before, savedSame: autosave() === saved, msg: lastError(), open, asked: asked.slice() };
  }
  const noIds = (s) => !/zz-|bank-\d|legacy-bank|Cannot read|is not a function|undefined|\[object/.test(s);
  // a made-up plan: Alpha Bank has two offers, Beta Bank only a holding, Solo Bank one offer and nothing else
  const plan = {
    v: 1, startDate: '2026-01-05', horizon: 60, giro: 20000, tg: 0, tgRate: 0, need: 500, presetId: 'custom',
    banks: [{ id: 'zz-a', name: 'Alpha Bank' }, { id: 'zz-b', name: 'Beta Bank' }, { id: 'zz-s', name: 'Solo Bank' }],
    products: [
      { id: 'zz-p1', bankId: 'zz-a', label: 'Festzins', term: 12, rate: 3, min: 0, max: 0, conv: 'simple', on: true },
      { id: 'zz-p2', bankId: 'zz-a', term: 24, rate: 3.2, min: 0, max: 0, conv: 'simple', on: true },
      { id: 'zz-p3', bankId: 'zz-s', term: 6, rate: 2.5, min: 0, max: 0, conv: 'simple', on: true }],
    existing: [{ id: 'zz-e1', bankId: 'zz-b', label: 'Altvertrag', type: 'festgeld', amount: 5000, rate: 2, maturity: '2027-06-15' }],
    pins: [{ id: 'zz-n1', month: '2026-03', productId: 'zz-p1', amount: 1000 }], streams: [], oneoffs: [], rateEvents: [], stash: {}, sec: {}
  };
  const rates = (products) => ({ tgRate: 9, tgBank: 'Somewhere', products });
  const row = (id, bank, term, rate) => ({ id, term, rate, bank, min: 0, max: 0, conv: 'simple', on: true });
  try {
    A.wizard.hide();
    A.applyState(clone(plan)); A.state.wizDone = true;

    // refused imports change nothing and say why in the reader's language, without internal ids
    const orphan = { format: 'liquiplan-bank-catalogue', version: 1, banks: [{ id: 'zz-a', name: 'Alpha Bank' }], products: [{ id: 'zz-p1', bankId: 'zz-a', term: 12, rate: 3, min: 0, max: 0, conv: 'simple', on: true }] };
    $('langDe').click();
    let r = await via('btnBankReplace', orphan);
    check('refused import (de): state and autosave untouched', r.same && r.savedSame && r.open);
    check('refused import (de): German message naming the holding', r.msg.startsWith('Import abgelehnt:') && r.msg.includes('Altvertrag') && r.msg.includes('Beta Bank') && noIds(r.msg));
    $('langEn').click();
    r = await via('btnBankReplace', orphan);
    check('refused import (en): English message naming the holding', r.same && r.savedSame && r.msg.startsWith('Import rejected:') && r.msg.includes('Altvertrag') && noIds(r.msg));
    const holdings = { format: 'liquiplan-holdings', version: 1, banks: [{ id: 'zz-c', name: 'Gamma Bank' }], giro: 1, tg: 0, tgRate: 0, tgBankId: null, weekly: { on: false, nextDate: '' }, parkedWeekly: null,
      existing: [{ id: 'zz-e9', bankId: 'zz-c', label: 'Neu', type: 'festgeld', amount: 100, rate: 1, maturity: '2027-01-15' }], parkedDeposits: [] };
    r = await via('btnHoldingsImport', holdings);
    check('holdings before their banks: refused, says to import the banks first', r.same && r.savedSame && /Import the banks first/.test(r.msg) && r.msg.includes('Gamma Bank') && noIds(r.msg));
    $('langDe').click();
    r = await via('btnHoldingsImport', holdings);
    check('holdings before their banks (de): says to import the banks first', r.same && /zuerst die Banken importieren/.test(r.msg) && noIds(r.msg));
    r = await via('btnImJson', holdings);
    check('a holdings file sent to the complete-plan import: refused without a question, the message names the holdings import', r.same && r.savedSame && r.asked.length === 0 && r.msg.includes(LP.i18n.de.bim_holdImport));
    r = await via('btnImJson', orphan);
    check('a bank file sent to the complete-plan import: the message names both bank imports', r.same && r.asked.length === 0 && r.msg.includes(LP.i18n.de.bim_importMerge) && r.msg.includes(LP.i18n.de.bim_importReplace));
    const pinGone = { format: 'liquiplan-bank-catalogue', version: 1, banks: plan.banks, products: [{ id: 'zz-p2', bankId: 'zz-a', term: 24, rate: 3, min: 0, max: 0, conv: 'simple', on: true }] };
    r = await via('btnBankReplace', pinGone);
    check('a pinned placement is named by month and product', r.same && /März 2026/.test(r.msg) && r.msg.includes('Alpha Bank · Festzins · 12 Monate') && noIds(r.msg));
    r = await via('btnBankMerge', { format: 'liquiplan-bank-catalogue', version: 1, banks: [{ id: 'zz-a', name: 'Alpha Bank' }], products: [{ id: 'zz-x', bankId: 'zz-a', term: 0.5, rate: 3 }] });
    check('a term that is not a whole number of months is refused', r.same && r.msg.includes('240') && noIds(r.msg));
    r = await via('btnHoldingsImport', { ...clone(holdings), banks: [{ id: 'zz-b', name: 'Beta Bank' }], existing: [{ id: 'zz-e1', bankId: 'zz-b', label: { x: 1 }, type: 'festgeld', amount: 5000, rate: 2, maturity: '2027-06-15' }] });
    check('a holding whose label is not text is refused', r.same && r.msg.startsWith('Import abgelehnt:') && noIds(r.msg));
    r = await via('btnImJson', '{"products": [');
    check('text that is not JSON keeps its own message', r.same && r.msg.startsWith('Das JSON konnte nicht gelesen werden'));

    // the plan's rule (LP.core.checkPlan): a file with a value that neither method could calculate with is refused by
    // every import, with a sentence that names the record and the field; nothing changes, nothing is asked. A file that
    // gets in can be prepared, adapted and accepted by FIFORev's engine.
    const full = { ...clone(plan), tg: 1000, tgRate: 1, nextCreditDate: '2026-12-31', payoutFrequency: 'QUARTERLY', withdrawalDays: 7, weekly: { on: true, nextDate: '2026-01-08' },
      stash: { offers: [{ id: 'zz-q1', bankId: 'zz-a', label: 'Parkzins', term: 6, rate: 2, min: 0, max: 0, conv: 'simple', on: true }] } };
    full.products[0].procDays = 3; full.products[1].conv = 'quarterly'; Object.assign(full.existing[0], { startDate: '2025-06-15', maturityValue: 5100, conv: 'annual', procDays: 2 });
    const calculable = () => { try { LP.core.prepare(clone(A.state)); LP.fifoRevAdapter.adapt(clone(A.state), { deferEngineValidation: true }); LP.fifoRevAdapter.adapt(clone(A.state)); return true; } catch (e) { return false; } };
    r = await via('btnImJson', clone(full));
    check('the plan rule: a complete plan with every new field valid is imported and both methods can calculate it', !r.same && !r.msg && A.state.withdrawalDays === 7 && A.state.existing[0].startDate === '2025-06-15' && calculable());
    const fixed = clone(A.state), holdFile = LP.core.holdingsJSON(A.state), bankFile = LP.core.bankCatalogue(A.state);
    const HOLD = 'Altvertrag · Beta Bank', PROD = 'Alpha Bank · Festzins · 12 Monate';
    const PLAN_BAD = [
      ['opening after maturity (tester: openAfterMat)', (f) => { f.existing[0].startDate = '2028-01-01'; }, ['Vertragsbeginn', HOLD, '15.06.2027']],
      ['opening after the start date (tester: openAfterStart)', (f) => { f.existing[0].startDate = '2026-02-01'; }, ['Vertragsbeginn', HOLD, 'Startdatum', '05.01.2026']],
      ['opening that is not a day', (f) => { f.existing[0].startDate = '2025-02-30'; }, ['Vertragsbeginn', HOLD, 'kein gültiger Tag']],
      ['product processing days 1.5 (tester: proc15)', (f) => { f.products[0].procDays = 1.5; }, ['Banktage', PROD, '0 bis 365']],
      ['product processing days -2', (f) => { f.products[0].procDays = -2; }, ['Banktage', PROD, '0 bis 365']],
      ['parked offer processing days 400', (f) => { f.stash.offers[0].procDays = 400; }, ['Banktage', 'Alpha Bank · Parkzins · 6 Monate']],
      ['product convention monthly', (f) => { f.products[0].conv = 'monthly'; }, ['Zinskonvention', PROD, '„thesaurierend, vierteljährlich“']],
      ['holding processing days 400 (tester: hproc400)', (f) => { f.existing[0].procDays = 400; }, ['Banktage', HOLD, '0 bis 365']],
      ['holding convention monthly', (f) => { f.existing[0].conv = 'monthly'; }, ['Zinskonvention', HOLD]],
      ['final payout -1', (f) => { f.existing[0].maturityValue = -1; }, ['Endauszahlung', HOLD, 'ab 0 €']],
      ['notice days 1000 (tester: notice1000)', (f) => { f.withdrawalDays = 1000; }, ['Kündigungsfrist', '0 bis 365']],
      ['next credit on 30 February', (f) => { f.nextCreditDate = '2027-02-30'; }, ['nächsten Zinsgutschrift']],
      ['credit frequency WEEKLY', (f) => { f.payoutFrequency = 'WEEKLY'; }, ['Zinsintervall', '„Vierteljährlich“']],
      ['weekly access date as words', (f) => { f.weekly.nextDate = 'Donnerstag'; }, ['Zugriffstag']],
      ['balance date after the start date', (f) => { f.balanceAsOfDate = '2026-02-01'; }, ['balanceAsOfDate', '05.01.2026']],
    ];
    for (const [name, mut, words] of PLAN_BAD) {
      const f = clone(full); mut(f);
      r = await via('btnImJson', f);
      check('the plan rule, complete plan, ' + name + ': refused without a question, plan and autosave unchanged, the field named', r.same && r.savedSame && r.open && r.asked.length === 0 && r.msg.startsWith('Import abgelehnt:') && words.every((w) => r.msg.includes(w)) && noIds(r.msg) && JSON.stringify(A.state) === JSON.stringify(fixed));
    }
    const HOLD_BAD = [
      ['opening after maturity', (f) => { f.existing[0].startDate = '2028-01-01'; }, ['Vertragsbeginn', HOLD, '15.06.2027']],
      ['opening after the start date', (f) => { f.existing[0].startDate = '2026-02-01'; }, ['Vertragsbeginn', HOLD, '05.01.2026']],
      ['holding processing days 400', (f) => { f.existing[0].procDays = 400; }, ['Banktage', HOLD]],
      ['final payout -1', (f) => { f.existing[0].maturityValue = -1; }, ['Endauszahlung', HOLD]],
      ['holding convention monthly', (f) => { f.existing[0].conv = 'monthly'; }, ['Zinskonvention', HOLD]],
      ['notice days 3.5', (f) => { f.withdrawalDays = 3.5; }, ['Kündigungsfrist']],
      ['credit frequency WEEKLY', (f) => { f.payoutFrequency = 'WEEKLY'; }, ['Zinsintervall']],
      ['next credit on 30 February', (f) => { f.nextCreditDate = '2027-02-30'; }, ['nächsten Zinsgutschrift']],
      ['parked holding with processing days 1.5', (f) => { f.parkedDeposits = [{ ...clone(f.existing[0]), id: 'zz-e8', label: 'Geparkt', procDays: 1.5 }]; }, ['Banktage', 'Geparkt']],
    ];
    for (const [name, mut, words] of HOLD_BAD) {
      const f = clone(holdFile); mut(f);
      r = await via('btnHoldingsImport', f);
      check('the plan rule, holdings file, ' + name + ': refused before the question, plan and autosave unchanged, the field named', r.same && r.savedSame && r.open && r.asked.length === 0 && words.every((w) => r.msg.includes(w)) && noIds(r.msg));
    }
    for (const mode of ['btnBankMerge', 'btnBankReplace']) for (const [name, mut, words] of [
      ['processing days -2', (f) => { f.products[0].procDays = -2; }, ['Banktage', PROD, '0 bis 365']],
      ['convention monthly', (f) => { f.products[0].conv = 'monthly'; }, ['Zinskonvention', PROD]],
      ['parked offer processing days 1.5', (f) => { f.parkedProducts[0].procDays = 1.5; }, ['Banktage', 'Alpha Bank · Parkzins · 6 Monate']]]) {
      const f = clone(bankFile); mut(f);
      r = await via(mode, f);
      check('the plan rule, bank file (' + mode + '), ' + name + ': refused before any question, plan unchanged, the field named', r.same && r.savedSame && r.open && r.asked.length === 0 && words.every((w) => r.msg.includes(w)) && noIds(r.msg));
    }
    r = await via('btnHoldingsImport', clone(holdFile));
    check('the plan rule: the own holdings file comes back after one question and stays calculable', r.asked.length === 1 && !r.msg && !r.open && calculable());
    r = await via('btnBankReplace', clone(bankFile));
    check('the plan rule: the own bank file replaces all and stays calculable', !r.msg && !r.open && calculable());
    $('langEn').click();
    r = await via('btnImJson', { ...clone(full), withdrawalDays: 1000 });
    check('the plan rule (en): notice days named in English', r.same && r.msg.startsWith('Import rejected:') && r.msg.includes('withdrawal notice') && r.msg.includes('0 to 365'));
    r = await via('btnImJson', (() => { const f = clone(full); f.existing[0].startDate = '2028-01-01'; return f; })());
    check('the plan rule (en): the holding and its maturity named in English', r.same && r.msg.includes('contract opening') && r.msg.includes('Altvertrag') && r.msg.includes('15.06.2027'));
    // saved inputs: A.normalize (which loadState uses) refuses them with the same code, so they are set aside at the
    // start; the notice on the blank start then says why
    let code = ''; try { A.normalize({ ...clone(full), withdrawalDays: 1000 }); } catch (e) { code = e.code; }
    check('the plan rule: saved inputs with notice days 1000 are refused by A.normalize (and so set aside at the start)', code === 'noticeDays');
    const asideKey = store + ':unreadable:2000-01-01T00:00:00.000Z';
    try { localStorage.setItem(asideKey, JSON.stringify({ ...clone(full), withdrawalDays: 1000 })); } catch (e) { /* storage unavailable */ }
    A.syncAside();
    check('the plan rule: the notice of a set-aside copy says which field it could not read (en)', !$('asideNote').classList.contains('hide') && /^Reason: .*withdrawal notice/.test($('asideWhy').textContent));
    $('langDe').click();
    check('the plan rule: the notice of a set-aside copy says which field it could not read (de)', /^Grund: .*Kündigungsfrist/.test($('asideWhy').textContent));
    try { localStorage.removeItem(asideKey); } catch (e) { /* ignore */ }
    A.syncAside();
    A.applyState(clone(plan)); A.state.wizDone = true;

    // a complete plan that cannot be read or shown does not replace the plan, and says so plainly
    for (const [name, bad] of [['a product that is null', { ...clone(plan), products: [null] }], ['parked offers that are not a list', { ...clone(plan), stash: { offers: { a: 1 } } }], ['a parked holding that is null', { ...clone(plan), stash: { deposits: [null] } }], ['no products', { giro: 5 }]]) {
      r = await via('btnImJson', bad);
      check('complete plan with ' + name + ': plan kept, one clear message, nothing asked', r.same && r.savedSame && r.open && r.asked.length === 0 && r.msg.startsWith('Import abgelehnt:') && /Gesamtplan/.test(r.msg) && noIds(r.msg));
    }

    // a complete plan over a plan with data asks first (only once the file has been read); the blank start is not asked about
    const other = { ...clone(plan), giro: 777, banks: [{ id: 'zz-o', name: 'Omega Bank' }], products: [{ id: 'zz-o1', bankId: 'zz-o', term: 3, rate: 1, min: 0, max: 0, conv: 'simple', on: true }], existing: [], pins: [] };
    r = await via('btnImJson', other, false);
    check('complete plan over a plan with data: asks once, No changes nothing', r.same && r.savedSame && r.open && r.asked.length === 1 && /Gesamtplan/.test(r.asked[0]) && !r.msg);
    r = await via('btnImJson', { format: 'deposit-savings-planner', version: 1, input: { start: '2026-11-14', liquidity: 500 } }, false);
    check('a Deposit Planner file over a plan with data: asks too', r.same && r.open && r.asked.length === 1);
    r = await via('btnImJson', { state: other }, true);
    check('complete plan over a plan with data: Yes replaces it ({state} wrapper)', !r.same && !r.open && r.asked.length === 1 && A.state.giro === 777);
    A.applyState(A.blankState(A.lang));
    r = await via('btnImJson', clone(plan), false);
    check('complete plan over the blank start: imported without a question', !r.same && !r.open && r.asked.length === 0 && A.state.giro === 20000);
    A.applyState({ ...A.blankState(A.lang), buffer: 1500 });
    r = await via('btnImJson', clone(plan), false);
    check('complete plan over a plan with nothing but a changed setting: asks, No keeps the setting', r.same && r.open && r.asked.length === 1 && A.state.buffer === 1500);
    A.applyState({ ...A.blankState(A.lang), stash: { weekly: { tg: 4000, tgRate: 2 } } });
    r = await via('btnImJson', clone(plan), false);
    check('complete plan over a plan with nothing but a parked overnight balance: asks', r.same && r.open && r.asked.length === 1);
    A.applyState(clone(plan));

    // update / add asks only when it would overwrite a record that is already in the plan
    const cat = LP.core.bankCatalogue(A.state);
    r = await via('btnBankMerge', clone(cat), false);
    check('update / add with nothing changed: no question', r.asked.length === 0 && !r.msg && !r.open);
    const extra = { id: 'zz-new', bankId: 'zz-a', term: 3, rate: 1, min: 0, max: 0, conv: 'simple', on: true };
    r = await via('btnBankMerge', { ...clone(cat), products: [extra] }, false);
    check('update / add that only adds: no question, the product is there', r.asked.length === 0 && !r.msg && A.state.products.some((q) => q.id === 'zz-new'));
    const other2 = clone(cat); other2.products.find((q) => q.id === 'zz-p1').rate = 4.4; other2.banks.find((q) => q.id === 'zz-s').cap = 5000;
    r = await via('btnBankMerge', other2, false);
    check('update / add that overwrites: asks once and counts the records, No changes nothing', r.same && r.savedSame && r.open && r.asked.length === 1 && /Banken: 1/.test(r.asked[0]) && /Produkte: 1/.test(r.asked[0]));
    r = await via('btnBankMerge', other2, true);
    check('update / add that overwrites: Yes applies it', !r.same && !r.open && r.asked.length === 1 && A.state.products.find((q) => q.id === 'zz-p1').rate === 4.4 && A.state.banks.find((q) => q.id === 'zz-s').cap === 5000);
    A.applyState(clone(plan));

    // the predecessor's format: version 1 is read (even without offers or cash), a later version is refused by name
    r = await via('btnImJson', { format: 'deposit-savings-planner', version: 2, input: { start: '2026-12-01', products: [{ name: 'X', term: 12, rate: 3 }] } });
    check('deposit-savings-planner version 2 is refused, naming the version, without a question', r.same && r.savedSame && r.asked.length === 0 && /Version 2/.test(r.msg) && /Version 1/.test(r.msg));
    $('langEn').click();
    r = await via('btnImJson', { format: 'deposit-savings-planner', version: 2, input: { products: [] } });
    check('deposit-savings-planner version 2 (en): version named', r.same && /version 2/.test(r.msg) && /version 1/.test(r.msg));
    r = await via('btnImJson', { format: 'deposit-savings-planner', version: 1, input: { start: '2026-11-14', weeklyEnabled: true, weeklyBalance: 1234, weeklyRate: 2, deposits: [{ name: 'Delta Bank', maturity: '2027-02-15', sum: 3000 }] } });
    check('deposit-savings-planner version 1 without offers or cash is read', !r.same && !r.msg && r.asked.length === 1 && A.state.tg === 1234 && A.state.existing.length === 1 && A.state.products.length === 0);

    // a 1.5 rates file, in both modes, into a plan with a holding at a bank without offers (Beta Bank)
    for (const mode of ['merge', 'replace']) {
      A.applyState(clone(plan)); A.state.wizDone = true;
      r = await via(mode === 'merge' ? 'btnBankMerge' : 'btnBankReplace', rates([row('zz-p1', 'Alpha Bank', 12, 3.5), row('zz-p2', 'Alpha Bank', 24, 3.2), row('zz-p3', 'Solo Bank', 6, 2.5), { term: 9, rate: 2.9, bank: 'Alpha Bank', min: 0, max: 0, conv: 'simple', on: true }]));
      const s = A.state, added = s.products.find((p) => p.term === 9);
      check('1.5 rates file, ' + mode + ': imported after one confirmation', !r.msg && !r.open && r.asked.length === 1 && s.products.find((p) => p.id === 'zz-p1').rate === 3.5);
      check('1.5 rates file, ' + mode + ': holding, pin, overnight rate and banks kept', s.existing.length === 1 && s.existing[0].bankId === 'zz-b' && s.pins.length === 1 && s.tgRate === 0 && s.banks.some((b) => b.id === 'zz-b'));
      check('1.5 rates file, ' + mode + ': a row without an id gets a free one', !!added && typeof added.id === 'string' && added.id && s.products.filter((p) => p.id === added.id).length === 1 && added.bankId === 'zz-a');
      check('1.5 rates file, ' + mode + ': the question says the overnight rate is not imported', /overnight rate/.test(r.asked[0] || '') && /Earlier rates file/.test(r.asked[0] || ''));
    }

    // a changed bank name in a rates file renames a bank that has nothing else (asks first); otherwise it is refused
    A.applyState(clone(plan)); A.state.wizDone = true;
    const renamed = rates([row('zz-p1', 'Alpha Bank', 12, 3), row('zz-p2', 'Alpha Bank', 24, 3.2), row('zz-p3', 'Solo Bank New', 6, 2.5)]);
    r = await via('btnBankMerge', renamed, false);
    check('bank rename via rates file: asks, and No changes nothing', r.same && r.savedSame && r.asked.length === 1 && r.asked[0].includes('Solo Bank → Solo Bank New'));
    r = await via('btnBankMerge', renamed, true);
    check('bank rename via rates file: Yes renames the bank', !r.msg && A.state.banks.find((b) => b.id === 'zz-s').name === 'Solo Bank New' && A.state.products.find((p) => p.id === 'zz-p3').bank === 'Solo Bank New');
    r = await via('btnBankMerge', rates([row('zz-p1', 'Omega Bank', 12, 3)]));
    check('a product of a bank with other products cannot change bank through a rates file', r.same && r.msg.includes('Alpha Bank') && r.msg.includes('Omega Bank') && /Banks & products/.test(r.msg) && noIds(r.msg));
  } catch (e) { results.push({ name: String(e && e.message || e), ok: false }); }
  finally {
    window.confirm = confirm; close(); $('menuExport').classList.remove('open');
    A.applyState(orig); A.state.wizDone = orig.wizDone;
    $(lang === 'en' ? 'langEn' : 'langDe').click(); clearToasts(); A.markStale();
  }
  return results;
}
