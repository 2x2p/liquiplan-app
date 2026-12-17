/* ===== views/progress.js: progress dialog while optimising (the solver's real stages, a bar that keeps creeping between them, cancel) ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, V = LP.views, $ = A.$, el = A.el, t = A.t;

  /* 'cap' (the search within the limit on new deposits) and 'more' (the search without a time limit) are listed only
     when the setting is on. `limit`, `more`: those settings; keep: an interim plan exists, the run can be ended and the
     best plan kept; best: { T, n, wealth } of that plan; live: what the open-ended search is doing { part, round, T, nodes }. */
  var STEPS = ['load', 'search', 'wealthLP', 'tieLP', 'milp', 'tie', 'cap', 'slack', 'more', 'verify', 'scen'];
  var SPAN = { load: [0, 4], search: [4, 12], wealthLP: [12, 18], tieLP: [18, 24], milp: [24, 40], tie: [40, 48], cap: [48, 54], slack: [54, 58], more: [58, 62], verify: [62, 64], scen: [64, 100] };
  var RS = { open: false, visible: false, hidden: false, step: -1, T: null, phase: 'main', scenI: 0, scenN: 0, scenName: '', shown: 0, floor: 0, cap: 0, t0: 0, last: 0, raf: 0, token: 0, back: null, wasStale: false,
    limit: false, more: false, keep: false, best: null, live: null, capT: null, P: null };
  function stillMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function month(T) { return RS.P && T != null ? V.mLabel(RS.P, T) : '…'; }
  function stepText(k) {
    if (k === 'load') return t('r_load');
    if (k === 'search') return t('s_stage_search', { T: RS.T != null ? RS.T : '…' });
    if (k === 'verify') return t('r_verify');
    if (k === 'scen') return t('r_scen') + (RS.phase === 'scen' && RS.scenN ? ' (' + Math.min(RS.scenI + 1, RS.scenN) + '/' + RS.scenN + ')' : '');
    if (k === 'cap') return t('r_cap', { n: RS.P ? RS.P.trancheCap.max : '' });
    if (k === 'more') return t('r_more');
    return t('s_stage_' + k);
  }
  function subText(k, now) { // second line of a step: what it is doing right now
    if (!now) return '\u00a0';
    if (k === 'scen') return RS.scenName || '\u00a0';
    if (k === 'cap') return RS.capT != null ? t('r_capSub', { m: month(RS.capT) }) : '\u00a0';
    var l = RS.live; if (!l) return '\u00a0';
    return t('r_more_' + l.part, { m: month(l.T) }) + ' · ' + t('r_round', { n: l.round }) + (l.nodes != null ? ' · ' + t('r_nodes', { n: A.n0(l.nodes) }) : '');
  }
  // Keep the engine rows (and their animated icons) mounted across status snapshots.
  var engineRows = new Map();
  function resetEngineRows() { engineRows.clear(); $('runSteps').replaceChildren(); }
  function setText(node, value) { if (node.textContent !== value) node.textContent = value; }
  function paintRun() {
    var list = $('runSteps');
    if (RS.engines) { paintEngines(list); return; }
    engineRows.clear(); list.replaceChildren(); $('runStep').classList.remove('compact-status');
    STEPS.forEach(function (k, i) {
      if (RS.scenarioOnly && k !== 'scen') return;
      if (k === 'scen' && RS.scenN === 0) return; // only when there are other rate scenarios to compare
      if ((k === 'cap' && !RS.limit) || (k === 'more' && !RS.more)) return;
      var st = i < RS.step ? 'done' : (i === RS.step ? 'now' : 'todo'), sub = k === 'scen' || k === 'cap' || k === 'more';
      list.appendChild(el('li', { class: st, 'aria-current': st === 'now' ? 'step' : null }, el('span', { class: 'ic', 'aria-hidden': 'true' }),
        el('span', { text: stepText(k) }), sub ? el('span', { class: 'run-sub', text: subText(k, st === 'now') }) : null)); // the sub-line keeps its space
    });
    var cur = STEPS[Math.min(RS.step, STEPS.length - 1)], keep = RS.keep && RS.phase === 'main' && cur === 'more', b = RS.best;
    $('runTitle').textContent = t(RS.phase === 'scen' ? 'r_titleScen' : keep ? 'r_titleMore' : 'r_title');
    $('runStep').textContent = RS.step >= STEPS.length ? t('r_done') : stepText(cur);
    $('runCompare').classList.add('hide'); // the optimiser alone always compares the rate scenarios: nothing to choose here
    $('runAbort').textContent = t(RS.phase === 'scen' ? 'sc_stop' : 'r_abort');
    $('runKeep').classList.toggle('hide', !keep);
    $('runBest').classList.toggle('hide', !(keep && b));
    if (keep && b) $('runBest').textContent = t('r_best', { m: month(b.T), n: b.n }) + (b.wealth != null ? ' · ' + t('r_bestW', { w: Math.abs(b.wealth) < 1000 ? A.eur2(b.wealth) : A.eur(b.wealth) }) : '');
  }
  function runStep(k, p) {
    var i = STEPS.indexOf(k); if (i < 0) return;
    if (p && p.T != null && k === 'search') RS.T = p.T + 1;
    if (p && p.T != null && k === 'cap') RS.capT = p.T;
    if (p && k === 'more') {
      if (p.note === 'interim') { RS.keep = true; RS.best = { T: p.result.T, n: p.result.placements.length, wealth: p.result.wealth }; }
      else if (p.note === 'better') RS.best = { T: p.T, n: p.plan.length, wealth: p.wealth };
      if (p.part) { var same = RS.live && RS.live.part === p.part && RS.live.round === p.round && RS.live.T === p.T; RS.live = { part: p.part, round: p.round, T: p.T, nodes: p.nodes != null ? p.nodes : same ? RS.live.nodes : null }; }
    }
    if (i >= RS.step) {
      RS.step = i;
      var sp = SPAN[k];
      if (k === 'scen' && RS.scenN) { var w = (sp[1] - sp[0]) / RS.scenN; sp = [sp[0] + w * RS.scenI, sp[0] + w * (RS.scenI + 1)]; }
      RS.floor = Math.max(RS.floor, sp[0]); RS.cap = sp[1] - 0.6;
    }
    if (RS.open) paintRun();
  }
  function elapsed(ms) {
    var secs=ms/1000, two=function(n){return (n<10?'0':'')+n;};
    return secs<120?new Intl.NumberFormat('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1}).format(secs)+' s':(secs>=3600?Math.floor(secs/3600)+':'+two(Math.floor(secs/60)%60):String(Math.floor(secs/60)))+':'+two(Math.floor(secs)%60);
  }
  function paintEngines(list) {
    var c=RS.engines, finished=!!c.finished;
    $('runTitle').textContent=finished?t('r_done'):c.phase==='rates'?t('r_titleScen'):t(c.slots.length>1?'fre_runTitleBoth':c.slots[0]&&c.slots[0].kind==='fifo'?'fre_runTitleFifo':'r_title'); // FIFORev calculates, it does not optimise
    $('runStep').classList.toggle('compact-status',c.phase==='main');
    $('runStep').textContent=c.phase==='rates'?(c.rateLabel||t('r_scen')):c.phase==='output'?t('fre_runPrepare'):t('fre_runCalc');
    // One overall progress bar. Engine rows show status and independent clocks, not duplicate bars.
    var kinds=new Set(c.slots.map(function(s){return s.kind;}));
    engineRows.forEach(function(r,kind){if(!kinds.has(kind)){r.row.remove();engineRows.delete(kind);}});
    c.slots.forEach(function(s){
      var running=s.status==='running', queued=s.status==='queued', comparison=c.slots.length>1;
      // A completed worker stays checked while the other worker or output pipeline runs.
      var workerDone=s.status==='calculated'||s.status==='projecting';
      var done=s.status==='completed'||(comparison&&workerDone);
      var active=running||(!comparison&&workerDone);
      var st=done?'done':active?'now':'todo';
      var label=t('fre_st_'+s.status);
      if(comparison&&workerDone)label=t('fre_st_calculated');
      var r=engineRows.get(s.kind);
      if(!r){
        var name=document.createTextNode(''), clock=el('span',{id:'runElapsed-'+s.kind}), detail=el('span',{class:'run-sub'});
        var row=el('li',{},el('span',{class:'ic','aria-hidden':'true'}),el('span',{},name,clock),detail);
        r={row:row,name:name,clock:clock,detail:detail,stop:null};engineRows.set(s.kind,r);list.appendChild(row);
      }
      if(r.row.className!==st)r.row.className=st;
      if(active)r.row.setAttribute('aria-current','step');else r.row.removeAttribute('aria-current');
      var single=c.slots.length===1;
      var timed=!single&&s.status!=='queued'&&s.status!=='refused'&&s.status!=='skipped'; // a method that has not run shows no time
      var title=V.engineName(s.kind)+(single&&running?'':' · '+label)+(timed?' · ':'');
      r.clock.classList.toggle('hide',!timed);
      if(r.name.nodeValue!==title)r.name.nodeValue=title;
      setText(r.detail,(s.status==='completed'||s.status==='calculated'||s.status==='projecting')?'':V.slotDetail(s));
      r.detail.classList.toggle('hide',!r.detail.textContent);
      setText(r.clock,elapsed(running?performance.now()-s.started:s.ms||0));
      // In a single-engine run Cancel is sufficient. Independent stops matter only
      // while another engine can still run; never offer them during optional rates.
      var independent=(running||queued)&&c.phase!=='rates'&&c.slots.some(function(other){return other.kind!==s.kind&&(other.status==='running'||other.status==='queued');});
      if(independent){
        if(!r.stop){r.stop=el('button',{class:'btn sm',type:'button',onclick:function(){A.stopComparisonEngine(s.kind);}});r.row.appendChild(r.stop);}
        setText(r.stop,t(queued?'fre_skip':'fre_stopEngine'));
      }else if(r.stop){r.stop.remove();r.stop=null;}
    });
    $('runCompare').classList.remove('hide');$('runCompareRates').checked=!!A.compareRates;$('runCompareRates').disabled=finished;
    $('runAbort').textContent=t(c.phase==='rates'?'sc_stop':'r_abort');$('runKeep').classList.add('hide');$('runBest').classList.add('hide');
  }
  function frame(ts) {
    if (!RS.visible) return;
    if(RS.engines){var c=RS.engines;var pct=c.finished?100:c.phase==='rates'?c.ratePct||0:c.slots.reduce(function(n,s){return n+(s.status==='running'?0.9*(s.pct||0):s.status==='queued'?0:(s.status==='calculated'||s.status==='projecting')?90:100);},0)/Math.max(1,c.slots.length);$('runFill').style.width=pct+'%';$('runBar').setAttribute('aria-valuenow',String(Math.round(pct)));$('runBar').setAttribute('aria-valuetext',t('fre_progress',{p:Math.round(pct)}));$('runTime').textContent=elapsed(Date.now()-RS.t0);c.slots.forEach(function(s){var n=$('runElapsed-'+s.kind);if(n)n.textContent=elapsed(s.status==='running'?performance.now()-s.started:s.ms||0);});RS.raf=requestAnimationFrame(frame);return;}
    var dt = RS.last ? Math.min(0.1, (ts - RS.last) / 1000) : 0; RS.last = ts;
    RS.shown = Math.max(RS.shown, RS.floor);
    if (!stillMotion()) RS.shown += (RS.cap - RS.shown) * (1 - Math.exp(-dt / 1.6)); // creeps toward the end of the current stage, never past it
    $('runFill').style.width = RS.shown.toFixed(2) + '%'; $('runBar').setAttribute('aria-valuenow', String(Math.round(RS.shown)));
    $('runTime').textContent=elapsed(Date.now()-RS.t0);
    RS.raf = requestAnimationFrame(frame);
  }
  function showSheet() {
    if (!RS.open || RS.hidden || RS.visible || (A.wizard && A.wizard.open)) return;
    RS.visible = true; RS.back = document.activeElement; RS.last = 0;
    $('runSheet').classList.remove('hide');
    [document.querySelector('.top'), $('wizard'), $('shell')].forEach(function (n) { if (n) n.inert = true; });
    paintRun(); $('runIn').focus();
    cancelAnimationFrame(RS.raf); RS.raf = requestAnimationFrame(frame);
  }
  function hideSheet() {
    if (!RS.visible) return;
    RS.visible = false; cancelAnimationFrame(RS.raf);
    $('runSheet').classList.add('hide');
    [document.querySelector('.top'), $('wizard'), $('shell')].forEach(function (n) { if (n) n.inert = false; });
    if (RS.back && RS.back.focus && document.contains(RS.back)) { try { RS.back.focus(); } catch (e) { /* ignore */ } }
  }
  function runOpen(token, nScen, o) { // o: { cap, more: the two settings of this run, P: its prepared inputs (for month names) }
    o = o || {};
    resetEngineRows();
    $('runBar').removeAttribute('aria-valuetext'); RS.open = true; RS.hidden = false; RS.token = token; RS.step = -1; RS.T = null; RS.phase = 'main'; RS.scenI = 0; RS.scenN = nScen || 0; RS.scenName = '';
    RS.engines=o.engines||null; RS.scenarioOnly = !!o.scenarioOnly; RS.limit = !!o.cap; RS.more = !!o.more; RS.P = o.P ? {H:o.P.H,months:o.P.months,trancheCap:{max:o.P.trancheCap.max}} : null; RS.keep = false; RS.best = null; RS.live = null; RS.capT = null;
    RS.shown = 0; RS.floor = 0; RS.cap = 0; RS.t0 = Date.now();
    if (o.scenarioOnly) { RS.phase = 'scen'; runStep('scen'); } else runStep('load');
    showSheet();
  }
  function runClose() { RS.open = false; hideSheet(); }
  function runFinish(token) { // everything done: fill the bar, tick every step, then get out of the way
    if (RS.token !== token || !RS.open) return;
    if(RS.engines)RS.engines.finished=true; RS.step = STEPS.length; RS.floor = RS.cap = 100; if (RS.visible) paintRun();
    setTimeout(function () { if (RS.token === token) runClose(); }, 450);
  }
  A.runSheet = { show: showSheet, hide: hideSheet };
  $('runCompareRates').onchange = function () { A.setCompareRates(this.checked); };
  V.paintRun = paintRun;
  $('runAbort').onclick = function () { A.abortRun(); };
  $('runKeep').onclick = function () { A.keepRun(); };
  // Escape cancels the run. Once the open-ended search has a plan to keep, it keeps it: hours of search are not thrown away by one key
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && RS.visible) { e.stopImmediatePropagation(); if (RS.keep && RS.phase === 'main') A.keepRun(); else A.abortRun(); } }, true);

  V.elapsed=elapsed; V.RS = RS; V.runStep = runStep; V.runOpen = runOpen; V.runClose = runClose; V.runFinish = runFinish;
})();
