/* ===== core.js: shared input preparation (dates, calendar, cash-flow timeline, rates) =====
   Used by the main thread and by the solver worker. Contains no tax or balance logic and no payout logic for new
   deposits: the solver model (worker) and the simulator (main thread) each implement that on their own. What is fixed
   by contract is prepared here once for both: what an existing holding pays (holdingPayout) and in which month the
   money of a maturity reaches the current account (settlementDate). */
(function (root) {
  'use strict';
  var LP = root.LP = root.LP || {};

  // ---------- date helpers (pure calendar arithmetic, no time zones) ----------
  function parseISO(s) {
    var m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(String(s || ''));
    if (!m) return null;
    return { y: +m[1], m: +m[2], d: +(m[3] || 1) };
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d || 1); }
  function ymOf(idx) { return { y: Math.floor(idx / 12), m: (idx % 12 + 12) % 12 + 1 }; }
  function ymIdx(y, m) { return y * 12 + (m - 1); }
  function dow(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function addDays(dt, n) {
    var t = new Date(Date.UTC(dt.y, dt.m - 1, dt.d + n));
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
  }
  function cmpDate(a, b) { return (a.y - b.y) * 10000 + (a.m - b.m) * 100 + (a.d - b.d); }
  function easter(y) { // anonymous Gregorian algorithm
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    var f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    var m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return { y: y, m: month, d: day };
  }
  var holCache = {};
  function holidays(y) { // German nationwide public holidays + 24.12./31.12. (no bank business days)
    if (holCache[y]) return holCache[y];
    var e = easter(y), set = {};
    function add(dt) { set[iso(dt.y, dt.m, dt.d)] = 1; }
    add({ y: y, m: 1, d: 1 }); add(addDays(e, -2)); add(addDays(e, 1)); add({ y: y, m: 5, d: 1 });
    add(addDays(e, 39)); add(addDays(e, 50)); add({ y: y, m: 10, d: 3 });
    add({ y: y, m: 12, d: 24 }); add({ y: y, m: 12, d: 25 }); add({ y: y, m: 12, d: 26 }); add({ y: y, m: 12, d: 31 });
    return (holCache[y] = set);
  }
  function isBusinessDay(dt) {
    var w = dow(dt.y, dt.m, dt.d);
    if (w === 0 || w === 6) return false;
    return !holidays(dt.y)[iso(dt.y, dt.m, dt.d)];
  }
  function nextBusinessDay(dt) { var c = dt; while (!isBusinessDay(c)) c = addDays(c, 1); return c; }
  function prevBusinessDay(dt) { var c = dt; while (!isBusinessDay(c)) c = addDays(c, -1); return c; }
  function firstBusinessDay(y, m) { return nextBusinessDay({ y: y, m: m, d: 1 }); }
  function penultimateBusinessDay(y, m) {
    var last = prevBusinessDay({ y: y, m: m, d: daysInMonth(y, m) });
    return prevBusinessDay(addDays(last, -1));
  }

  // ---------- rate scenarios (illustrative placeholders) ----------
  var SCENARIOS = ['current', 'fall2028', 'rise', 'inverse'];
  function scenariosFor(state) { return (state.rateEvents && state.rateEvents.length) ? ['events'].concat(SCENARIOS) : SCENARIOS.slice(); }
  function scenarioRate(kind, basePct, t, ym, scenario, ctx) {
    var r = basePct;
    if (scenario === 'fall2028') { if (ym.y >= 2028) r = basePct - 1.0; }
    else if (scenario === 'rise') { r = basePct + Math.min(1.5, 0.5 * (t / 12)); }
    else if (scenario === 'inverse') { r = kind === 'tg' ? basePct + 0.75 : ctx.inverse; }
    else if (scenario === 'events') { r = basePct + ctx.ev[t]; } // user-defined central bank steps, passed through 1:1
    return Math.max(0, r) / 100;
  }

  // ---------- problem data ----------
  function num(v, d) { v = +v; return isFinite(v) ? v : (d || 0); }
  // b^n for a whole n >= 0 by repeated multiplication. Math.pow may differ in the last bit between browsers,
  // which is enough to send the search down another branch; plain multiplication is the same everywhere.
  function powi(b, n) { var r = 1; for (var i = 0; i < n; i++) r *= b; return r; }

  // Bank records are authoritative. Keep the legacy bank-name fields in sync for
  // the existing views and file formats; do not guess that similar names are one bank.
  function syncBanks(state) {
    var banks = Array.isArray(state.banks) ? state.banks : (state.banks = []);
    var byId = Object.create(null), byName = Object.create(null), next = 1;
    function register(b) {
      if (!b || typeof b.id !== 'string' || !b.id || typeof b.name !== 'string') throw fail('bankRecord', 'Invalid bank record', { name: b && typeof b.name === 'string' ? b.name : '' });
      if (byId[b.id] || byName[b.name]) throw fail('bankDuplicate', 'Duplicate bank ID or name: ' + b.name, { name: b.name });
      if (b.cap != null && !validCap(b.cap)) throw fail('bankCap', 'Invalid bank cap: ' + b.name, { name: b.name });
      byId[b.id] = b; byName[b.name] = b;
    }
    banks.forEach(register);
    // a protection group has one limit, entered on any of its banks
    var groupCaps = Object.create(null);
    banks.forEach(function (b) {
      if (b.groupCap == null) return;
      if (!b.groupId || !validCap(b.groupCap)) throw fail('bankGroupCap', 'Invalid protection group cap: ' + b.name, { name: b.name });
      if (groupCaps[b.groupId] != null && groupCaps[b.groupId] !== b.groupCap) throw fail('bankGroupConflict', 'Conflicting protection group caps: ' + b.groupId, { name: b.name });
      groupCaps[b.groupId] = b.groupCap;
    });
    // a payout route: a chain of reference banks without a loop, whole transfer days, a known way to count them
    banks.forEach(function (b) {
      var seen = new Set([b.id]), q = b;
      while (q.referenceBankId) {
        if (seen.has(q.referenceBankId) || !byId[q.referenceBankId]) throw fail('bankRoute', 'Invalid reference bank route: ' + b.name, { name: b.name });
        seen.add(q.referenceBankId); q = byId[q.referenceBankId];
      }
      ['incomingDays', 'outgoingDays'].forEach(function (k) { if (b[k] != null && !validDays(b[k])) throw fail('bankDays', 'Invalid transfer days: ' + b.name, { name: b.name }); });
      if (b.dayConvention && ['CALENDAR', 'WEEKDAY'].indexOf(b.dayConvention) < 0) throw fail('bankDayConvention', 'Invalid bank day convention: ' + b.name, { name: b.name });
    });
    function get(name) {
      if (byName[name]) return byName[name];
      var id; do { id = 'bank-' + next++; } while (byId[id]);
      var b = { id: id, name: name }; register(b); banks.push(b); return b;
    }
    function link(r) {
      if (!r) return;
      var b = r.bankId != null && r.bankId !== '' ? byId[r.bankId] : get(String(r.bank || ''));
      if (!b) throw fail('bankUnknown', 'Unknown bank ID: ' + r.bankId);
      r.bankId = b.id; r.bank = b.name;
    }
    (state.products || []).forEach(link); (state.existing || []).forEach(link);
    var stash = state.stash || {};
    (stash.offers || []).forEach(link); (stash.deposits || []).forEach(link);
    if (state.tgBankId || state.tgBank) {
      var b = state.tgBankId ? byId[state.tgBankId] : get(String(state.tgBank));
      if (!b) throw fail('tgBankUnknown', 'Unknown savings bank ID: ' + state.tgBankId);
      state.tgBankId = b.id; state.tgBank = b.name;
    }
    // the bank of the current account (optional): the end of every payout route
    if (state.giroBankId != null && state.giroBankId !== '' && !byId[state.giroBankId]) throw fail('giroBankUnknown', 'Unknown current account bank ID: ' + state.giroBankId);
    return state;
  }
  /* An import that refuses a file throws one of these. `message` stays English (tests match it); `code` names the
     reason and `info` carries what the message is about in the user's terms (bank and product names, not ids),
     so the app can say it in the reader's language. */
  function fail(code, message, info) { var e = new Error(message); e.code = code; e.info = info || {}; return e; }
  function bankNameOf(banks, id) { for (var i = 0; i < banks.length; i++) if (banks[i] && banks[i].id === id) return String(banks[i].name); return ''; }
  function productInfo(p, banks) { return { bank: p && p.bankId != null ? bankNameOf(banks, p.bankId) : String(p && p.bank || ''), label: p && typeof p.label === 'string' ? p.label : '', term: p && typeof p.term === 'number' && isFinite(p.term) ? p.term : null }; }
  function holdingInfo(h, banks) { return { label: h && typeof h.label === 'string' ? h.label : '', bank: h ? bankNameOf(banks, h.bankId) || String(h.bank || '') : '', amount: h && typeof h.amount === 'number' && isFinite(h.amount) ? h.amount : null, maturity: h && typeof h.maturity === 'string' ? h.maturity : '' }; }
  // Bank catalogues contain definitions only, not cash, contracts or planning settings.
  function copyJSON(x) { return JSON.parse(JSON.stringify(x)); }
  function pickFields(o, keys) { var x = {}; keys.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(o, k)) x[k] = o[k]; }); return x; }
  var bankFields = ['id','name','cap','referenceBankId','incomingDays','outgoingDays','dayConvention','groupId','groupCap'], productFields = ['id','bankId','label','term','rate','min','max','conv','on','procDays'];
  function bankCatalogue(state, bankId) {
    var s = copyJSON(state); syncBanks(s);
    function selected(x) { return bankId == null || x.bankId === bankId; }
    return { format: 'liquiplan-bank-catalogue', version: 1,
      banks: s.banks.filter(function (b) { return bankId == null || b.id === bankId; }).map(function (b) { return pickFields(b, bankFields); }),
      products: (s.products || []).filter(selected).map(function (p) { return pickFields(p, productFields); }),
      parkedProducts: ((s.stash || {}).offers || []).filter(selected).map(function (p) { return pickFields(p, productFields); }) };
  }
  function validID(id) { return typeof id === 'string' && id.trim() !== ''; }
  // A term is a whole number of months up to 240, as in the bank editor; 0 is a product whose term is not entered
  // yet (a new row in the wizard, an emptied field), which the plan leaves out.
  function validTerm(v) { return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 240; }
  function validateCatalogue(obj) {
    if (!obj || obj.format !== 'liquiplan-bank-catalogue' || obj.version !== 1 || !Array.isArray(obj.banks) || !Array.isArray(obj.products) || (obj.parkedProducts != null && !Array.isArray(obj.parkedProducts))) throw fail('notCatalogue', 'Expected a LiquiPlan bank catalogue (version 1)');
    var bIds = new Set(), bNames = new Set(), pIds = new Set();
    obj.banks.forEach(function (b) {
      if (!b || !validID(b.id) || typeof b.name !== 'string' || bIds.has(b.id) || bNames.has(b.name) || (b.cap != null && !validCap(b.cap))) throw fail('catBank', 'Invalid or duplicate bank: ' + (b && b.name), { name: b && typeof b.name === 'string' ? b.name : '' });
      bIds.add(b.id); bNames.add(b.name);
    });
    obj.products.concat(obj.parkedProducts || []).forEach(function (p) {
      if (!p || !validID(p.id) || pIds.has(p.id) || !bIds.has(p.bankId)) throw fail('catProduct', 'Invalid, duplicate or unassigned product: ' + (p && p.id), { product: productInfo(p && typeof p === 'object' ? p : null, obj.banks) });
      if (!validTerm(p.term) || !validCap(p.rate) || ['min','max'].some(function(k) { return p[k] != null && !validCap(p[k]); }) || (p.label != null && typeof p.label !== 'string') || (p.on != null && typeof p.on !== 'boolean')) throw fail('catTerms', 'Invalid product terms: ' + p.id, { product: productInfo(p, obj.banks) });
      checkProduct(p, obj.banks); // processing days and convention: the plan's rule
      pIds.add(p.id);
    });
  }
  // Atomic: work on a clone and reject rather than orphan holdings or pins.
  // Legacy rates exports (1.5, "Zinssätze als JSON") are exactly { tgRate, tgBank, products }: a flat list of products
  // named by bank, and an overnight rate. Convert them into a catalogue by exact bank name, without importing
  // private savings settings.
  var legacyKeys = ['tgRate', 'tgBank', 'products'];
  function isLegacyRates(obj) { return !!(obj && typeof obj === 'object' && !Array.isArray(obj) && Array.isArray(obj.products) && 'tgRate' in obj && Object.keys(obj).every(function (k) { return legacyKeys.indexOf(k) >= 0; })); }
  function legacyRatesCatalogue(state, obj) {
    if(!isLegacyRates(obj)) throw fail('notRates', 'Expected legacy rates JSON');
    var s = copyJSON(state); syncBanks(s);
    var old = bankCatalogue(s), oldAll = old.products.concat(old.parkedProducts), stash = s.stash || {};
    var known = Object.create(null), byId = Object.create(null), byName = Object.create(null), used = new Set();
    oldAll.forEach(function (p) { known[p.id] = p; used.add(p.id); });
    s.banks.forEach(function (b) { byId[b.id] = b; byName[b.name] = b; });
    // The rows 1.5 read, read the way 1.5 read them (applyRates): a row without a term of at least one month was
    // left out, numbers are coerced, an empty maximum is 100.000 €, and a row without an id is given a free one.
    var rows = obj.products.filter(function (p) { return p && +p.term >= 1; }).map(function (p) {
      var q = { id: validID(p.id) ? p.id : null, bank: String(p.bank || ''), term: Math.round(+p.term), rate: +p.rate || 0, min: +p.min || 0, max: +p.max || 100000, conv: ['simple', 'annual', 'compound','quarterly'].indexOf(p.conv) >= 0 ? p.conv : 'simple', on: p.on !== false };
      if (q.id) used.add(q.id); return q;
    });
    var n = 1; rows.forEach(function (q) { if (!q.id) { while (used.has('p' + n)) n++; q.id = 'p' + n; used.add(q.id); } });
    // In 1.5 a product's bank was only the name typed next to it, so a changed name renames that bank when nothing
    // else depends on the old name: the bank has no other product, no holding, is not the overnight bank, the new
    // name is not taken, and no other row of the file still uses the old name.
    var renames = Object.create(null), renamedTo = Object.create(null);
    function holds(id) { return (s.existing || []).concat(stash.deposits || []).some(function (h) { return h && h.bankId === id; }); }
    rows.forEach(function (q) {
      var p = known[q.id], cur = p && byId[p.bankId];
      if (!cur || cur.name === q.bank || renames[cur.id] != null) return;
      if (oldAll.some(function (x) { return x.id !== q.id && x.bankId === cur.id; }) || holds(cur.id) || s.tgBankId === cur.id) return;
      if (byName[q.bank] || renamedTo[q.bank] != null || rows.some(function (r) { return r !== q && r.bank === cur.name; })) return;
      renames[cur.id] = q.bank; renamedTo[q.bank] = cur.id;
    });
    // every bank of the plan stays in the catalogue, so that the conversion itself orphans no holding
    var catalogue = { format: 'liquiplan-bank-catalogue', version: 1, banks: s.banks.map(function (b) { var c = pickFields(b, bankFields); if (renames[b.id] != null) c.name = renames[b.id]; return c; }), products: [], parkedProducts: [] };
    var k = 1, added = Object.create(null);
    function bankFor(name) {
      if (renamedTo[name] != null) return renamedTo[name];
      if (byName[name] && renames[byName[name].id] == null) return byName[name].id;
      if (!added[name]) { var id; do { id = 'legacy-bank-' + k++; } while (byId[id]); byId[id] = { id: id, name: name }; added[name] = id; catalogue.banks.push({ id: id, name: name }); }
      return added[name];
    }
    var fileIds = new Set();
    rows.forEach(function (q) {
      var p = known[q.id], bankId = bankFor(q.bank);
      if (p && p.bankId !== bankId) throw fail('ratesMoved', 'Legacy product ID belongs to another bank: ' + q.id, { product: productInfo(p, s.banks), bank: q.bank });
      var c = { id: q.id, bankId: bankId, term: q.term, rate: q.rate, min: q.min, max: q.max, conv: q.conv, on: q.on };
      if (p && p.label != null) c.label = p.label; // fields a rates file never had stay as they are
      if (p && p.procDays != null) c.procDays = p.procDays;
      catalogue.products.push(c); fileIds.add(q.id);
    });
    // parked offers were never part of a rates file: they stay (one that the file names becomes an offer again)
    catalogue.parkedProducts = old.parkedProducts.filter(function (p) { return !fileIds.has(p.id); });
    validateCatalogue(catalogue); return catalogue;
  }
  function importBankCatalogue(state, obj, mode) {
    validateCatalogue(obj);
    if (mode !== 'merge' && mode !== 'replace') throw new Error('Unknown import mode');
    var s = copyJSON(state); syncBanks(s); s.stash = s.stash || {}; s.sec = s.sec || {};
    var old = bankCatalogue(s), incoming = obj.products.concat(obj.parkedProducts || []), pIds = new Set(incoming.map(function(p){return p.id;})), oldProducts = old.products.concat(old.parkedProducts);
    if (mode === 'merge') {
      obj.banks.forEach(function(b) { if (s.banks.some(function(q){return q.name === b.name && q.id !== b.id;})) throw fail('nameTaken', 'Bank name already exists with another ID: ' + b.name, { name: b.name }); });
      incoming.forEach(function(p) { var q = oldProducts.find(function(x){return x.id === p.id && x.bankId !== p.bankId;}); if (q) throw fail('productMoved', 'Product ID belongs to another bank: ' + p.id, { product: productInfo(q, old.banks), bank: bankNameOf(obj.banks, p.bankId) }); });
    }
    var banks = mode === 'merge' ? old.banks.slice() : [];
    obj.banks.forEach(function(b) { var idx = banks.findIndex(function(q){return q.id === b.id;}); var clean = pickFields(b,bankFields); if(idx < 0) banks.push(clean); else banks[idx] = clean; });
    function combine(prev, next) {
      // Keep original order for unchanged records; append new records.
      if (mode === 'replace') return next.map(function(p){return pickFields(p,productFields);});
      var byId = new Map(next.map(function(p){return [p.id,p];}));
      var result = prev.filter(function(p){return !pIds.has(p.id) || byId.has(p.id);}).map(function(p){ if (!byId.has(p.id)) return p; var q=byId.get(p.id); byId.delete(p.id); return pickFields(q,productFields); });
      byId.forEach(function(p){result.push(pickFields(p,productFields));}); return result;
    }
    s.banks = banks; s.products = combine(old.products,obj.products); s.stash.offers = combine(old.parkedProducts,obj.parkedProducts || []);
    if (!s.stash.offers.length) delete s.stash.offers;
    s.sec.offers = s.products.length > 0;
    var ids = new Set(banks.map(function(b){return b.id;})), active = new Set(s.products.map(function(p){return p.id;})), all = new Set(s.products.concat(s.stash.offers || []).map(function(p){return p.id;}));
    var holdings = (s.existing || []).concat(s.stash.deposits || []);
    holdings.forEach(function(h){if(!ids.has(h.bankId) || (h.productId && (!all.has(h.productId) || !s.products.concat(s.stash.offers || []).some(function(p){return p.id===h.productId && p.bankId===h.bankId;})))) throw fail('orphanHolding', 'Import would orphan an existing holding: ' + (h.label || h.id), { holding: holdingInfo(h, old.banks) });});
    if(s.tgBankId && !ids.has(s.tgBankId)) throw fail('orphanTgBank', 'Import would remove the bank of existing overnight savings', { bank: bankNameOf(old.banks, s.tgBankId) });
    if (s.giroBankId && !ids.has(s.giroBankId)) throw fail('orphanGiroBank', 'Import would remove the bank of the current account', { bank: bankNameOf(old.banks, s.giroBankId) });
    (s.pins || []).forEach(function(p){if(!active.has(p.productId)) throw fail('orphanPin', 'Import would orphan a pinned placement: ' + p.id, { month: String(p.month || ''), product: productInfo(oldProducts.find(function(q){return q.id === p.productId;}) || null, old.banks) });});
    // Do not allow a referenced product to change its bank, even in replace mode.
    oldProducts.forEach(function(p){var q=s.products.concat(s.stash.offers || []).find(function(x){return x.id===p.id;}); if(q && q.bankId!==p.bankId && (holdings.some(function(h){return h.productId===p.id;}) || (s.pins || []).some(function(h){return h.productId===p.id;}))) throw fail('movedReferenced', 'Import would move a referenced product: '+p.id, { product: productInfo(p, old.banks), bank: bankNameOf(banks, q.bankId) });});
    syncBanks(s); return checkPlan(s);
  }
  function validCap(v) { return typeof v === 'number' && isFinite(v) && v >= 0; }
  function globalCap(v) { // older input files may contain numeric strings
    if (typeof v === 'string' && v.trim()) v = +v;
    return validCap(v) ? v : null;
  }
  // Holdings exports contain financial balances and contracts, not product definitions.
  function holdingsJSON(state) {
    var s = copyJSON(state); syncBanks(s); var stash = s.stash || {};
    var ids = new Set((s.existing || []).concat(stash.deposits || []).map(function(h){return h.bankId;})); if(s.tgBankId) ids.add(s.tgBankId); if(s.giroBankId) ids.add(s.giroBankId);
    var fields = ['id','bankId','productId','label','type','amount','rate','maturity','procDays','startDate','maturityValue','conv'];
    return {format:'liquiplan-holdings',version:1, banks:s.banks.filter(function(b){return ids.has(b.id);}).map(function(b){return pickFields(b,['id','name']);}),
      giro:s.giro == null ? 0 : s.giro,giroBankId:s.giroBankId || null,tg:s.tg == null ? 0 : s.tg,tgRate:s.tgRate == null ? 0 : s.tgRate,tgBankId:s.tgBankId || null,
      weekly:s.weekly || {on:false,nextDate:''},...pickFields(s,['nextCreditDate','payoutFrequency','withdrawalDays']),parkedWeekly:stash.weekly || null,
      existing:(s.existing || []).map(function(h){return pickFields(h,fields);}),parkedDeposits:(stash.deposits || []).map(function(h){return pickFields(h,fields);})};
  }
  function importHoldings(state,obj) {
    if(!obj || obj.format!=='liquiplan-holdings' || obj.version!==1 || !Array.isArray(obj.banks) || !Array.isArray(obj.existing) || !Array.isArray(obj.parkedDeposits) || !validCap(obj.giro) || !validCap(obj.tg) || typeof obj.tgRate!=='number' || !isFinite(obj.tgRate)) throw fail('notHoldings', 'Expected LiquiPlan holdings (version 1)');
    var s=copyJSON(state); syncBanks(s); s.stash=s.stash||{}; s.sec=s.sec||{};
    var bankIds=new Set(), hIds=new Set(), products=(s.products||[]).concat(s.stash.offers||[]);
    obj.banks.forEach(function(b){if(!b || !validID(b.id) || bankIds.has(b.id) || !s.banks.some(function(q){return q.id===b.id && q.name===b.name;})) throw fail('holdBank', 'Missing bank or bank ID/name mismatch: '+(b&&b.name), { name: b && typeof b.name === 'string' ? b.name : '' }); bankIds.add(b.id);});
    if(obj.tgBankId != null && !bankIds.has(obj.tgBankId)) throw fail('holdTgBank', 'Missing overnight savings bank');
    if (obj.giroBankId != null && !bankIds.has(obj.giroBankId)) throw fail('holdGiroBank', 'Missing current account bank');
    function validDate(v){return v===''||realDate(v);}
    // a holding is a label (text), one of the two kinds the app knows, an amount, a rate and a maturity; its processing
    // days, convention, opening date and final payout are checked by the plan's rule (checkPlan, at the end)
    function validate(h){
      var bad = !h || typeof h !== 'object' || !validID(h.id) || hIds.has(h.id) || !bankIds.has(h.bankId) || !validCap(h.amount) || typeof h.rate!=='number' || !isFinite(h.rate) || !validDate(h.maturity) || (h.label!=null && typeof h.label!=='string') || (h.type!=null && h.type!=='festgeld' && h.type!=='spar');
      if(bad || (h.productId && !products.some(function(p){return p.id===h.productId && p.bankId===h.bankId;}))) throw fail(bad ? 'holdInvalid' : 'holdProduct', 'Invalid or unassigned holding: '+(h&&h.id), { holding: holdingInfo(h && typeof h === 'object' ? h : null, obj.banks) });
      hIds.add(h.id); return pickFields(h,['id','bankId','productId','label','type','amount','rate','maturity','procDays','startDate','maturityValue','conv']);}
    function weekly(w){if(!w || typeof w.on!=='boolean' || !validDate(w.nextDate)) throw fail('holdWeekly', 'Invalid savings access settings'); return pickFields(w,['on','nextDate']);}
    s.existing=obj.existing.map(validate); s.stash.deposits=obj.parkedDeposits.map(validate); if(!s.stash.deposits.length) delete s.stash.deposits;
    s.giro=obj.giro;s.tg=obj.tg;s.tgRate=obj.tgRate;s.tgBankId=obj.tgBankId||undefined;s.tgBank='';s.weekly=weekly(obj.weekly);
    if (obj.giroBankId) s.giroBankId = obj.giroBankId; else delete s.giroBankId;
    ['nextCreditDate','payoutFrequency','withdrawalDays'].forEach(function(k){if(Object.prototype.hasOwnProperty.call(obj,k))s[k]=obj[k];else delete s[k];});
    if(obj.parkedWeekly!=null){if(!validCap(obj.parkedWeekly.tg)||typeof obj.parkedWeekly.tgRate!=='number'||!isFinite(obj.parkedWeekly.tgRate)) throw fail('holdParkedWeekly', 'Invalid parked savings');s.stash.weekly=pickFields(obj.parkedWeekly,['tg','tgRate']);}else delete s.stash.weekly;
    s.sec.deposits=s.existing.length>0;syncBanks(s);return checkPlan(s); // credit settings and holdings: the plan's rule
  }
  // The limits a deposit at `bank` counts towards: the bank's own (if it has one) and its protection group's (if any).
  function capKeysFor(P, bank) {
    var out = [];
    if (bankLimit(P, bank) !== null) out.push(bank);
    var g = P.groupByBank && P.groupByBank[bank];
    if (g && bankLimit(P, g) !== null) out.push(g);
    return out;
  }
  // Null means no limit; zero is a real cap. Individual caps override the global fallback. A protection group is
  // named by its key in P.groupCaps and has exactly its own limit.
  function bankLimit(P, bank) {
    if (P.groupCaps && Object.prototype.hasOwnProperty.call(P.groupCaps, bank)) return P.groupCaps[bank];
    if (P.bankCaps && Object.prototype.hasOwnProperty.call(P.bankCaps, bank) && validCap(P.bankCaps[bank])) return P.bankCaps[bank];
    return P.bankCap && P.bankCap.on ? globalCap(P.bankCap.cap) : null;
  }
  function hasBankCaps(P) {
    return bankLimit(P, '') !== null || Object.keys(P.bankCaps || {}).some(function (b) { return validCap(P.bankCaps[b]); }) || Object.keys(P.groupCaps||{}).length>0;
  }

  // transfer and processing days: a whole number from 0 to 365
  function validDays(v) { return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 365; }
  // a full calendar date written YYYY-MM-DD
  function validDay(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var d = parseISO(v);
    return d.m >= 1 && d.m <= 12 && d.d >= 1 && d.d <= daysInMonth(d.y, d.m);
  }
  // a real calendar date written YYYY-MM-DD, or YYYY-M(-D) as older files have it and the FIFORev adapter reads it
  function realDate(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{1,2}(?:-\d{1,2})?$/.test(v)) return false;
    var d = parseISO(v);
    return d.m >= 1 && d.m <= 12 && d.d >= 1 && d.d <= daysInMonth(d.y, d.m);
  }
  function isSet(v) { return v != null && v !== ''; } // an empty field and a missing one mean "not entered"
  function utcDay(d) { return Date.UTC(d.y, d.m - 1, d.d) / 86400000; }
  var CONVS = ['simple', 'annual', 'compound', 'quarterly'], FREQS = ['MONTHLY', 'QUARTERLY', 'ANNUAL'];
  /* What a plan may contain in the fields that 1.7 reads for both methods: processing days, conventions, a holding's
     opening date and final payout, the overnight account's credit and notice settings and the balance date. The same
     rule as the fields of the app (A.validDays, A.openingProblem, the selects), and what prepare(), settlementDate(),
     holdingPayout(), the FIFORev adapter and the FIFORev engine rely on: a plan that passes does not make them throw
     because of a value here. Banks, routes and groups are syncBanks' part. Every way a plan gets in uses it: the
     complete-plan import and the saved inputs (A.normalize), the holdings import and the bank import. Throws fail(code)
     naming the record and the field; `state` has been through syncBanks. */
  function checkProduct(p, banks) {
    if (!p || typeof p !== 'object') return;
    // the FIFORev adapter reads processingDays before procDays, prepare() reads procDays: both are days
    if ((isSet(p.procDays) && !validDays(p.procDays)) || (isSet(p.processingDays) && !validDays(p.processingDays))) throw fail('prodProcDays', 'Invalid processing days of product: ' + p.id, { product: productInfo(p, banks) });
    if (isSet(p.conv) && CONVS.indexOf(p.conv) < 0) throw fail('prodConv', 'Unknown interest convention of product: ' + p.id, { product: productInfo(p, banks) });
  }
  function checkHolding(h, banks, snap, snapIsBalance) {
    if (!h || typeof h !== 'object') return;
    var info = function (x) { var o = { holding: holdingInfo(h, banks) }; if (x) o.date = x; return o; };
    if ((isSet(h.procDays) && !validDays(h.procDays)) || (isSet(h.processingDays) && !validDays(h.processingDays))) throw fail('holdProcDays', 'Invalid processing days of holding: ' + h.id, info());
    // the adapter reads `payout` before `conv`
    if ((isSet(h.conv) && CONVS.indexOf(h.conv) < 0) || (isSet(h.payout) && CONVS.indexOf(h.payout) < 0)) throw fail('holdConv', 'Unknown interest convention of holding: ' + h.id, info());
    if (h.maturityValue != null && !validCap(h.maturityValue)) throw fail('holdPayout', 'Invalid exact maturity payout: ' + h.id, info());
    if (!isSet(h.startDate)) return;
    if (!validDay(h.startDate)) throw fail('holdOpeningDate', 'Invalid contract opening date: ' + h.id, info());
    var start = parseISO(h.startDate), end = parseISO(h.maturity); // the maturity as prepare() reads it
    if (end && cmpDate(start, end) >= 0) throw fail('holdOpeningMat', 'Contract opening must precede maturity: ' + h.id, info(iso(end.y, end.m, end.d)));
    if (snap && cmpDate(start, snap) > 0) throw fail(snapIsBalance ? 'holdOpeningBalance' : 'holdOpeningStart', 'Existing contract opening follows snapshot: ' + h.id, info(iso(snap.y, snap.m, snap.d)));
  }
  function checkPlan(state) {
    var banks = Array.isArray(state.banks) ? state.banks : [], stash = state.stash || {};
    if (isSet(state.withdrawalDays) && !validDays(state.withdrawalDays)) throw fail('noticeDays', 'Invalid withdrawal notice days');
    if (isSet(state.nextCreditDate) && !realDate(state.nextCreditDate)) throw fail('creditDate', 'Invalid next interest credit date');
    if (isSet(state.payoutFrequency) && FREQS.indexOf(state.payoutFrequency) < 0) throw fail('creditFreq', 'Invalid savings credit interval');
    if (state.weekly && typeof state.weekly === 'object' && isSet(state.weekly.nextDate) && !realDate(state.weekly.nextDate)) throw fail('weeklyDate', 'Invalid weekly access date');
    // the day the balances apply to (no field in the app): on or before the start date, at most ten years before it
    // (as FIFORev requires); prepare() and FIFORev compare the opening dates with it
    var start = parseISO(state.startDate) || { y: 2026, m: 11, d: 30 }, snap = start, isBalance = isSet(state.balanceAsOfDate); // prepare()'s default
    if (isBalance) {
      if (!realDate(state.balanceAsOfDate)) throw fail('balanceDate', 'Invalid balance date');
      snap = parseISO(state.balanceAsOfDate);
      if (cmpDate(snap, start) > 0 || utcDay(start) - utcDay(snap) > 3660) throw fail('balanceRange', 'Balance date must be on or before the planning start, at most ten years before it', { date: iso(start.y, start.m, start.d) });
    }
    function list(x) { return Array.isArray(x) ? x : []; }
    list(state.products).concat(list(stash.offers)).forEach(function (p) { checkProduct(p, banks); });
    list(state.existing).concat(list(stash.deposits)).forEach(function (h) { checkHolding(h, banks, snap, isBalance); });
    return state;
  }
  function monthAdd(d, n) { var y = ymOf(ymIdx(d.y, d.m) + n); return { y: y.y, m: y.m, d: Math.min(d.d, daysInMonth(y.y, y.m)) }; }
  // months from a to b, the last one pro rata by its days
  function elapsedMonths(a, b) {
    var n = ymIdx(b.y, b.m) - ymIdx(a.y, a.m);
    if (cmpDate(monthAdd(a, n), b) > 0) n--;
    var d = monthAdd(a, n), e = monthAdd(a, n + 1);
    function stamp(x) { return Date.UTC(x.y, x.m - 1, x.d); }
    return n + (stamp(b) - stamp(d)) / (stamp(e) - stamp(d));
  }
  /* The day the money of a deposit maturing on `maturity` reaches the current account: first the bank's processing
     days, then along the route, bank by bank, each bank's outgoing days and the next bank's incoming days. A bank
     passes the money to its reference bank, one without a reference bank to the current account's bank (homeId).
     Without a current account bank the route ends after the last bank's outgoing days. Days are counted as each
     bank counts them: calendar days, or Monday to Friday (the default; public holidays are not skipped). */
  function settlementDate(maturity, bankId, processingDays, bankById, homeId) {
    var date = maturity, b = bankById[bankId];
    function wait(n, conv) {
      if (!validDays(n)) throw Error('Invalid processing days');
      while (n > 0) {
        date = addDays(date, 1);
        var w = dow(date.y, date.m, date.d);
        if (conv === 'CALENDAR' || (w !== 0 && w !== 6)) n--;
      }
    }
    wait(processingDays || 0, b && b.dayConvention);
    var seen = new Set();
    while (b && b.id !== homeId) {
      if (seen.has(b.id)) throw Error('Reference bank cycle');
      seen.add(b.id);
      var dest = b.referenceBankId ? bankById[b.referenceBankId] : bankById[homeId];
      if (b.referenceBankId && !dest) throw Error('Unknown reference bank');
      wait(b.outgoingDays || 0, b.dayConvention);
      if (dest) wait(dest.incomingDays || 0, dest.dayConvention);
      b = dest;
    }
    return date;
  }
  /* What an existing holding pays at maturity: { final, interest, mode }. `t` is the number of months from the plan's
     first month to the maturity month.
       exact:    the payout entered (maturityValue).
       contract: with an opening date, interest from that date by the holding's convention, rounded to cents.
       legacy:   without either, simple interest for the t months, computed in 1.6's order of operations so that such a
                 plan stays the same to the last bit. */
  function holdingPayout(x, t) {
    var principal = num(x.amount), rate = num(x.rate) / 100, start = parseISO(x.startDate), end = parseISO(x.maturity), conv = x.conv || 'simple';
    var exact = x.maturityValue != null && x.maturityValue !== '';
    if (exact && !validCap(x.maturityValue)) throw Error('Invalid exact maturity payout: ' + x.id);
    if (x.startDate && !validDay(x.startDate)) throw Error('Invalid contract opening date: ' + x.id);
    if (start && (!end || cmpDate(start, end) >= 0)) throw Error('Contract opening must precede maturity: ' + x.id);
    if (exact) return { final: x.maturityValue, interest: x.maturityValue - principal, mode: 'exact' };
    if (!start) { var it = principal * rate * t / 12; return { final: principal + it, interest: it, mode: 'legacy' }; }
    var L = elapsedMonths(start, end), interval = conv === 'quarterly' ? 3 : 12, n = Math.floor(L / interval), rem = L - n * interval, g = 1 + rate * L / 12;
    if (conv === 'compound' || conv === 'quarterly') g = powi(1 + rate * interval / 12, n) * (1 + rate * rem / 12);
    if (conv === 'annual') g = 1 + rate * (rem === 0 && L > 0 ? 12 : rem) / 12;
    var pay = Math.round(principal * g * 100) / 100;
    return { final: pay, interest: pay - principal, mode: 'contract' };
  }
  function prepare(state, over) {
    over = over || {};
    var sd = parseISO(state.startDate) || { y: 2026, m: 11, d: 30 };
    var idx0 = ymIdx(sd.y, sd.m) + (sd.d === 1 ? 0 : 1);
    var H = Math.max(1, Math.min(360, Math.round(num(over.horizon != null ? over.horizon : state.horizon, 120))));
    var scenario = over.rateScenario || state.rateScenario || 'current';
    var shift = num(over.rateShift); // sensitivity: parallel shift of all new rates in percentage points
    var P = {
      H: H, idx0: idx0, start: sd, scenario: scenario,
      s0: num(state.giro) + num(state.tg), giro0: num(state.giro), tg0: num(state.tg),
      lead: Math.max(0, Math.min(3, Math.round(num(state.lead)))),
      denom: Math.max(1, num(state.denom, 100)),
      buffer: Math.max(0, num(state.buffer)),
      tax: { on: !!(state.tax && state.tax.on), rate: 0, allowance: 0 },
      bankCap: { on: !!(state.bankCap && state.bankCap.on), cap: globalCap(state.bankCap && state.bankCap.cap) },
      bankCaps: Object.create(null),
      naiveReserve: Math.max(0, num(state.naiveReserve, 3)),
      trancheCap: { on: false, max: 0, left: 0 },
      needStartIdx: 0, months: [], need: [], recIn: [], recOut: [], oneIn: [], oneOut: [], extraNeed: [], extraIn: [],
      inflow: [], outflow: [], net: [], floor: [], manualMin: [], rTG: [], year: [], isDec: [],
      products: [], existing: [], pins: [], warnings: []
    };
    var bankById = Object.create(null);
    (state.banks || []).forEach(function (b) {
      if (!b) return;
      bankById[b.id] = b;
      if (validCap(b.cap)) P.bankCaps[b.name] = b.cap;
    });
    // protection groups: a limit under a key that no bank is named (P.groupCaps), and each member bank's key (P.groupByBank)
    var bankList = (state.banks || []).filter(Boolean);
    P.groupCaps = Object.create(null); P.groupByBank = Object.create(null);
    var groupKeys = Object.create(null), names = new Set(bankList.map(function (b) { return b.name; }));
    bankList.forEach(function (b) {
      if (!b.groupId || b.groupCap == null) return;
      var g = groupKeys[b.groupId];
      if (!g) {
        g = 'Protection group: ' + b.groupId;
        while (names.has(g)) g = ' ' + g;
        names.add(g); groupKeys[b.groupId] = g;
      }
      if (P.groupCaps[g] != null && P.groupCaps[g] !== b.groupCap) throw Error('Conflicting group caps');
      P.groupCaps[g] = b.groupCap;
    });
    bankList.forEach(function (b) { if (b.groupId && groupKeys[b.groupId]) P.groupByBank[b.name] = groupKeys[b.groupId]; });
    // the current account's bank, where every payout route ends: the one chosen, else the one bank named like a home bank
    var namedHomes = bankList.filter(function (b) { return ['home bank', 'hausbank', 'bank0'].indexOf(String(b.name || '').trim().toLowerCase()) >= 0; });
    var homeId = state.giroBankId || (namedHomes.length === 1 ? namedHomes[0].id : null);
    function bankName(r) { return bankById[r.bankId] ? bankById[r.bankId].name : String(r.bank || ''); }
    if (P.tax.on) {
      var k = num(state.tax.church) / 100;
      var kest = 0.25 / (1 + 0.25 * k);
      P.tax.rate = kest * (1 + 0.055 + k);
      P.tax.allowance = Math.max(0, num(state.tax.allowance, 1000));
    }
    var t, i;
    // first cash requirement: withdrawals start with the first 1st of a month on or after that date
    var ns = parseISO(state.needStart);
    if (ns) P.needStartIdx = Math.max(0, ymIdx(ns.y, ns.m) + (ns.d === 1 ? 0 : 1) - idx0);
    // cumulative rate steps: an event counts from the first month that begins on or after its date
    var evs = (state.rateEvents || []).map(function (e) { var d = parseISO(e.date); return d ? { idx: ymIdx(d.y, d.m) + (d.d === 1 ? 0 : 1) - idx0, ch: num(e.change) } : null; }).filter(Boolean), evShift = [];
    for (t = 0; t < H; t++) { var sh = 0; for (i = 0; i < evs.length; i++) if (evs[i].idx <= t) sh += evs[i].ch; evShift.push(sh); }
    for (t = 0; t < H; t++) {
      var ym = ymOf(idx0 + t);
      P.months.push({ y: ym.y, m: ym.m, key: ym.y + '-' + pad(ym.m) });
      P.year.push(ym.y); P.isDec.push(ym.m === 12);
      P.recIn.push(0); P.recOut.push(0); P.oneIn.push(0); P.oneOut.push(0);
      P.need.push(t < P.needStartIdx ? 0 : num(state.need) * powi(1 + num(state.needIdx) / 100, Math.floor((t - P.needStartIdx) / 12)));
      var ov = (state.overrides || {})[P.months[t].key] || {};
      P.extraNeed.push(Math.max(0, num(ov.extraNeed)));
      P.extraIn.push(Math.max(0, num(ov.extraIn)));
      var mm = (ov.minLiq === '' || ov.minLiq == null || !isFinite(+ov.minLiq)) ? null : Math.max(0, +ov.minLiq);
      P.manualMin.push(mm);
      P.floor.push(mm == null ? P.buffer : mm);
    }
    if(state.nextCreditDate || state.payoutFrequency){
      var cd=parseISO(state.nextCreditDate), interval={MONTHLY:1,QUARTERLY:3,ANNUAL:12}[state.payoutFrequency||'ANNUAL'];
      if(!interval)throw Error('Invalid savings credit interval');
      if(!cd)cd={y:sd.y+1,m:1,d:1};
      // Credit in the monthly bucket containing the contractual date. No fictitious daily cash release.
      var cidx=ymIdx(cd.y,cd.m)-idx0;while(cidx<0)cidx+=interval;
      P.creditMonths=P.months.map(function(m,i){return i>=cidx&&(i-cidx)%interval===0;});
    }
    // recurring streams
    (state.streams || []).forEach(function (st) {
      var amt = num(st.amount); if (!amt) return;
      var per = st.freq === 'q' ? 3 : st.freq === 'y' ? 12 : 1;
      var s = parseISO(st.start), e = parseISO(st.end);
      var sIdx = s ? ymIdx(s.y, s.m) - idx0 : 0;
      var eIdx = e ? ymIdx(e.y, e.m) - idx0 : Infinity;
      var base = Math.max(sIdx, 0);
      for (var t2 = Math.max(0, sIdx); t2 < H && t2 <= eIdx; t2++) {
        if (((t2 - sIdx) % per + per) % per !== 0) continue;
        var v = amt * powi(1 + num(st.idx) / 100, Math.floor((t2 - base) / 12));
        if (v >= 0) P.recIn[t2] += v; else P.recOut[t2] += -v;
      }
    });
    // one-off events
    (state.oneoffs || []).forEach(function (o) {
      var d = parseISO(o.date), amt = num(o.amount); if (!d || !amt) return;
      var ti = ymIdx(d.y, d.m) - idx0; if (ti < 0) ti = 0; if (ti >= H) return;
      if (amt >= 0) P.oneIn[ti] += amt; else P.oneOut[ti] += -amt;
    });
    for (t = 0; t < H; t++) {
      P.inflow.push(P.recIn[t] + P.oneIn[t] + P.extraIn[t]);
      P.outflow.push(P.need[t] + P.recOut[t] + P.oneOut[t] + P.extraNeed[t]);
      P.net.push(P.inflow[t] - P.outflow[t]);
    }
    // products and rates per placement month
    var prods = (state.products || []).filter(function (p) { return p && p.on !== false && num(p.term) >= 1; })
      .map(function (p) { return p; }).sort(function (a, b) { return num(a.term) - num(b.term); });
    var sortedRates = prods.map(function (p) { return num(p.rate); }).sort(function (a, b) { return b - a; });
    for (t = 0; t < H; t++) P.rTG.push(Math.max(0, scenarioRate('tg', num(state.tgRate), t, P.months[t], scenario, { ev: evShift }) + shift / 100));
    prods.forEach(function (p, rank) {
      var rates = [];
      for (var t3 = 0; t3 < H; t3++) rates.push(Math.max(0, scenarioRate('fg', num(p.rate), t3, P.months[t3], scenario, { inverse: sortedRates[rank], ev: evShift }) + shift / 100));
      var denom = P.denom;
      var mx = num(p.max, 0) > 0 ? num(p.max) : 1e7;
      // a deposit placed on the first business day of a month matures `term` months later; releaseOffsets[t]: the months
      // its money then takes to reach the current account (processing days and route), 0 when it arrives in the maturity month
      var offsets = P.months.map(function (m) {
        var maturity = monthAdd(firstBusinessDay(m.y, m.m), Math.round(num(p.term)));
        var release = settlementDate(maturity, p.bankId, num(p.procDays), bankById, homeId);
        return Math.max(0, ymIdx(release.y, release.m) - ymIdx(maturity.y, maturity.m));
      });
      P.products.push({ releaseOffsets: offsets,
        k: P.products.length, id: p.id, term: Math.round(num(p.term)), bank: bankName(p), label: String(p.label || ''), conv: ['annual','compound','quarterly'].includes(p.conv) ? p.conv : 'simple',
        min: Math.max(0, num(p.min)), max: mx, minU: Math.max(1, Math.ceil(Math.max(0, num(p.min)) / denom - 1e-9)), maxU: Math.floor(mx / denom + 1e-9),
        rate: rates, baseRate: num(p.rate)
      });
    });
    // existing tranches
    (state.existing || []).forEach(function (x) {
      var d = parseISO(x.maturity), amt = num(x.amount); if (!d || amt <= 0) return;
      var ti = Math.max(0, ymIdx(d.y, d.m) - idx0);
      var pay = holdingPayout(x, ti);
      if (x.startDate && cmpDate(parseISO(x.startDate), parseISO(state.balanceAsOfDate) || sd) > 0) throw Error('Existing contract opening follows snapshot: ' + x.id);
      // t: the month the money reaches the current account; contractT: the month the holding matures
      var release = settlementDate(d, x.bankId, num(x.procDays), bankById, homeId), releaseMonth = Math.max(0, ymIdx(release.y, release.m) - idx0);
      // annual interest with a known opening date: each anniversary before maturity pays a coupon. One that falls on or
      // after the start date but before the first whole month is booked in month 0, like every earlier flow.
      var interim = [];
      if (x.startDate && x.conv === 'annual') {
        var opened = parseISO(x.startDate);
        for (var k = 12; cmpDate(monthAdd(opened, k), d) < 0; k += 12) {
          var a = monthAdd(opened, k);
          if (cmpDate(a, sd) >= 0) interim.push({ t: Math.max(0, ymIdx(a.y, a.m) - idx0), amount: Math.round(amt * num(x.rate)) / 100 });
        }
      }
      P.existing.push({ id: x.id, label: String(x.label || ''), type: x.type || 'festgeld', bank: bankName(x), amount: amt, rate: num(x.rate) / 100, t: releaseMonth, date: d,
        contractT: ti, releaseDate: release, final: pay.final, finalInterest: pay.interest, payoutMode: pay.mode, interim: interim, conv: x.conv || 'simple' });
    });
    // pinned placements
    (state.pins || []).forEach(function (pn) {
      var d = parseISO(pn.month), amt = num(pn.amount); if (!d || amt <= 0) return;
      var ti = ymIdx(d.y, d.m) - idx0;
      var pr = null; P.products.forEach(function (q) { if (q.id === pn.productId) pr = q; });
      if (!pr || ti < 0 || ti >= H) { P.warnings.push({ code: 'pin_ignored', id: pn.id }); return; }
      P.pins.push({ id: pn.id, t: ti, k: pr.k, amount: amt });
    });
    // limit on the number of new deposits in the plan: pinned ones count, so `left` is what the optimiser may add
    var tc = state.trancheCap;
    if (tc && tc.on && isFinite(+tc.max) && +tc.max >= 0) { var mxN = Math.floor(+tc.max + 1e-9); P.trancheCap = { on: true, max: mxN, left: Math.max(0, mxN - P.pins.length) }; }
    return P;
  }

  LP.core = {
    parseISO: parseISO, iso: iso, pad: pad, ymOf: ymOf, ymIdx: ymIdx, dow: dow, daysInMonth: daysInMonth, addDays: addDays, cmpDate: cmpDate,
    easter: easter, holidays: holidays, isBusinessDay: isBusinessDay, nextBusinessDay: nextBusinessDay, prevBusinessDay: prevBusinessDay,
    firstBusinessDay: firstBusinessDay, penultimateBusinessDay: penultimateBusinessDay,
    settlementDate: settlementDate, holdingPayout: holdingPayout, checkPlan: checkPlan, SCENARIOS: SCENARIOS, scenariosFor: scenariosFor, prepare: prepare, powi: powi,
    syncBanks: syncBanks, bankCatalogue: bankCatalogue, isLegacyRates: isLegacyRates, legacyRatesCatalogue: legacyRatesCatalogue, holdingsJSON: holdingsJSON, importHoldings: importHoldings, importBankCatalogue: importBankCatalogue, bankLimit: bankLimit, capKeysFor: capKeysFor, hasBankCaps: hasBankCaps
  };
})(typeof self !== 'undefined' ? self : globalThis);
