/* ===== ui/state.js: state (the inputs in A.state: defaults, normalisation, the copy in localStorage) ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, C = LP.core, $ = A.$;

  function readEmbedded() { try { return JSON.parse($('embedded-state').textContent) || {}; } catch (e) { return {}; } }
  var embedded = readEmbedded();
  A.docId = embedded.docId || 'artifact';
  var STORE = 'liquiditaetsplaner:' + A.docId;
  var DEFAULTS = { v: 1, lang: 'de', presetId: 'custom', rateScenario: 'current', horizon: 120, giro: 0, tg: 0, tgRate: 0, tgBank: '', baseRate: 2.5,
    need: 0, needIdx: 3, needStart: '', buffer: 0, lead: 1, denom: 100, naiveReserve: 3, unlimited: false, wizDone: false };
  function normalize(s) {
    if (s && s.presetId === 'on' + 'kel') s.presetId = 'g';
    var k, d = new Date();
    s = s && typeof s === 'object' ? s : {};
    for (k in DEFAULTS) if (s[k] == null) s[k] = DEFAULTS[k];
    if (!C.parseISO(s.startDate)) s.startDate = C.iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
    s.tax = Object.assign({ on: false, church: 0, allowance: 1000 }, s.tax || {});
    if (Array.isArray(s.banks)) s.bankCap = s.bankCap ? Object.assign({ on: false, cap: null }, s.bankCap) : { on: false, cap: 100000 };
    else { // saved before bank records (1.5 and older): an emptied field stored 0, which that optimiser read as no limit; keep that meaning
      s.bankCap = Object.assign({ on: false, cap: 100000 }, s.bankCap || {});
      var oldCap = +s.bankCap.cap; s.bankCap.cap = !isFinite(oldCap) ? 100000 : oldCap > 0 ? oldCap : null;
    }
    s.trancheCap = Object.assign({ on: false, max: 6 }, s.trancheCap || {}); // at most `max` new deposits in the plan (pinned ones count)
    s.trancheCap.on = !!s.trancheCap.on; s.trancheCap.max = isFinite(+s.trancheCap.max) && +s.trancheCap.max >= 1 ? Math.min(999, Math.round(+s.trancheCap.max)) : 6;
    s.unlimited = s.unlimited === true; // search on without a time limit after the plan of the usual budgets
    s.weekly = Object.assign({ on: +s.tg > 0 || +s.tgRate > 0, nextDate: '' }, s.weekly || {});
    ['products', 'existing', 'streams', 'oneoffs', 'pins', 'rateEvents'].forEach(function (key) { if (!Array.isArray(s[key])) s[key] = []; s[key].forEach(function (r, i) { if (!r.id) r.id = key[0] + Date.now().toString(36) + i; }); });
    ['overrides', 'stash', 'sec'].forEach(function (key) { if (!s[key] || typeof s[key] !== 'object') s[key] = {}; });
    // parked offers and deposits need ids as well: the catalogue and holdings files name every record by its id
    [['offers', 'products', 'q'], ['deposits', 'existing', 'd']].forEach(function (k) {
      var list = s.stash[k[0]]; if (!Array.isArray(list)) return;
      var taken = {}, n = 0; s[k[1]].concat(list).forEach(function (r) { if (r && r.id) taken[r.id] = 1; });
      list.forEach(function (r) { if (r && typeof r === 'object' && !r.id) { var id; do { id = k[2] + Date.now().toString(36) + (n++); } while (taken[id]); taken[id] = 1; r.id = id; } });
    });
    if (C.scenariosFor(s).indexOf(s.rateScenario) < 0) s.rateScenario = 'current';
    C.syncBanks(s);
    C.checkPlan(s); // values both methods could not calculate with: refused here, so the saved inputs are set aside (loadState) and an import is refused
    s.v = 1;
    return s;
  }
  A.normalize = normalize;
  A.blankState = function (lang) { // nothing entered yet: the app opens on the blank slate
    var d = new Date();
    return normalize({ lang: lang || 'de', presetId: 'custom', startDate: C.iso(d.getFullYear(), d.getMonth() + 1, d.getDate()), weekly: { on: false, nextDate: '' }, sec: { events: false, deposits: false, flows: false, offers: false }, products: [] });
  };
  function loadState() {
    var raw = null;
    try { raw = window.localStorage.getItem(STORE); } catch (e) { /* storage unavailable */ }
    if (raw) {
      try { var o = JSON.parse(raw); if (o && o.v === 1) return normalize(o); } catch (e) { /* not readable by this version */ }
      keepUnreadable(raw);
    }
    if (embedded.state) { try { return normalize(embedded.state); } catch (e) { /* the downloaded file keeps its state; start blank */ } }
    return A.blankState();
  }
  /* An autosave this version cannot read (not JSON, not v: 1, or inputs that syncBanks or checkPlan refuse) is kept
     under its own key, so the next save does not destroy it. When the copy cannot be written (the storage is full), the text is held here instead and nothing is saved over the
     original until the reader has saved it as a file or discarded it: see write(). */
  var held = null, HELD = ':held';
  function keepUnreadable(raw) {
    try {
      var ls = window.localStorage, prefix = STORE + ':unreadable:', i, k;
      for (i = 0; i < ls.length; i++) { k = ls.key(i); if (k && k.indexOf(prefix) === 0 && ls.getItem(k) === raw) { A.unreadableSave = k; return; } }
      k = prefix + new Date().toISOString(); ls.setItem(k, raw);
      if (ls.getItem(k) !== raw) throw new Error('not stored');
      A.unreadableSave = k;
    } catch (e) { held = raw; A.unreadableSave = HELD; }
  }
  /* The copies set aside so far (this start's or an earlier one's), for the notice on the start screen: the newest
     first. `text` reads one, `drop` deletes it. Storage that cannot be read reports none. */
  A.setAside = {
    HELD: HELD, // the key of a text that is held in memory because no copy could be written
    list: function () {
      var out = [], prefix = STORE + ':unreadable:';
      try { var ls = window.localStorage, i, k; for (i = 0; i < ls.length; i++) { k = ls.key(i); if (k && k.indexOf(prefix) === 0) out.push(k); } } catch (e) { /* storage unavailable */ }
      return (held != null ? [HELD] : []).concat(out.sort().reverse()); // the key ends in the ISO time it was set aside
    },
    text: function (k) { if (k === HELD) return held; try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    drop: function (k) {
      if (k === HELD) held = null; else { try { window.localStorage.removeItem(k); } catch (e) { /* ignore */ } }
      if (A.unreadableSave === k) A.unreadableSave = null;
    }
  };
  A.state = loadState();
  var saveTimer = null;
  function write() { if (held != null) return; try { window.localStorage.setItem(STORE, JSON.stringify(A.state)); } catch (e) { /* ignore */ } }
  A.save = function (now) { clearTimeout(saveTimer); if (now === true) write(); else saveTimer = setTimeout(write, 300); }; // now: at once, not after the usual pause
})();
