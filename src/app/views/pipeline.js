/* ===== views/pipeline.js: optimisation pipeline (solve and verify the chosen scenario, show it, then the other rate scenarios) ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, V = LP.views, C = LP.core, SIM = LP.sim, $ = A.$, t = A.t, esc = A.esc;
  var hasData = V.hasData; // shared.js
  var RS = V.RS, runStep = V.runStep, runOpen = V.runOpen, runClose = V.runClose, runFinish = V.runFinish; // progress.js
  var renderAll = V.renderAll; // render.js
  var renderScen = V.renderScen; // scenarios.js
  var lad = V.lad; // ladder.js

  var runSeq = 0, debounce = null;
  /* Whether a run that includes FIFORev also calculates the other rate scenarios: every scenario is another run per
     method, so it is asked for (in the inputs and in the progress dialog). A run of the optimiser alone always compares,
     as in 1.6. A session-only preference, not part of a plan or an example. */
  A.compareRates = false;
  A.setCompareRates = function (on) {
    A.compareRates = !!on;
    var input = $('in-compare-rates'); if (input) input.checked = A.compareRates;
    $('runCompareRates').checked = A.compareRates;
    if (RS.open) V.paintRun();
  };

  A.schedule = function (delay) { clearTimeout(debounce); debounce = setTimeout(A.run, delay == null ? 700 : delay); };
  function summarize(P, sim, base) { return { T: sim.Tstar, Ttg: base.tg.Tstar, Tnv: base.naive.Tstar, interest: sim.interestToT, H: P.H }; }
  function baselines(P) { return { tg: SIM.allTagesgeld(P), naive: SIM.naive(P) }; }
  /* Optimise + verify one state; used by the main run, the scenarios and the self-test. `unlimited` (main run only):
     search on without a time limit once the plan of the usual budgets stands. */
  A.solveState = async function (state, over, timeScale, onProgress, unlimited) {
    var P = C.prepare(state, over), base = baselines(P), hint = SIM.run(P, SIM.withPins(P, [])).Tstar;
    var res = await A.solver.solve(state, over, { integer: true, loHint: hint, timeScale: timeScale || 1, unlimited: !!unlimited, workerOnly: !!(over && over.rateScenario) }, onProgress);
    var ver = SIM.verify(P, res);
    if (res.interim) { // a search ended by hand: its best plan must pass like any other; if it does not, the plan of the usual budgets stands
      var first = res.interim; delete res.interim;
      if (!ver.ok) { res = Object.assign({}, first, { stages: Object.assign({}, first.stages, { unlimited: 'stopped' }) }); ver = SIM.verify(P, res); }
    }
    return { P: P, res: res, ver: ver, sim: ver.sim, base: base };
  };
  /* A run that cannot calculate, in words. The errors prepare() (with holdingPayout and settlementDate) and the FIFORev
     adapter raise are English sentences for developers; the known ones become a sentence that names the record where
     the error tells it, any other one a general sentence with the technical text after it. */
  var ERRORS = [
    [/^Contract opening must precede maturity: (.+)$/, 'err_openingMat'], [/^Invalid contract opening date: (.+)$/, 'err_openingDate'],
    [/^Existing contract opening follows snapshot: (.+)$/, 'err_openingStart'], [/^Invalid exact maturity payout: (.+)$/, 'err_payout'],
    [/^Invalid processing days$/, 'err_days'], [/^Reference bank cycle$/, 'err_routeCycle'], [/^Unknown reference bank$/, 'err_routeUnknown'],
    [/^Conflicting group caps$/, 'err_groupCaps'], [/^(?:FIFORev adapter: )?invalid savings credit interval$/i, 'err_credit'],
    [/^Unknown (?:savings |current account )?bank ID\b/, 'err_bank'], [/^FIFORev adapter: (?:unknown current-account bank|unassigned bank for .*)$/, 'err_bank']];
  function holdingName(id) {
    var x = (A.state.existing || []).filter(function (h) { return h && h.id === id; })[0];
    return t('imp_q', { s: x ? (x.label || t('newExist')) : id });
  }
  function errorText(e) {
    var m = String(e && e.message || e || '').trim();
    for (var i = 0; i < ERRORS.length; i++) { var hit = ERRORS[i][0].exec(m); if (hit) return t(ERRORS[i][1], { p: hit[1] ? holdingName(hit[1]) : '' }); }
    return t('err_other', { m: m || '–' });
  }
  /* The run ended in an error. Whatever happens next, the app is usable again: not busy, no dialog, a badge that says so,
     the reason in the box above the tiles. A result that was on screen stays (marked out of date when the inputs had
     changed since); without one, the tiles say that no plan is shown. `lines`: the sentences, one per method if they differ. */
  var failure = null; // the errors of the last failed run ({ items: [{ kind, m }] }), so that the box follows a change of language
  function failureLines() {
    var lines = failure.items.map(function (x) { return errorText(x.m); });
    if (lines.every(function (l) { return l === lines[0]; })) return [lines[0]]; // both methods stopped at the same input: one sentence
    return failure.items.map(function (x, i) { return V.engineName(x.kind) + ': ' + lines[i]; });
  }
  function paintFailure() {
    var n = $('verifyError'); if (!failure || n.classList.contains('hide')) { failure = null; return; }
    n.innerHTML = '<strong>' + esc(t('err_title')) + '</strong><br>' + failureLines().map(esc).join('<br>') + '<br>' + esc(t(A.view ? 'err_kept' : 'err_fix'));
  }
  function runFailed(items) { // items: [{ kind ('milp' | 'fifo'), m: the error or its message }]
    A.busy = false; A.activeRateScenario = null; runClose(); $('progressBar').style.width = '0';
    if (A.view) { if (RS.wasStale) { A.stale = true; $('main').classList.add('stale'); $('staleNote').classList.remove('hide'); } }
    else { A.lastError = 'solve'; fresh(); }
    failure = { items: items.map(function (x) { return { kind: x.kind, m: String(x.m && x.m.message || x.m || '') }; }) };
    $('verifyError').classList.remove('hide'); paintFailure();
    try { renderAll(); } catch (e2) { /* the box above says what is wrong; a view that cannot draw these inputs stays as it was */ }
    var b = $('solverBadge'); b.className = 'badge err'; $('solverText').textContent = t('s_failed'); b.title = t('s_failed') + ': ' + failureLines().join(' ');
    $('btnOptimize').disabled = !hasData(A.state); $('btnOptimize').classList.toggle('due', hasData(A.state));
    A.replay.sync(); A.syncLadXlsx(); V.syncCompareButton();
  }
  V.runErrorText = errorText; V.runFailed = runFailed; V.paintFailure = paintFailure;

  var STAGE_PCT = { search: 30, wealthLP: 45, tieLP: 52, milp: 60, milp2: 72, tie: 80, cap: 86, slack: 92, more: 95 };
  function setBusy(on, text, pct) {
    A.busy = on;
    var b = $('solverBadge'); b.className = 'badge ' + (on ? 'busy' : (A.view ? 'ok' : (A.lastError ? 'err' : '')));
    $('solverText').textContent = text; $('solverBadge').title = text;
    $('progressBar').style.width = on ? (pct || 8) + '%' : '0';
    $('btnOptimize').disabled = !hasData(A.state); // greyed out until there is something to optimise
    A.replay.sync(); A.syncLadXlsx(); V.syncCompareButton();
  }
  function badgeDone(ms) {
    if (!hasData(A.state)) { setBusy(false, t('e_status')); $('solverBadge').title = t('e_status'); return; } // nothing to plan with (an older result may still be in memory)
    if (!A.view && !A.lastError) { setBusy(false, t('s_notRun')); $('solverBadge').title = t('s_notRun'); return; } // waiting for "Optimieren"
    if (A.view && A.stale) { setBusy(false, t('s_stale')); $('solverBadge').className = 'badge'; $('solverBadge').title = t('s_stale'); return; } // the result on screen no longer fits the inputs (also after a change of language)
    if (failure && !$('verifyError').classList.contains('hide')) { setBusy(false, t('s_failed')); $('solverBadge').className = 'badge err'; $('solverBadge').title = t('s_failed') + ': ' + failureLines().join(' '); return; } // the last run failed: the box says why
    if (ms == null && A.view) ms = A.view.ms; // the time of the plan on screen, also after a worker restart
    var fifo = !!(A.view && A.view.engine === 'fifo'), notes = fifo && A.view.diagnostics && A.view.diagnostics.notes && A.view.diagnostics.notes.caps.length; // a bank above its limit: checked, but with notes
    var name = (fifo ? t('fre_nameFifo') : A.solver.info.solver) || '…', secs = ms ? ' · ' + new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(ms / 1000) + ' s' : '', ver = t(notes ? 'fre_verifiedNotes' : 's_verified');
    var full = (fifo ? name : t('s_ready') + ': ' + name) + (A.view ? ' · ' + ver + secs : ''); // "Solver: HiGHS", but a plan from FIFORev is named by its method
    setBusy(false, A.view ? ver.charAt(0).toUpperCase() + ver.slice(1) + secs : full); // identify the displayed result, not the next-run selection
    $('solverBadge').title = full;
  }
  A.onSolverInfo = function () { if (!A.busy) badgeDone(); A.renderChainInfo(); };
  A.markStale = function () { // inputs changed: no calculation until "Optimieren" is pressed
    var any = hasData(A.state);
    clearTimeout(debounce); A.stale = true; $('main').classList.add('stale'); $('staleNote').classList.toggle('hide', !(any && A.view)); $('btnOptimize').classList.toggle('due', any); $('btnOptimize').disabled = !any; $('app').classList.toggle('blank', !any);
    runSeq++; A.solver.cancelAll(); // a run for the previous inputs is of no use any more
    A.busy = false; $('progressBar').style.width = '0'; $('solverBadge').className = 'badge'; $('solverText').textContent = t('s_stale'); $('solverBadge').title = t('s_stale');
    A.activeRateScenario = null; runClose(); A.replay.sync(); A.syncLadXlsx(); V.syncCompareButton();
    if (!A.view || !any) renderAll(); // placeholders switch to "not calculated yet", or to the empty state
  };
  function fresh() { $('main').classList.remove('stale'); } // results on screen match the inputs again

  A.keepRun = function () { // search without a time limit: end it and go on with the best plan found so far
    if (!RS.open || RS.phase !== 'main' || !RS.keep) return;
    RS.keep = false; runStep('verify');
    if (!A.solver.finishEarly()) RS.keep = true; // nothing to keep yet: the run goes on
  };
  A.abortRun = function () { // stop the calculation; whatever is on screen stays, flagged when it no longer matches the inputs
    if (!RS.open) return;
    if (RS.phase === 'scen' && A.view) { if (A.busy) stopComparison(); else runClose(); return; } // the plan is on screen: cancelling ends only the comparison, as in 1.6
    runSeq++; A.solver.cancelAll(); runClose();
    if (RS.wasStale || !A.view) A.markStale();
    else badgeDone(A.view.ms);
    A.toast(t('r_aborted'));
  };

  A.run = async function () {
    clearTimeout(debounce);
    if (!hasData(A.state)) { // nothing to optimise: the empty state explains what is missing
      runSeq++; A.solver.cancelAll(); runClose(); A.view = null; A.stale = false; A.lastError = null;
      $('staleNote').classList.add('hide'); $('btnOptimize').classList.remove('due'); $('main').classList.remove('stale');
      renderAll(); setBusy(false, t('e_status')); return;
    }
    var my = ++runSeq, st = A.state, t0 = Date.now();
    A.runId = my; // lets "Rechenweg" open once this run is done
    A.solver.cancelAll();
    RS.wasStale = A.stale || !A.view;
    A.lastError = null; A.stale = false; $('wizStale').classList.add('hide'); $('staleNote').classList.add('hide'); $('btnOptimize').classList.remove('due');
    setBusy(true, A.solver.ready ? t('s_solving') : t('s_loading'), 6);
    var others = C.scenariosFor(st).filter(function (sc) { return sc !== st.rateScenario; });
    try {
    var Pm = C.prepare(st), noLimit = !!st.unlimited && !A.solver.mainOnly;
    runOpen(my, others.length, { cap: Pm.trancheCap.on, more: noLimit, P: Pm });
    if (!A.view) renderAll();
      var r = await A.solveState(st, null, 1, function (p) {
        if (my !== runSeq) return;
        if (p.note !== 'tick' && p.note !== 'better') setBusy(true, t('s_stage_' + p.stage, { T: p.T != null ? p.T + 1 : '' }), STAGE_PCT[p.stage]);
        runStep(p.stage === 'milp2' ? 'milp' : p.stage, p);
      }, noLimit);
      if (my !== runSeq) return;
      runStep('verify');
      if (!r.ver.ok) {
        A.busy = false; A.view = null; A.lastError = 'verify'; showVerifyError(r);
        runClose(); fresh(); renderAll(); badgeDone(); return;
      }
      $('verifyError').classList.add('hide');
      A.view = LP.resultModel.prepare('milp',st,st.rateScenario,r,Date.now()-t0);
      lad.open = null;
      fresh(); renderAll(); badgeDone(A.view.ms); A.renderChainInfo();
      if (others.length) { // the optimiser alone: the other rate scenarios follow automatically
        try { await compareRates(my, st, others); }
        catch (e) { if (my === runSeq) { if (A.activeRateScenario) A.view.scen[A.activeRateScenario] = { fail: true, error: true }; finishVerified(my); } }
      }
      else finishVerified(my);
    } catch (e) { // prepare() on this thread, the worker, the projection of the result or a view: the run ends here
      if (my !== runSeq || (e && e.message === 'cancelled')) return;
      runSeq++; A.solver.cancelAll();
      runFailed([{ kind: 'milp', m: e }]);
    }
  };
  function finishVerified(my) {
    if (my !== runSeq) return;
    A.activeRateScenario = null;
    badgeDone(A.view.ms); renderScen(); runFinish(my); A.replay.runDone(my);
  }
  function stopComparison() {
    var primaryToken = A.runId;
    runSeq++; // invalidate late worker replies before cancelling
    A.solver.cancelAll(); A.activeRateScenario = null;
    runClose(); badgeDone(A.view.ms); renderScen(); A.replay.runDone(primaryToken);
    A.toast(t('sc_stopped'));
  }
  async function compareRates(my, st, others) {
    RS.phase = 'scen'; RS.scenN = others.length;
    for (var i = 0; i < others.length && my === runSeq; i++) {
      var sc = others[i]; A.activeRateScenario = sc; delete A.view.scen[sc];
      setBusy(true, t('s_scen') + ' ' + t('sc_' + sc), 40 + i * 15);
      RS.scenI = i; RS.scenName = t('sc_' + sc); runStep('scen'); renderScen();
      try {
        var r2 = await A.solveState(st, { rateScenario: sc }, 0.4);
        if (my !== runSeq) return;
        A.view.scen[sc] = r2.ver.ok ? summarize(r2.P, r2.sim, r2.base) : { fail: true };
      } catch (e) {
        if (my !== runSeq) return;
        // An optional run can fail without invalidating the verified primary plan.
        A.view.scen[sc] = { fail: true, error: true, workerRequired: e && e.message === 'worker required for rate comparison' };
      }
      A.activeRateScenario = null; renderScen();
    }
    finishVerified(my);
  }
  A.compareRemainingRates = function () {
    if (!A.view || A.stale || A.busy) return;
    var others = V.missingScenarios(); if (!others.length) return;
    var my = ++runSeq;
    setBusy(true, t('s_scen'), 64);
    runOpen(my, others.length, { P: A.view.P, scenarioOnly: true });
    return compareRates(my, A.state, others);
  };
  function showVerifyError(r) {
    var n = $('verifyError'), lines = []; failure = null;
    r.ver.errors.slice(0, 4).forEach(function (e) {
      if (e.code === 'horizon') lines.push(t('v_horizon', { c: e.claimed + 1, s: e.simulated + 1, m: e.month >= 0 ? A.monthLabel(r.P.months[e.month]) : '–' }));
      else lines.push(t('v_other', { c: e.code }));
    });
    n.classList.remove('hide');
    n.innerHTML = '<strong>' + esc(t('v_title')) + '</strong><br>' + lines.map(esc).join('<br>') + '<br>' + esc(t('v_hint'));
  }

  V.badgeDone = badgeDone; V.setBusy=setBusy;
})();
