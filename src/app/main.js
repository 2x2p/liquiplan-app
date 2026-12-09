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
  function applyState(obj) { // accepts our own state or the wizard JSON of specification G; nothing is changed unless the whole input is valid
    if (obj && (obj.format === 'liquiplan-bank-catalogue' || obj.format === 'liquiplan-holdings' || LP.core.isLegacyRates(obj))) throw new Error(t('bim_wrongFile'));
    if (LP.wizardJson.is(obj)) {
      // version 1 (or none) of the predecessor's format is read as 1.5 read it; later versions are a different format
      if (obj.version != null && String(obj.version) !== '1') throw new Error(t('bim_wrongSpec', { v: String(obj.version).slice(0, 20) }));
      obj = LP.wizardJson.read(obj);
    } else if (obj && obj.state && typeof obj.state === 'object') obj = obj.state;
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.products)) throw new Error('products');
    var next = A.normalize(JSON.parse(JSON.stringify(obj))); next.lang = A.lang; next.wizDone = A.state.wizDone;
    commit(next);
  }
  A.applyState = applyState;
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
  function importBanks(mode) {
    openModal(t(mode === 'merge' ? 'bim_importMerge' : 'bim_importReplace'),
      t(mode === 'merge' ? 'bim_mergeHint' : 'bim_replaceHint'), '', 'liquiplan-banks.json', function (obj) {
        var legacy = LP.core.isLegacyRates(obj);
        if (legacy) obj = LP.core.legacyRatesCatalogue(A.state, obj);
        var next = LP.core.importBankCatalogue(A.state, obj, mode), renamed = obj.banks.filter(function (b) {
          return A.state.banks.some(function (x) { return x.id === b.id && x.name !== b.name; });
        }).map(function (b) {
          return A.state.banks.find(function (x) { return x.id === b.id; }).name + ' → ' + b.name;
        });
        if (legacy) { // one question that says what a 1.5 rates file changes and what it leaves alone
          if (!window.confirm(t(mode === 'merge' ? 'imp_ratesMerge' : 'imp_ratesReplace') + (renamed.length ? '\n\n' + t('imp_ratesRename') + '\n' + renamed.join('\n') : ''))) return false;
        } else {
          if (renamed.length && !window.confirm(t('bim_confirmRename') + '\n' + renamed.join('\n'))) return false;
          if (mode === 'replace' && !window.confirm(t('bim_confirmReplace'))) return false;
        }
        applyPartial(next);
      });
  }

  // ---------- a saved plan that could not be read (ui/state.js set it aside) ----------
  function asideKey() { return A.unreadableSave || A.setAside.list()[0] || null; }
  function syncAside() { var k = asideKey(); $('asideNote').classList.toggle('hide', !k); return k; }
  function saveAside() {
    var k = asideKey(); if (!k) return;
    var text = A.setAside.text(k) || '', json = true, when = String(k.split(':unreadable:')[1] || '').replace(/\D/g, '').slice(0, 12); // yyyymmddhhmm of setting it aside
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
  function setLang(l) { A.lang = l; A.state.lang = l; A.save(); A.renderStatic(); A.renderSide(); A.renderAll(); A.onSolverInfo(); A.wizard.render(); A.replay.render(); A.handbook.render(); }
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
    $('btnDlJson').onclick = function () { closeMenu(); openModal(t('stateTitle'), t('stateHint'), JSON.stringify(A.state, null, 2), 'Liquiditaetsplan_' + stamp() + '.json', null); };
    $('btnImJson').onclick = function () { closeMenu(); openModal(t('stateTitle'), t('stateHint'), '', 'Liquiditaetsplan.json', applyState); };
    $('btnBankMerge').onclick=function(){closeMenu();importBanks('merge');};
    $('btnBankReplace').onclick=function(){closeMenu();importBanks('replace');};
    $('btnBankExport').onclick=function(){closeMenu();exportBanks();};
    $('btnBankSingle').onclick=function(){closeMenu();selectBankExport();};
    $('btnHoldingsExport').onclick=function(){closeMenu();openModal(t('bim_holdExport'),t('bim_holdHint'),JSON.stringify(LP.core.holdingsJSON(A.state),null,2),'liquiplan-holdings.json',null);};
    $('btnHoldingsImport').onclick=function(){closeMenu();openModal(t('bim_holdImport'),t('bim_holdHint'),'','liquiplan-holdings.json',function(obj){var next=LP.core.importHoldings(A.state,obj);if(!window.confirm(t('bim_holdConfirm')))return false;applyPartial(next);});};
    $('modalClose').onclick = closeModal;
    $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) closeModal(); });
    $('modalCopy').onclick = function () {
      var ta = $('modalText');
      function fallback() { ta.select(); try { document.execCommand('copy'); A.toast(t('copied')); } catch (e) { /* the text stays selected for a manual copy */ } }
      try { navigator.clipboard.writeText(ta.value).then(function () { A.toast(t('copied')); }, fallback); } catch (e) { fallback(); }
    };
    $('modalSave').onclick = function () { A.saveFile(modalName, $('modalText').value, 'application/json'); };
    $('modalApply').onclick = function () { try { if (modalApply(JSON.parse($('modalText').value)) === false) return; closeModal(); A.toast(t('imported')); } catch (e) { A.toast(t('badJson', { e: e.message }), true); } };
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
