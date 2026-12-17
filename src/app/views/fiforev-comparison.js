/* ===== views/fiforev-comparison.js: the choice of method (the optimiser, FIFORev or both), the runs that include FIFORev,
   the result picker, the details panel, the notes above the tiles and the refusals. One progress sheet, one result
   interface: the result on screen is never rebuilt by the other method. Every text comes from de.js / en.js. ===== */
(function(){
 'use strict';
 const LP=window.LP,A=LP.app,V=LP.views,$=A.$,el=A.el,C=LP.core,t=A.t;
 const nativeRun=A.run,nativeStale=A.markStale,nativeAbort=A.abortRun,nativeRates=A.compareRemainingRates,setRates=A.setCompareRates,renderAll=A.renderAll;
 const clone=x=>JSON.parse(JSON.stringify(x)),engine=$('freEngine'),mode=$('freMode');
 let current=null,serial=0,rateJob=null,refusal=null;
 const engineName=kind=>t(kind==='fifo'?'fre_nameFifo':'fre_nameMilp');
 const quote=s=>t('imp_q',{s:s});
 const day=d=>d?A.dateStr(C.parseISO(d),false):'–';
 // a sentence with a count: the key with "1" appended when the count is one and the language files have that form
 const tn=(key,n,vars)=>t(n===1&&LP.i18n.de[key+'1']!=null?key+'1':key,vars);
 // A progress snapshot contains no financial input, worker, internal result or view.
 function status(c){return {phase:c.phase,finished:!c.running,rateLabel:c.rateLabel,ratePct:c.ratePct,slots:c.slots.map(({kind,status,ms,pct,started,detail})=>({kind,status,ms,pct,started,detail}))};}
 function report(c=current){if(!c||c!==current)return;V.RS.engines=status(c);V.paintRun();}
 A.stopComparisonEngine=kind=>{const s=current?.slots.find(s=>s.kind===kind);if(s)stopSlot(s);};
 mode.value=(navigator.hardwareConcurrency||1)>=4?'concurrent':'sequential';

 /* The rate-scenario choice matters only when FIFORev takes part (the optimiser alone always compares): the checkbox in
    the inputs and its hint are shown only then. drawer.js passes both through A.rateOpt. */
 A.rateOpt=function(n){n.classList.add('fre-rates');n.classList.toggle('hide',engine.value==='milp');return n;};
 function syncEngine(){
   $('freModeLabel').classList.toggle('hide',engine.value!=='both');$('app').classList.toggle('cmp',engine.value==='both'); // toolbar.css makes room for the fourth select
   document.querySelectorAll('.fre-rates').forEach(n=>n.classList.toggle('hide',engine.value==='milp'));
 }
 engine.onchange=()=>{syncEngine();A.replay.sync();if(refusal){refusal=null;drawResults();}}; // step by step depends on the method of the next run
 A.engineChoice=()=>engine.value;
 // whether the comparison on screen (current, not out of date) holds a result of that method
 A.comparisonHas=kind=>!!current&&!current.stale&&!current.running&&current.slots.some(s=>s.kind===kind&&s.view);

 // ---------- what FIFORev cannot plan, in the page's language (by the issue's code, as the core's errors are) ----------
 function blockers(state){try{return LP.fifoRevAdapter.adapt(state,{deferEngineValidation:true}).report.issues.filter(i=>i.severity==='blocking');}catch(e){return [];}} // a plan the adapter cannot read at all: the run reports it
 function issueText(i){
   const p=i.params||{};
   if(i.severity==='blocking')switch(i.code){
     case 'tax':return t('fre_bl_tax',{g:t('f_taxOn')});
     case 'unlimited':return t('fre_bl_unlimited',{g:t('f_unlimited')});
     case 'pins':return t('fre_bl_pins',{g:t('grp_pins')});
     case 'tranche_limit':return t('fre_bl_tranche_limit',{g:t('f_maxOn')});
     case 'monthly_liquidity_floor':return t('fre_bl_monthly_liquidity_floor',{g:t('nav_grid')});
     case 'product_term':return t('fre_bl_product_term',{p:quote(p.name),n:p.term});
     case 'past_maturity_unknown':return t('fre_bl_past_maturity_unknown',{p:quote(p.name),d:day(p.date)});
     case 'stream_frequency':return t('fre_bl_stream_frequency',{p:quote(p.name)});
     default:return t('fre_bl_other',{c:i.code});
   }
   switch(i.code){
     case 'home_bank':return p.bank==null?t('fre_is_home_bankNone'):t('fre_is_home_bank',{b:p.bank});
     case 'savings_model':return t(p.given?'fre_is_savings_model':'fre_is_savings_modelGuess',{d:day(p.date)});
     case 'scenario_override':return t('fre_is_scenario_override',{a:t('sc_'+p.from),b:t('sc_'+p.to)});
     case 'credit_roll':return t('fre_is_credit_roll',{a:day(p.from),b:day(p.to)});
     case 'past_maturity':return t('fre_is_past_maturity',{p:quote(p.name),a:A.eur2(p.amount)});
     case 'holding_type':return t('fre_is_holding_type',{p:quote(p.name),t:LP.i18n.de['ty_'+p.type]!=null?t('ty_'+p.type):p.type}); // the type as the inputs name it
   }
   const key='fre_is_'+i.code;
   return LP.i18n.de[key]!=null?tn(key,p.n,{n:p.n,d:day(p.date),p:quote(p.name||'')}):i.message; // a code this version does not know: the engine's own (English) words
 }
 V.freIssueText=issueText;
 function reasons(issues){return el('ul',{class:'fre-reasons'},issues.map(i=>el('li',{text:issueText(i)})));}

 // ---------- what a slot of the progress sheet says (status words and stages from the language files) ----------
 const STAGES={'Validating inputs and building calendar':'inputs','Initial cash benchmark':'benchmark','Cash-only benchmark transfers':'benchmark','Constructing weekly FIFORev deposit ladder':'ladder',
   'Recovering runway':'runway','Recovering runway from newly available cash':'runway','Recovering runway from accepted interest':'runway','Consolidating weekly contracts':'combine','Consolidating final contracts':'combine',
   'Consolidating compatible deposit contracts':'combine','Consolidating all weekly placement legs':'combine','Optimizing interest on idle cash':'surplus','Verifying week-three funding checkpoints':'liquidity',
   'Redistributing excess bank balances':'redistribute','Checking minimum discretionary transfers':'transfers','Checking Bank0 savings reserve':'reserve','Testing accessible savings top-ups':'savings',
   'Final independent verification':'verify','Preparing projection tables':'result'};
 const UNITS={'funding targets':'targets',requirements:'requirements','contract groups':'groups','ledger days':'days'};
 function fifoProgressText(p){
   const label=t('fre_stg_'+(STAGES[p.stage]||'calc')),unit=UNITS[p.unit];
   return label+(unit&&p.processed!=null&&p.total!=null?' · '+tn('fre_unit_'+unit,p.total,{a:A.n0(p.processed),b:A.n0(p.total)}):'');
 }
 function slotDetail(s){
   const d=s.detail;if(!d)return '';
   if(d.k==='fifo')return fifoProgressText(d.p);
   if(d.k==='milp')return t('s_stage_'+d.stage,{T:d.T!=null?d.T+1:''});
   if(d.k==='error')return V.runErrorText(d.m); // the reason in words (pipeline.js), the technical text only for an unknown error
   return '';
 }
 V.fifoProgressText=fifoProgressText;V.slotDetail=slotDetail;V.engineName=engineName;

 // ---------- the jobs ----------
 function fifoJob(state,scenario,onProgress){
   let worker,url,reject,finished=false;
   const source=$('src-core').textContent+'\n'+$('src-fiforev').textContent+'\n'+`self.onmessage=function(e){try{let last=-Infinity,previous='';let r=LP.fifoRevAdapter.planFromState(e.data.state,{rateScenario:e.data.scenario},p=>{let now=performance.now();if(p.stage!==previous||now-last>=120){last=now;previous=p.stage;self.postMessage({type:'progress',p});}});self.postMessage({type:'result',r});}catch(e){self.postMessage({type:'error',message:String(e.message||e)});}};`;
   const cleanup=()=>{finished=true;if(worker)worker.terminate();if(url)URL.revokeObjectURL(url);};
   const promise=new Promise((res,rej)=>{reject=rej;try{url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));worker=new Worker(url);worker.onmessage=e=>{const m=e.data;if(m.type==='progress')onProgress(m.p);else{cleanup();if(m.type==='result')res(m.r);else rej(Error(m.message));}};worker.onerror=e=>{cleanup();rej(Error(e.message||'FIFORev worker failed'));};worker.postMessage({state,scenario});}catch(e){cleanup();rej(e);}});
   return {promise,cancel(){if(!finished){cleanup();reject(Error('cancelled'));}}};
 }
 A.fifoJob=fifoJob;
 function milpJob(state,scenario,onProgress){return {promise:A.solveState(state,{rateScenario:scenario},1,onProgress,false),cancel:()=>A.solver.cancelAll()};}
 const makeJob=(kind,...args)=>(kind==='fifo'?fifoJob:milpJob)(...args);
 function summary(v){return {T:v.sim.Tstar,Ttg:v.base.tg.Tstar,Tnv:v.base.naive.Tstar,interest:v.sim.interestToT,H:v.P.H};}
 function makeView(s,r,state,scenario){return LP.resultModel.prepare(s.kind,state,scenario,r,s.ms);}
 function select(s){if(!current||current.stale||current.running||!s?.view)return;current.selected=s.kind;A.view=s.view;A.stale=false;A.lastError=null;V.lad.open=null;V.lad.year=null;$('main').classList.remove('stale');$('staleNote').classList.add('hide');$('verifyError').classList.add('hide');A.renderAll();if(!current.running)V.badgeDone(s.ms);}

 // ---------- above the tiles: a refusal, and the notes on a FIFORev plan ----------
 function capText(x){
   const who=x.group?t('fre_capGroup',{g:x.id}):x.bank==null?t('fre_nameGiro'):x.bank;
   return t(x.last?'fre_capNoteTo':'fre_capNote',{b:who,max:A.eur2(x.max),cap:A.eur(x.cap),ex:A.eur2(x.excess),d:day(x.first),e:day(x.last)});
 }
 function capNotes(v){
   const caps=v.diagnostics.notes.caps;if(!caps.length)return [];
   return caps.map(capText).concat(caps.some(x=>x.id==='bank0')?[t('fre_capWhy')]:[]);
 }
 function drawNotes(){
   // a comparison in which one method failed and the other gave a plan: the reason above the tiles too, not only in the details
   const failed=!refusal&&current&&!current.running&&current.slots.some(s=>s.view)?current.slots.filter(s=>s.status==='failed'):[];
   const box=$('freRefusal');box.replaceChildren();box.classList.toggle('hide',!refusal&&!failed.length);
   if(failed.length)box.append(...failed.map(s=>el('div',{},el('strong',{text:V.engineName(s.kind)+': '+t('fre_st_failed')}),el('p',{text:slotDetail(s)}))),el('p',{text:t('fre_failShown')}));
   if(refusal){box.append(el('strong',{text:t('fre_refuseTitle')}),reasons(refusal.issues),el('p',{text:(refusal.both?t('fre_refuseShown'):t('fre_refuseNothing'))+' '+t('fre_refuseFix',{m:t('fre_optMilp')})}));}
   const v=A.view,note=$('freNote'),lines=v&&v.engine==='fifo'&&v.diagnostics&&v.diagnostics.notes?capNotes(v):[];
   note.replaceChildren();note.classList.toggle('hide',!lines.length);
   if(lines.length)note.append(el('strong',{text:t('fre_notesTitle')}),...lines.map(s=>el('p',{text:s})));
 }

 // ---------- the result line and the details panel ----------
 function fifoSentences(v){
   const n=v.diagnostics.notes,out=capNotes(v),s=n.search;
   const c=n.checkpoints,r=n.reserve; // a single payment or day has sentences of its own
   if(c.missed)out.push(c.applicable===1?t(c.missedCovered?'fre_checkpoints1':'fre_checkpoints1Out'):t('fre_checkpoints',{m:A.n0(c.missed),n:A.n0(c.applicable),k:A.n0(c.missedCovered)}));
   if(r.days){const b=r.bank==null?t('fre_nameGiro'):r.bank;out.push(r.days===1?t(r.daysAfter?'fre_reserveDays1After':'fre_reserveDays1',{b:b,a:A.eur(r.amount)}):t('fre_reserveDays',{n:A.n0(r.days),b:b,a:A.eur(r.amount),k:A.n0(r.daysAfter)}));}
   if(s.fallback)out.push(t('fre_fallback'));
   out.push(t(s.limited?'fre_searchLimited':'fre_searchDone'));
   if(s.idleLimited)out.push(t('fre_idleLimited'));
   if(s.capLimited&&n.caps.length)out.push(t('fre_capLimited'));
   if(s.replays!=null)out.push(tn('fre_work',s.replays,{n:A.n0(s.replays),q:A.eur2(s.quantum)}));
   return out;
 }
 function drawResults(){
   drawNotes();V.paintFailure(); // a failed run's reasons, in the page's language
   $('btnMenu').title=t('exportMenu'); // below 1600 px the menu shows its icon only
   const c=current,host=$('frePanels'),panel=$('freResults');host.replaceChildren();
   const good=c?.slots.filter(s=>s.view)||[],active=!!c&&!c.stale&&!c.running&&c.slots.some(s=>s.status!=='queued'&&s.status!=='running');
   // The engine name identifies the result on screen, never the next-run selector. Shown when FIFORev is involved.
   const v=A.view,identity=$('freResultIdentity'),picker=$('freView'),line=$('freResultLine');
   line.classList.toggle('hide',!v||!(active||v.engine==='fifo'));line.setAttribute('aria-label',t('fre_region'));
   identity.textContent=v?t('fre_shown',{e:engineName(v.engine)}):'';
   identity.classList.toggle('hide',active&&good.length>1); // the result picker names the method when comparing
   $('freViewControl').classList.toggle('hide',!active||good.length<2);
   panel.classList.toggle('hide',!active);
   if(!active)return;
   if(!good.length)panel.open=true; // failures stay visible; the details of a result are folded by default
   picker.replaceChildren();
   for(const s of good)picker.append(el('option',{value:s.kind,text:engineName(s.kind)}));picker.value=c.selected||good[0]?.kind||'';picker.disabled=!good.length;
   $('freDisclaimer').textContent=t('fre_differs')+' '+t('fre_sameRule');
   // the same measures for both methods: the app's rule first, FIFORev's own count as a separate, labelled row
   const common=good.length?Math.min(...good.map(s=>s.view.sim.Tstar+1)):0,P0=good[0]?.view.P;
   const table=el('table',{class:'tbl fre-cmp'},el('thead',{},el('tr',{},[el('th',{scope:'col',class:'l',text:t('fre_colWhat')}),...c.slots.map(s=>el('th',{scope:'col',text:engineName(s.kind)}))]))),body=el('tbody');
   const row=(name,fn)=>body.append(el('tr',{},[el('th',{scope:'row',class:'l',text:name}),...c.slots.map(s=>{const x=fn(s);return el('td',{},x instanceof Node?x:document.createTextNode(String(x)));})]));
   row(t('fre_rowStatus'),s=>{const w=t('fre_st_'+s.status);if(s.status==='refused')return el('div',{},el('div',{text:w}),reasons(s.issues||[]));if(s.status==='failed')return el('div',{},el('div',{text:w}),el('div',{class:'small muted',text:slotDetail(s)}));return w;});
   row(t('fre_rowMonths'),s=>s.view?V.monthsText(s.view.sim.Tstar+1):'—');
   row(t('fre_rowUntil'),s=>{if(!s.view)return '—';const T=s.view.sim.Tstar,P=s.view.P;return T<0?t('k_none'):(T>=P.H-1?'≥ ':'')+V.mLabel(P,T,true);});
   if(good.some(s=>s.kind==='fifo'))row(t('fre_rowOwn'),s=>s.view&&s.kind==='fifo'?V.monthsText(s.view.sim.nativeRunway):'—');
   row(common>0?t('fre_rowInterest',{m:V.mLabel(P0,common-1,true)}):t('fre_rowInterestNone'),s=>s.view&&common>0?A.eur2(s.view.audit.rows[common-1].realizedInterest):'—');
   row(t('fre_rowDeposits'),s=>s.view?A.n0(s.view.sim.tranches.filter(x=>x.kind==='new').length):'—');
   row(t('fre_rowTime'),s=>s.view?new Intl.NumberFormat('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1}).format((s.ms||0)/1000)+' s':'—'); // German numbers in both languages, as the status shows them
   row(t('fre_rowVersion'),s=>s.kind==='fifo'?'FIFORev '+((s.view&&s.view.diagnostics.notes.search.version)||'35.3'):(s.view&&s.view.res.solver)||A.solver.info.solver||'—');
   table.append(body);host.append(el('div',{class:'tblwrap'},table));
   const fifo=good.find(s=>s.kind==='fifo');
   if(fifo){
     host.append(el('p',{class:'small muted',text:t('fre_ownNote')}));
     host.append(el('h3',{class:'fre-h',text:t('fre_notesTitle')}),el('ul',{class:'fre-notes'},fifoSentences(fifo.view).map(s=>el('li',{text:s}))));
     const d=el('details',{class:'fre-compat'},el('summary',{text:t('fre_compat')}));
     d.append(el('ul',{},fifo.view.compatibility.issues.map(i=>el('li',{},el('strong',{text:t('fre_sev_'+i.severity)+': '}),document.createTextNode(issueText(i))))));
     host.append(d);
   }
 }
 $('freView').onchange=()=>select(current?.slots.find(s=>s.kind===$('freView').value));
 function output(view){return {P:view.P,res:view.res,sim:view.sim,base:view.base,scenarios:view.scen,audit:view.audit,actions:A.buildActions(view),compatibility:view.compatibility,diagnostics:view.diagnostics};}
 A.exportResultJson=function(){
   if(A.busy||A.stale||!A.view){A.toast(t('fre_exportNone'),true);return;}
   const c=current&&!current.running&&!current.stale?current:null;
   const data={format:'liquiplan-engine-results',version:2,mode:c?.mode||'single',selected:c?.selected||A.view.engine||'milp',results:c?c.slots.map(({kind,status,ms,view,issues})=>({kind,status,ms,output:view?output(view):null,issues:issues||undefined})):[{kind:A.view.engine||'milp',status:'completed',ms:A.view.ms,output:output(A.view)}]};
   return A.saveFile('liquiplan-engine-results.json',JSON.stringify(data,null,2),'application/json');
 };
 A.renderAll=function(){renderAll();drawResults();};
 V.drawEngineResults=drawResults;

 // ---------- running ----------
 // a method stopped while it ran is "stopped"; one stopped before it began (skipped, or cancelled while it waited) "skipped"
 function stopSlot(s){if(s.status==='queued'||s.status==='running'){s.status=s.status==='running'?'cancelled':'skipped';if(s.started)s.ms=performance.now()-s.started;s.job?.cancel();report();}}
 function stopAll(c){c.stop=true;c.slots.forEach(stopSlot);rateJob?.cancel();}
 A.setCompareRates=function(on){setRates(on);if(!on&&current?.running&&current.phase==='rates'&&!current.forceRates)rateJob?.cancel();};
 A.markStale=function(){refusal=null;if(current){const c=current;c.stale=true;current=null;stopAll(c);}const ret=nativeStale.apply(this,arguments);drawResults();return ret;};
 // Cancel: during the extra rate scenarios only those stop (the plan stays); otherwise every method of the run stops
 A.abortRun=function(){if(current?.running&&V.RS.engines&&V.RS.token===current.id){if(current.phase==='rates'){current.stop=true;rateJob?.cancel();A.toast(t('sc_stopped'));}else{current.cancelled=true;stopAll(current);}return;}return nativeAbort.apply(this,arguments);};
 const stages={load:3,search:15,wealthLP:32,tieLP:45,milp:55,milp2:72,tie:80,cap:85,slack:93,more:95};
 function progress(c,s,p){if(c!==current||s.status!=='running')return;s.pct=Math.max(s.pct||0,s.kind==='fifo'?p.percent||0:stages[p.stage]||0);s.detail=s.kind==='fifo'?{k:'fifo',p:{stage:p.stage,unit:p.unit,processed:p.processed,total:p.total}}:{k:'milp',stage:p.stage,T:p.T};report();}
 async function runSlot(c,s){
   if(c.stop||s.status!=='queued')return;s.status='running';s.started=performance.now();report();
   try{s.job=makeJob(s.kind,c.state,c.state.rateScenario,p=>progress(c,s,p));const r=await s.job.promise;if(c!==current||s.status==='cancelled')return;s.ms=performance.now()-s.started;s.raw=r;s.status='calculated';s.detail=null;s.pct=100;}
   catch(e){if(s.status!=='cancelled'){s.status='failed';s.detail={k:'error',m:String(e.message||e)};}}
   finally{s.ms=performance.now()-s.started;s.job=null;if(c===current)report(c);}
 }
 // Application-owned post-processing. The progress sheet only receives status snapshots.
 async function postProcess(c){
   c.phase='output';report(c);
   for(const s of c.slots.filter(s=>s.status==='calculated')){
     if(c!==current)return;
     s.status='projecting';report();
     await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
     if(c!==current)return;
     try{s.view=makeView(s,s.raw,c.state,c.state.rateScenario);s.status='completed';s.detail=null;}
     catch(e){s.status='failed';s.detail={k:'error',m:String(e.message||e)};}
     report();
   }
 }
 // The other rate scenarios: only when asked for (the checkbox, or "calculate the missing scenarios")
 const wanted=c=>A.compareRates||c.forceRates;
 async function optionalRates(c,selected){
   c.phase='rates';const jobs=[];for(const s of selected||c.slots.filter(s=>s.view))for(const sc of C.scenariosFor(c.state))if(sc!==c.state.rateScenario&&(!s.view.scen[sc]||s.view.scen[sc].fail))jobs.push({s,sc});
   for(let i=0;i<jobs.length;i++){if(c!==current||c.stop||!wanted(c))break;const {s,sc}=jobs[i];c.rateLabel=engineName(s.kind)+' · '+t('sc_'+sc)+' ('+(i+1)+'/'+jobs.length+')';c.ratePct=100*i/jobs.length;A.activeRateScenario=sc;report(c);
     let j;try{j=rateJob=makeJob(s.kind,c.state,sc,p=>{if(c===current){c.ratePct=100*(i+(s.kind==='fifo'?(p.percent||0):stages[p.stage]||0)/100)/jobs.length;report(c);}});const r=await j.promise;if(c!==current||!wanted(c)||c.stop)break;const v=makeView(s,r,c.state,sc);s.view.scen[sc]=summary(v);}catch(e){if(c===current&&wanted(c)&&!c.stop)s.view.scen[sc]={fail:true,error:true};}finally{if(rateJob===j)rateJob=null;}
   }
   A.activeRateScenario=null;
 }
 function begin(c){A.busy=true;V.setBusy(true,V.busyText(),6);V.runOpen(c.id,0,{engines:status(c)});V.RS.wasStale=A.stale||!A.view;}
 /* The end of a run that includes FIFORev, whichever way it ended. A result: shown (after a run started from "Rechenweg",
    the optimiser's). Nothing failed and nothing came out (cancelled, or every method stopped or skipped): the page
    is as before the run, with no error. A failure: the reason in words (pipeline.js), the previous result stays. */
 function finish(c){if(c!==current)return;c.running=false;c.forceRates=false;A.busy=false;A.activeRateScenario=null;V.runClose();
   try{
     const failed=c.slots.filter(s=>s.status==='failed');
     if(c.slots.some(s=>s.view)){
       if(A.replay.pending()===c.id){const m=c.slots.find(s=>s.kind==='milp'&&s.view);if(m)c.selected=null,select(m);} // step by step belongs to the optimiser's plan
       if(!c.selected)select(c.slots.find(s=>s.view));A.renderAll();V.badgeDone(A.view.ms);
       if(c.cancelled)A.toast(t('r_aborted'));
       A.replay.runDone(c.id);
     }
     else if(!failed.length){current=c.prev&&c.prev.slots.some(s=>s.view&&s.view===A.view)?c.prev:null;A.renderAll();restoreBadge();if(c.cancelled)A.toast(t('r_aborted'));}
     else V.runFailed(failed.map(s=>({kind:s.kind,m:s.detail&&s.detail.m})));
   }finally{A.busy=false;drawResults();}
 }
 // the badge goes back to the result on screen: nothing ran, nothing failed
 function restoreBadge(){if(A.view&&A.stale){$('solverBadge').className='badge';$('solverText').textContent=t('s_stale');$('solverBadge').title=t('s_stale');}else V.badgeDone();}
 A.run=async function(){
   if(A.busy&&current?.running)return;
   const kind=engine.value;refusal=null;
   const milpAlone=()=>{A.runKind='milp';current=null;$('freResults').open=false;drawResults();return nativeRun.apply(this,arguments).finally(drawResults);};
   if(kind==='milp')return milpAlone();
   if(A.busy)return;
   if(!V.hasData(A.state)){current=null;drawResults();return nativeRun.apply(this,arguments);} // nothing to plan with: the empty state explains
   const blocked=blockers(A.state);
   if(blocked.length){
     if(kind==='fifo'){refusal={issues:blocked,both:false};restoreBadge();drawResults();$('freRefusal').scrollIntoView({block:'nearest'});return;} // FIFORev alone: nothing to run
     const r=milpAlone();refusal={issues:blocked,both:true};drawResults();return r; // a comparison without FIFORev is the optimiser's run, rate scenarios included
   }
   const c={id:++serial,state:clone(A.state),mode:kind==='both'?mode.value:'single',running:true,phase:'main',stop:false,prev:current,
     slots:(kind==='both'?['milp','fifo']:['fifo']).map(k=>({kind:k,status:'queued',ms:0,pct:0}))};
   A.runKind=kind;A.lastError=null;$('verifyError').classList.add('hide');
   current=c;$('freResults').open=false;A.runId=c.id;begin(c);drawResults();
   try{if(c.mode==='concurrent')await Promise.all(c.slots.map(s=>runSlot(c,s)));else for(const s of c.slots)await runSlot(c,s);if(c===current){await postProcess(c);if(!c.stop&&A.compareRates)await optionalRates(c);}}finally{finish(c);}
 };
 A.compareRemainingRates=async function(){if(!current||current.stale||!current.selected)return nativeRates.apply(this,arguments);if(A.busy)return;const c=current,s=c.slots.find(s=>s.kind===c.selected);if(!s?.view)return;c.running=true;c.stop=false;c.forceRates=true;c.id=++serial;c.phase='rates';begin(c);try{await optionalRates(c,[s]);}finally{finish(c);}};
 syncEngine();
})();
