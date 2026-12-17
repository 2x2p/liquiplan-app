/* ===== main.js: JSON dialogs, event wiring and start-up ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, $ = A.$, t = A.t;
  var stamp = A.stamp; // export.js

  // ---------- JSON dialogs ----------
  var modalApply = null, modalName = 'daten.json';
  function openModal(title, hint, text, fileName, onApply) {
    $('modalBankSelect').classList.add('hide'); $('modalTitle').textContent = title; $('modalHint').textContent = hint; $('modalText').value = text; modalApply = onApply; modalName = fileName;
    $('modalApply').classList.toggle('hide', !onApply); $('modalFile').classList.toggle('hide', !onApply); $('modalFile').value = '';
    behind(true); $('modal').classList.add('open'); $('modalText').focus();
  }
  A.openJsonModal = openModal;
  function behind(on) { [document.querySelector('.top'), $('wizard'), $('shell')].forEach(function (n) { if (n) n.inert = on; }); } // as the progress dialog does
  function closeModal() {
    if (!$('modal').classList.contains('open')) return;
    $('modal').classList.remove('open'); behind(false);
    try { $('btnMenu').focus(); } catch (e) { /* ignore */ } // back to where the dialog was opened from
  }
  /* ---------- why an import was refused, in the reader's language ----------
     The core throws errors with an English message, a `code` and `info` (names, not ids); the app's own refusals
     carry a text key. Each code has a key "imp_<code>" in de.js and en.js. */
  function refusal(key, vars) { var e = new Error(key); e.key = key; e.vars = vars; return e; }
  function fileKind(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
    if (obj.format === 'liquiplan-bank-catalogue') return 'catalogue';
    if (obj.format === 'liquiplan-holdings') return 'holdings';
    if (LP.core.isLegacyRates(obj)) return 'rates';
    if (LP.wizardJson.is(obj) || (obj.format == null && (Array.isArray(obj.products) || (obj.state && typeof obj.state === 'object')))) return 'plan';
    return '';
  }
  function quote(s) { return t('imp_q', { s: s }); } // a name in the language's quotation marks
  function productName(p) {
    if (!p) return quote(t('imp_unknownProduct'));
    var label = String(p.label || '').trim();
    return quote([p.bank || t('bim_unassigned')].concat(label ? [label] : [], p.term ? [p.term === 1 ? t('imp_month') : t('imp_months', { n: p.term })] : []).join(' · '));
  }
  function holdingName(h) {
    if (!h) return quote(t('imp_unknownHolding'));
    var label = String(h.label || '').trim(), parts = label ? [label] : [];
    if (h.bank) parts.push(h.bank);
    if (h.amount != null) parts.push(A.eur(h.amount));
    return quote(parts.join(' · ') || t('imp_unknownHolding'));
  }
  function monthName(s) { var d = LP.core.parseISO(s); return d && d.m >= 1 && d.m <= 12 ? A.monthLabel({ y: d.y, m: d.m }, true) : String(s || '?'); }
  function choices(keys) { return keys.map(function (k) { return quote(t(k)); }).join(', '); } // what a select of the app offers, by its labels
  function explain(e) {
    if (e && e.key) return t(e.key, e.vars);
    var i = (e && e.info) || {}, key = e && e.code ? 'imp_' + e.code : '';
    if (key && !i.name && LP.i18n.de[key + 'Anon'] != null) key += 'Anon'; // a bank entry without a usable name
    if (key && LP.i18n.de[key] != null) return t(key, { name: quote(i.name || ''), bank: quote(i.bank || t('bim_unassigned')), product: productName(i.product), holding: holdingName(i.holding), month: monthName(i.month), merge: t('bim_importMerge'), banks: t('bim_banksProducts'),
      date: i.date ? A.dateStr(LP.core.parseISO(i.date)) : '', convs: choices(['conv_simple', 'conv_annual', 'conv_compound', 'conv_quarterly']), freqs: choices(['fre_monthly', 'fre_quarterly', 'fre_annual']) });
    if (e && e.name === 'Error' && e.message) return e.message; // a plain error without a code: its own words
    return t('imp_badFile'); // a JavaScript error (TypeError and the like) is never shown as such
  }
  function applyState(obj, ask) { // accepts our own state or the wizard JSON of specification G; nothing is changed unless the whole input is valid
    var kind = fileKind(obj);
    if (kind === 'catalogue' || kind === 'rates') throw refusal('imp_isCatalogue', { a: t('bim_importMerge'), b: t('bim_importReplace') });
    if (kind === 'holdings') throw refusal('imp_isHoldings', { a: t('bim_holdImport') });
    if (LP.wizardJson.is(obj)) {
      // version 1 (or none) of the predecessor's format is read as 1.5 read it; later versions are a different format
      if (obj.version != null && String(obj.version) !== '1') throw refusal('bim_wrongSpec', { v: String(obj.version).slice(0, 20) });
      obj = LP.wizardJson.read(obj);
    } else if (obj && obj.state && typeof obj.state === 'object') obj = obj.state;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !Array.isArray(obj.products)) throw refusal('imp_badPlan');
    var next;
    try { next = A.normalize(JSON.parse(JSON.stringify(obj))); next.lang = A.lang; next.wizDone = A.state.wizDone; }
    catch (e) { throw planError(e); }
    if (ask) { // asked only once the file has been read and shown without error; No changes nothing
      try { renders(next); } catch (e2) { throw planError(e2); }
      if (!ask()) return false;
    }
    try { commit(next); } catch (e3) { throw planError(e3); }
  }
  function planError(e) { return e && typeof e.code === 'string' ? e : refusal('imp_badPlan'); } // a plan that cannot be read or shown: one clear message
  A.applyState = function (obj) { applyState(obj); }; // from code: no question
  // The blank start is replaced without a question. Anything entered or loaded counts as data, a changed setting and a parked record included;
  // the language, the start date (today's on a blank start) and the wizard's own switches do not.
  function isBlank(s) {
    var skip = { lang: 1, wizDone: 1, presetId: 1, startDate: 1, sec: 1, stash: 1 }, stash = s.stash || {};
    function sorted(v) { return Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.keys(v).sort().reduce(function (o, k) { o[k] = sorted(v[k]); return o; }, {}) : v; }
    function inputs(x) { var o = {}; Object.keys(x).forEach(function (k) { if (!skip[k]) o[k] = x[k]; }); return JSON.stringify(sorted(o)); }
    function empty(v) { return !v || (Array.isArray(v) ? !v.length : typeof v === 'object' ? Object.keys(v).every(function (k) { return !v[k]; }) : false); }
    return inputs(s) === inputs(A.blankState(s.lang)) && Object.keys(stash).every(function (k) { return empty(stash[k]); });
  }
  function importPlan(obj) { return applyState(obj, function () { return isBlank(A.state) || window.confirm(t('imp_planConfirm')); }); }
  function renders(next) { // shows `next` and then the current state again, so that a state that cannot be shown is refused before any question
    var prev = A.state; A.state = next;
    try { A.renderStatic(); A.renderSide(); A.wizard.render(); }
    finally { A.state = prev; A.renderStatic(); A.renderSide(); A.wizard.render(); }
  }
  // Partial imports are validated against a copy of the current state before it is replaced.
  function applyPartial(next) { commit(next); }
  // An import replaces the state only if the new state also renders; otherwise the previous state comes back and nothing is saved.
  function commit(next) {
    var prev = A.state;
    if (LP.presetIds.indexOf(next.presetId) >= 0) next.presetId = 'custom';
    A.state = next;
    try { A.renderStatic(); A.renderSide(); A.wizard.render(); }
    catch (e) { A.state = prev; A.renderStatic(); A.renderSide(); A.wizard.render(); throw e; }
    A.save(); A.markStale(); // imported inputs wait for "Optimieren" like any other change
  }
  function exportBanks(id) {
    var b = A.state.banks.find(function (q) { return q.id === id; });
    openModal(t(b ? 'bim_exportBank' : 'bim_exportAll'), t('bim_exportHint'),
      JSON.stringify(LP.core.bankCatalogue(A.state, id), null, 2),
      b ? 'liquiplan-bank-' + (b.name.replace(/[^a-zA-Z0-9_-]+/g, '-') || b.id) + '.json' : 'liquiplan-banks.json', null);
  }
  function selectBankExport() {
    if (!A.state.banks.length) { A.toast(t('bim_noBanks'), true); return; }
    openModal(t('bim_exportBank'), t('bim_chooseBank'), '', 'liquiplan-bank.json', null);
    var select = $('modalBankSelect'); select.innerHTML = '';
    A.bankOptions().forEach(function (b) {
      var o = document.createElement('option'); o.value = b[0]; o.textContent = b[1]; select.appendChild(o);
    });
    select.setAttribute('aria-label', t('f_bank')); select.classList.remove('hide');
    function update() {
      var b = A.state.banks.find(function (q) { return q.id === select.value; });
      $('modalText').value = JSON.stringify(LP.core.bankCatalogue(A.state, b.id), null, 2);
      modalName = 'liquiplan-bank-' + (b.name.replace(/[^a-zA-Z0-9_-]+/g, '-') || b.id) + '.json';
    }
    select.onchange = update; update();
  }
  // How many banks and products of `old` come out of an import with other values (a product's parked or active place is not a value).
  function overwritten(old, next) {
    function bank(b) { return JSON.stringify([b.name, b.cap == null ? null : +b.cap,b.referenceBankId||null,b.incomingDays||0,b.outgoingDays||0,b.dayConvention||'WEEKDAY',b.groupId||null,b.groupCap==null?null:+b.groupCap]); }
    function product(p) { return JSON.stringify([p.bankId, p.label || '', +p.term || 0, +p.rate || 0, +p.min || 0, +p.max || 0, p.conv || 'simple', p.on !== false, +p.procDays || 0]); }
    function all(s) { return s.products.concat((s.stash && s.stash.offers) || []); }
    function count(a, b, sig) { return a.filter(function (x) { var y = b.filter(function (q) { return q.id === x.id; })[0]; return y && sig(x) !== sig(y); }).length; }
    return { b: count(old.banks, next.banks, bank), p: count(all(old), all(next), product) };
  }
  function importBanks(mode) {
    openModal(t(mode === 'merge' ? 'bim_importMerge' : 'bim_importReplace'),
      t(mode === 'merge' ? 'bim_mergeHint' : 'bim_replaceHint'), '', 'liquiplan-banks.json', function (obj) {
        var kind = fileKind(obj);
        if (kind === 'holdings') throw refusal('imp_isHoldings', { a: t('bim_holdImport') });
        if (kind === 'plan') throw refusal('imp_isPlan', { a: t('imJson') });
        var legacy = kind === 'rates';
        if (legacy) obj = LP.core.legacyRatesCatalogue(A.state, obj);
        var next = LP.core.importBankCatalogue(A.state, obj, mode), renamed = obj.banks.filter(function (b) {
          return A.state.banks.some(function (x) { return x.id === b.id && x.name !== b.name; });
        }).map(function (b) {
          return A.state.banks.find(function (x) { return x.id === b.id; }).name + ' → ' + b.name;
        });
        if (legacy) { // one question that says what a 1.5 rates file changes and what it leaves alone
          if (!window.confirm(t(mode === 'merge' ? 'imp_ratesMerge' : 'imp_ratesReplace') + (renamed.length ? '\n\n' + t('imp_ratesRename') + '\n' + renamed.join('\n') : ''))) return false;
        } else if (mode === 'merge') { // one question, and only when the file changes a record that is already there
          var ch = overwritten(A.state, next);
          if ((ch.b || ch.p) && !window.confirm(t('bim_confirmMerge', ch) + (renamed.length ? '\n\n' + t('bim_confirmRename') + '\n' + renamed.join('\n') : ''))) return false;
        } else {
          if (renamed.length && !window.confirm(t('bim_confirmRename') + '\n' + renamed.join('\n'))) return false;
          if (!window.confirm(t('bim_confirmReplace'))) return false;
        }
        applyPartial(next);
      });
  }

  // ---------- a saved plan that could not be read (ui/state.js set it aside) ----------
  function asideKey() { return A.unreadableSave || A.setAside.list()[0] || null; }
  // Why a copy was set aside, when this version can say it: saved inputs that the plan's rule refuses (core.checkPlan,
  // through A.normalize) are named like a refused import. Not JSON, another version, or a fault without a code: no reason.
  function asideReason(k) {
    var o; try { o = JSON.parse(A.setAside.text(k) || ''); } catch (e) { return ''; }
    if (!o || typeof o !== 'object' || o.v !== 1) return '';
    try { A.normalize(o); } catch (e2) { return e2 && typeof e2.code === 'string' ? t('imp_asideWhy', { e: explain(e2) }) : ''; }
    return '';
  }
  function syncAside() {
    var k = asideKey(), p = $('asideNote').querySelector('p'), key = k === A.setAside.HELD ? 'unr_textHeld' : 'unr_text';
    p.setAttribute('data-i18n', key); p.textContent = t(key); $('asideNote').classList.toggle('hide', !k);
    var why = $('asideWhy'), reason = k ? asideReason(k) : '';
    if (!why) { why = document.createElement('p'); why.id = 'asideWhy'; p.insertAdjacentElement('afterend', why); }
    why.textContent = reason; why.classList.toggle('hide', !reason);
    return k;
  }
  A.syncAside = syncAside; // for the checks (scripts/check-bank-import.mjs)
  function saveAside() {
    var k = asideKey(); if (!k) return;
    var text = A.setAside.text(k) || '', json = true, when = String(k.split(':unreadable:')[1] || new Date().toISOString()).replace(/\D/g, '').slice(0, 12); // yyyymmddhhmm of setting it aside
    try { JSON.parse(text); } catch (e) { json = false; }
    A.saveFile(t('unr_file') + '_' + when + (json ? '.json' : '.txt'), text, json ? 'application/json' : 'text/plain');
  }
  function dropAside() { // the autosave may still hold the same unreadable text: the current plan takes its place, or the next start would set it aside again
    var k = asideKey(); if (!k || !window.confirm(t('unr_confirm'))) return;
    A.setAside.drop(k); A.save(true); syncAside();
  }

  // ---------- events ----------
  function isNarrow() { return window.matchMedia('(max-width: 1100px)').matches; }
  function syncInputsBtn() { var sh = $('shell'), open = isNarrow() ? sh.classList.contains('drawer') : !sh.classList.contains('side-off'); $('btnInputs').setAttribute('aria-expanded', open ? 'true' : 'false'); }
  function toggleSide(force) {
    var sh = $('shell');
    if (isNarrow()) sh.classList.toggle('drawer', force != null ? force : !sh.classList.contains('drawer'));
    else sh.classList.toggle('side-off', force != null ? !force : !sh.classList.contains('side-off'));
    syncInputsBtn();
    A.resizeCharts();
  }
  function setLang(l) { A.lang = l; A.state.lang = l; A.save(); A.renderStatic(); A.renderSide(); A.renderAll(); A.onSolverInfo(); A.wizard.render(); A.replay.render(); A.handbook.render(); syncAside(); }
  function wire() {
    $('btnInputs').onclick = function () { toggleSide(); };
    $('btnCloseSide').onclick = function () { toggleSide(false); }; $('scrim').onclick = function () { toggleSide(false); };
    $('selPreset').onchange = function () {
      var id = $('selPreset').value; if (LP.presetIds.indexOf(id) < 0) return;
      var keep = { lang: A.lang, done: A.state.wizDone };
      A.state = A.normalize(LP.presets[id]()); A.state.lang = keep.lang; A.state.wizDone = keep.done;
      A.save(); A.fillSelects(); A.renderSide(); A.wizard.render(); A.markStale();
    };
    $('selScenario').onchange = function () { A.state.rateScenario = $('selScenario').value; A.save(); A.markStale(); };
    $('btnOptimize').onclick = function () { A.run(); }; $('btnStaleRun').onclick = function () { A.run(); };
    $('emptyWizard').onclick = function () { A.wizard.show(0); };
    $('asideSave').onclick = saveAside; $('asideDrop').onclick = dropAside;
    $('emptyExample').onclick = function () { // load the demo scenario; the analysis waits for "Optimieren"
      var keep = A.lang; A.state = A.normalize(LP.presets.demo()); A.state.lang = keep; A.state.wizDone = true;
      A.save(); A.renderStatic(); A.renderSide(); A.markStale(); // ready to calculate; "Optimieren" starts it
    };
    $('langDe').onclick = function () { setLang('de'); }; $('langEn').onclick = function () { setLang('en'); };
    var THEME = 'liquiditaetsplaner:theme';
    var sysDark = window.matchMedia('(prefers-color-scheme: dark)');
    function isDark() { var a = document.documentElement.getAttribute('data-theme'); return a ? a === 'dark' : sysDark.matches; }
    function syncTheme() { $('themeSwitch').setAttribute('aria-checked', isDark() ? 'true' : 'false'); }
    $('themeSwitch').onclick = function () { // two states; matching the system again means "follow the system" from then on
      var next = isDark() ? 'light' : 'dark', sys = sysDark.matches ? 'dark' : 'light';
      if (next === sys) document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', next);
      try { if (next === sys) window.localStorage.removeItem(THEME); else window.localStorage.setItem(THEME, next); } catch (e) { /* not remembered */ }
      syncTheme(); // the charts re-read their colours through the data-theme observer below
    };
    try { sysDark.addEventListener('change', syncTheme); } catch (e) { /* ignore */ }
    syncTheme();
    var menu = $('menuExport');
    function closeMenu() { menu.classList.remove('open'); $('btnMenu').setAttribute('aria-expanded', 'false'); } // the button's state follows the menu
    $('btnMenu').onclick = function (e) { e.stopPropagation(); var op = menu.classList.toggle('open'); $('btnMenu').setAttribute('aria-expanded', op); };
    document.addEventListener('click', function (e) { if (!menu.contains(e.target)) closeMenu(); });
    $('btnDlHtml').onclick = function () { closeMenu(); A.saveFile('Liquiditaetsplaner_' + stamp() + '.html', A.buildHtml(), 'text/html'); };
    $('btnDlXlsx').onclick = function () { closeMenu(); A.exportXlsx(); };
    $('btnDlResultJson').onclick = function () { closeMenu(); A.exportResultJson(); };
    $('btnDlJson').onclick = function () { closeMenu(); openModal(t('stateTitle'), t('stateHint'), JSON.stringify(A.state, null, 2), 'Liquiditaetsplan_' + stamp() + '.json', null); };
    $('btnImJson').onclick = function () { closeMenu(); openModal(t('stateTitle'), t('stateHint'), '', 'Liquiditaetsplan.json', importPlan); };
    $('btnBankMerge').onclick=function(){closeMenu();importBanks('merge');};
    $('btnBankReplace').onclick=function(){closeMenu();importBanks('replace');};
    $('btnBankExport').onclick=function(){closeMenu();exportBanks();};
    $('btnBankSingle').onclick=function(){closeMenu();selectBankExport();};
    $('btnHoldingsExport').onclick=function(){closeMenu();openModal(t('bim_holdExport'),t('bim_holdHint'),JSON.stringify(LP.core.holdingsJSON(A.state),null,2),'liquiplan-holdings.json',null);};
    $('btnHoldingsImport').onclick=function(){closeMenu();openModal(t('bim_holdImport'),t('bim_holdHint'),'','liquiplan-holdings.json',function(obj){
      var kind = fileKind(obj);
      if (kind === 'catalogue' || kind === 'rates') throw refusal('imp_isCatalogue', { a: t('bim_importMerge'), b: t('bim_importReplace') });
      if (kind === 'plan') throw refusal('imp_isPlan', { a: t('imJson') });
      var next=LP.core.importHoldings(A.state,obj);if(!window.confirm(t('bim_holdConfirm')))return false;applyPartial(next);});};
    $('modalClose').onclick = closeModal;
    $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) closeModal(); });
    $('modalCopy').onclick = function () {
      var ta = $('modalText');
      function fallback() { ta.select(); try { document.execCommand('copy'); A.toast(t('copied')); } catch (e) { /* the text stays selected for a manual copy */ } }
      try { navigator.clipboard.writeText(ta.value).then(function () { A.toast(t('copied')); }, fallback); } catch (e) { fallback(); }
    };
    $('modalSave').onclick = function () { A.saveFile(modalName, $('modalText').value, 'application/json'); };
    $('modalApply').onclick = function () {
      var obj;
      try { obj = JSON.parse($('modalText').value); } catch (e) { A.toast(t('badJson', { e: e.message }), true); return; } // not JSON at all
      try { if (modalApply(obj) === false) return; } catch (e2) { A.toast(t('imp_refused', { e: explain(e2) }), true); return; } // read, then refused: nothing changed
      closeModal(); A.toast(t('imported'));
    };
    $('modalFile').onchange = function () { var f = $('modalFile').files[0]; if (!f) return; var rd = new FileReader(); rd.onload = function () { $('modalText').value = String(rd.result || ''); }; rd.readAsText(f); };
    $('wfYear').onclick = function () { A.wf.mode = 'y'; A.wf.idx = 0; A.renderWf(); }; $('wfMonth').onclick = function () { A.wf.mode = 'm'; A.wf.idx = 0; A.renderWf(); };
    $('wfSel').onchange = function () { A.wf.idx = +$('wfSel').value; A.renderWf(); };
    $('wfPrev').onclick = function () { A.wf.idx = Math.max(0, A.wf.idx - 1); A.renderWf(); }; $('wfNext').onclick = function () { A.wf.idx++; A.renderWf(); };
    $('actShowMat').onchange = function () { A.renderActions(); };
    $('ladYear').onclick = function () { A.lad.mode = 'year'; A.lad.open = null; A.renderLadder(); }; $('ladAll').onclick = function () { A.lad.mode = 'all'; A.lad.open = null; A.renderLadder(); };
    $('ladXlsx').onclick = function () { A.exportLadderXlsx(); };
    $('btnResetOv').onclick = function () { A.resetOverrides(); };
    $('btnSelftest').onclick = function () { A.selftest(); };
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeModal(); closeMenu(); if (isNarrow()) toggleSide(false); } });
    var rz = null; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(A.resizeCharts, 150); });
    // re-colour the charts when the viewer switches between light and dark
    var th = null, recolor = function () { clearTimeout(th); th = setTimeout(function () { A.renderAll(); A.replay.render(); }, 60); };
    try { new MutationObserver(recolor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); } catch (e) { /* ignore */ }
    try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', recolor); } catch (e2) { /* ignore */ }
  }

  // ---------- start ----------
  wire();
  window.__echartsReady = function () { A.renderAll(); };
  A.renderStatic(); A.renderSide(); A.renderAll(); syncAside();
  if (isNarrow()) $('shell').classList.remove('drawer');
  syncInputsBtn(); window.addEventListener('resize', syncInputsBtn);
  A.solver.start(); // warms up the solver only; nothing is calculated until "Optimieren" is pressed
})();
