/* One progress sheet, one result interface. The selected view is never reconstructed by the other engine. */
(function(){
 'use strict';
 const LP=window.LP,A=LP.app,V=LP.views,$=A.$,el=A.el,C=LP.core,SIM=LP.sim;
 const nativeRun=A.run,nativeStale=A.markStale,nativeAbort=A.abortRun,nativeRates=A.compareRemainingRates,setRates=A.setCompareRates,renderAll=A.renderAll;
 const clone=x=>JSON.parse(JSON.stringify(x)),tr=(en,de)=>A.lang==='de'?de:en,engine=$('freEngine'),mode=$('freMode');
 let current=null,serial=0,rateJob=null;
 // A progress snapshot contains no financial input, worker, internal result or view.
 function status(c){return {phase:c.phase,finished:!c.running,rateLabel:c.rateLabel,ratePct:c.ratePct,slots:c.slots.map(({kind,status,ms,pct,started,detail})=>({kind,status,ms,pct,started,detail}))};}
 function report(c=current){if(!c||c!==current)return;V.RS.engines=status(c);V.paintRun();}
 A.stopComparisonEngine=kind=>{const s=current?.slots.find(s=>s.kind===kind);if(s)stopSlot(s);};
 mode.value=(navigator.hardwareConcurrency||1)>=4?'concurrent':'sequential';
 engine.onchange=()=>{$('freModeLabel').classList.toggle('hide',engine.value!=='both');};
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
 function drawResults(){
   const c=current,host=$('frePanels'),panel=$('freResults');host.replaceChildren();
   const good=c?.slots.filter(s=>s.view)||[],active=!!c&&!c.stale&&!c.running&&c.slots.some(s=>s.status!=='queued'&&s.status!=='running');
   // The engine name identifies the actual displayed result, never the next-run selector.
   const v=A.view, identity=$('freResultIdentity'), picker=$('freView');
   $('freResultLine').classList.toggle('hide',!v);
   identity.textContent=v?tr('Result: ','Ergebnis: ')+(v.engine==='fifo'?'FIFORev v35.3':'MILP'):'';
   identity.classList.toggle('hide',active&&good.length>1); // the result selector identifies the engine when comparing
   $('freViewControl').classList.toggle('hide',!active||good.length<2);
   panel.classList.toggle('hide',!active);
   if(!active)return;
   // Failures remain visible; successful detailed diagnostics are collapsed by default.
   if(!good.length)panel.open=true;
   $('freDisclaimer').textContent=tr('Experimental comparison. MILP pools monthly liquidity and limits deposit principal; FIFORev tracks dated balances and total exposure (Home Bank cap is a redistribution target). Monthly audit is not full common verification. Reference strategies are monthly estimates.','Experimenteller Vergleich: MILP bündelt Monatsliquidität und begrenzt Festgeldkapital. FIFORev prüft datierte Salden und Gesamtrisiko (Hausbanklimit als Umschichtungsziel). Monatsprüfung ersetzt keine gemeinsame Vollprüfung. Referenzstrategien sind Monatsschätzungen.');
   $('freViewLabel').textContent=tr('Result','Ergebnis');picker.replaceChildren();
   for(const s of good)picker.append(el('option',{value:s.kind,text:s.kind==='fifo'?'FIFORev v35.3':'MILP'}));picker.value=c.selected||good[0]?.kind||'';picker.disabled=!good.length;
   const common=good.length===2?Math.min(...good.map(s=>Math.min(s.view.sim.Tstar+1,s.view.audit.months))):0;
   const table=el('table',{class:'tbl'},el('thead',{},el('tr',{},[el('th',{text:tr('Engine','Verfahren')}),...c.slots.map(s=>el('th',{text:s.kind==='fifo'?'FIFORev':'MILP'}))]))),body=el('tbody');
   const row=(name,fn)=>body.append(el('tr',{},[el('td',{text:name}),...c.slots.map(s=>el('td',{text:String(fn(s))}))]));
   row(tr('Status','Status'),s=>s.status+(s.status==='failed'?' · '+s.detail:''));
   row(tr('Funded months (native)','Gedeckte Monate (nativ)'),s=>s.view?s.view.sim.Tstar+1:'—');
   row(tr('Shared monthly audit','Gemeinsame Monatsprüfung'),s=>s.view?s.view.audit.months:'—');
   row(tr('Interest through month '+common,'Zinsen bis Monat '+common),s=>s.view&&common?A.eur2(s.view.audit.rows[common-1].realizedInterest):'—');
   row(tr('Runtime','Laufzeit'),s=>s.view?V.elapsed(s.ms):'—');
   row(tr('Backend','Rechenkern'),s=>s.view?s.view.res.solver||'MILP':'—');
   table.append(body);host.append(table);
   const fifo=good.find(s=>s.kind==='fifo');if(fifo){const o=fifo.view.diagnostics;host.append(el('p',{class:'small',text:tr('FIFORev: missed checkpoints / reserve exception days / bank warnings: ','FIFORev: verpasste Termine / Reserveabweichung (Tage) / Bankwarnungen: ')+[o.fundingCheckpointSummary.missed,o.reserveDaysOutsideTolerance,o.capFlags.length].join(' / ')}));const work=o.computation;if(work)host.append(el('p',{class:'small',text:tr('Search: ','Suche: ')+work.searchReplays+' '+tr('replays · interest ranking ','Prüfläufe · Zinsbewertung ')+A.eur2(work.interestRankingQuantumCents/100)+' · '+o.searchStatus}));const d=el('details',{},el('summary',{text:tr('Compatibility report','Kompatibilitätsbericht')}));for(const i of fifo.view.compatibility.issues)d.append(el('p',{class:'small',text:i.severity+': '+i.message}));host.append(d);}
 }
 $('freView').onchange=()=>select(current?.slots.find(s=>s.kind===$('freView').value));
 function output(view){return {P:view.P,res:view.res,sim:view.sim,base:view.base,scenarios:view.scen,audit:view.audit,actions:A.buildActions(view),compatibility:view.compatibility,diagnostics:view.diagnostics};}
 A.exportResultJson=function(){
   if(A.busy||A.stale||!A.view){A.toast(tr('Calculate a current result before exporting.','Vor dem Export ein aktuelles Ergebnis berechnen.'),true);return;}
   const c=current&&!current.running&&!current.stale?current:null;
   const data={format:'liquiplan-engine-results',version:2,mode:c?.mode||'single',selected:c?.selected||A.view.engine||'milp',results:c?c.slots.map(({kind,status,ms,view})=>({kind,status,ms,output:view?output(view):null})):[{kind:A.view.engine||'milp',status:'completed',ms:A.view.ms,output:output(A.view)}]};
   return A.saveFile('liquiplan-engine-results.json',JSON.stringify(data,null,2),'application/json');
 };
 A.renderAll=function(){renderAll();drawResults();};
 function stopSlot(s){if(s.status==='queued'||s.status==='running'){s.status='cancelled';if(s.started)s.ms=performance.now()-s.started;s.job?.cancel();report();}}
 function stopAll(c){c.stop=true;c.slots.forEach(stopSlot);rateJob?.cancel();}
 A.setCompareRates=function(on){setRates(on);if(!on&&current?.running&&current.phase==='rates')rateJob?.cancel();};
 A.markStale=function(){if(current){const c=current;c.stale=true;current=null;stopAll(c);}const ret=nativeStale.apply(this,arguments);drawResults();return ret;};
 A.abortRun=function(){if(current?.running&&V.RS.engines&&V.RS.token===current.id){if(current.phase==='rates'){A.setCompareRates(false);}else stopAll(current);return;}return nativeAbort.apply(this,arguments);};
 const stages={load:3,search:15,wealthLP:32,tieLP:45,milp:55,milp2:72,tie:80,cap:85,slack:93,more:95};
 // Keep internal work counters, timestamps and trials out of the default progress display.
 const stageLabels={
   'Validating inputs and building calendar':['Preparing inputs','Eingaben prüfen'],
   'Initial cash benchmark':['Cash benchmark','Liquiditätsvergleich'],
   'Cash-only benchmark transfers':['Cash benchmark','Liquiditätsvergleich'],
   'Constructing weekly FIFORev deposit ladder':['Constructing deposit ladder','Festgeldleiter aufbauen'],
   'Recovering runway':['Extending runway','Reichweite verlängern'],
   'Recovering runway from newly available cash':['Extending runway','Reichweite verlängern'],
   'Recovering runway from accepted interest':['Extending runway','Reichweite verlängern'],
   'Consolidating weekly contracts':['Combining deposits','Anlagen bündeln'],
   'Consolidating final contracts':['Combining deposits','Anlagen bündeln'],
   'Consolidating compatible deposit contracts':['Combining deposits','Anlagen bündeln'],
   'Consolidating all weekly placement legs':['Combining deposits','Anlagen bündeln'],
   'Optimizing interest on idle cash':['Investing surplus','Überschuss anlegen'],
   'Verifying week-three funding checkpoints':['Checking liquidity','Liquidität prüfen'],
   'Redistributing excess bank balances':['Redistributing funds','Guthaben umschichten'],
   'Checking minimum discretionary transfers':['Checking transfers','Überweisungen prüfen'],
   'Checking Bank0 savings reserve':['Checking reserve','Reserve prüfen'],
   'Testing accessible savings top-ups':['Allocating savings','Tagesgeld verteilen'],
   'Final independent verification':['Verifying plan','Plan prüfen'],
   'Preparing projection tables':['Preparing result','Ergebnis aufbereiten']
 };
 function fifoProgressText(p){
   const names=stageLabels[p.stage],label=names?tr(...names):tr('Calculating','Berechnung');
   const unit=({'funding targets':tr('targets','Ziele'),requirements:tr('requirements','Bedarfe'),'contract groups':tr('groups','Gruppen'),'ledger days':tr('days','Tage')})[p.unit];
   return label+(unit&&p.processed!=null&&p.total!=null?' · '+p.processed+'/'+p.total+' '+unit:'');
 }
 V.fifoProgressText=fifoProgressText;
 function progress(c,s,p){if(c!==current||s.status!=='running')return;s.pct=Math.max(s.pct||0,s.kind==='fifo'?p.percent||0:stages[p.stage]||0);s.detail=s.kind==='fifo'?fifoProgressText(p):A.t('s_stage_'+p.stage,{T:p.T!=null?p.T+1:''});report();}
 async function runSlot(c,s){
   if(c.stop||s.status==='cancelled')return;s.status='running';s.started=performance.now();report();
   try{s.job=makeJob(s.kind,c.state,c.state.rateScenario,p=>progress(c,s,p));const r=await s.job.promise;if(c!==current||s.status==='cancelled')return;s.ms=performance.now()-s.started;s.raw=r;s.status='calculated';s.detail=tr('Calculation complete','Berechnet');s.pct=100;}
   catch(e){if(s.status!=='cancelled'){s.status='failed';s.detail=String(e.message||e);}}
   finally{s.ms=performance.now()-s.started;s.job=null;if(c===current)report(c);}
 }
 // Application-owned post-processing. The progress sheet only receives status snapshots.
 async function postProcess(c){
   c.phase='output';report(c);
   for(const s of c.slots.filter(s=>s.status==='calculated')){
     if(c!==current)return;
     s.status='projecting';s.detail=tr('Preparing result','Ergebnis aufbereiten');report();
     await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
     if(c!==current)return;
     try{s.view=makeView(s,s.raw,c.state,c.state.rateScenario);s.status='completed';s.detail='';}
     catch(e){s.status='failed';s.detail=String(e.message||e);}
     report();
   }
 }
 async function optionalRates(c,selected){
   c.phase='rates';const jobs=[];for(const s of selected||c.slots.filter(s=>s.view))for(const sc of C.scenariosFor(c.state))if(sc!==c.state.rateScenario&&(!s.view.scen[sc]||s.view.scen[sc].fail))jobs.push({s,sc});
   for(let i=0;i<jobs.length;i++){if(c!==current||c.stop||!A.compareRates)break;const {s,sc}=jobs[i];c.rateLabel=(s.kind==='fifo'?'FIFORev':'MILP')+' · '+A.t('sc_'+sc)+' ('+(i+1)+'/'+jobs.length+')';c.ratePct=100*i/jobs.length;A.activeRateScenario=sc;report(c);
     let j;try{j=rateJob=makeJob(s.kind,c.state,sc,p=>{if(c===current){c.ratePct=100*(i+(s.kind==='fifo'?(p.percent||0):stages[p.stage]||0)/100)/jobs.length;report(c);}});const r=await j.promise;if(c!==current||!A.compareRates||c.stop)break;const v=makeView(s,r,c.state,sc);s.view.scen[sc]=summary(v);}catch(e){if(c===current&&A.compareRates&&!c.stop)s.view.scen[sc]={fail:true,error:true};}finally{if(rateJob===j)rateJob=null;}
   }
   A.activeRateScenario=null;
 }
 function begin(c){A.busy=true;V.setBusy(true,A.t('s_solving'),6);V.runOpen(c.id,0,{engines:status(c)});}
 function finish(c){if(c!==current)return;c.running=false;A.busy=false;A.activeRateScenario=null;V.runClose();
   if(c.slots.some(s=>s.view)){if(!c.selected)select(c.slots.find(s=>s.view));A.renderAll();V.badgeDone(A.view.ms);}else{const n=$('verifyError');n.classList.remove('hide');n.textContent=c.slots.map(s=>s.kind+': '+(s.detail||s.status)).join(' · ');if(!A.view)A.lastError='solve';A.renderAll();V.setBusy(false,A.t('s_failed'));}
   drawResults();
 }
 A.run=async function(){
   if(A.busy&&current?.running)return;
   if(engine.value==='milp'){current=null;$('freResults').open=false;drawResults();try{return await nativeRun.apply(this,arguments);}finally{drawResults();}}
   if(A.busy||!V.hasData(A.state))return;
   const c={id:++serial,state:clone(A.state),mode:engine.value==='both'?mode.value:'single',running:true,phase:'main',stop:false,slots:(engine.value==='both'?['milp','fifo']:['fifo']).map(kind=>({kind,status:'queued',ms:0,pct:0}))};
   current=c;$('freResults').open=false;A.runId=c.id;begin(c);drawResults();
   try{if(c.mode==='concurrent')await Promise.all(c.slots.map(s=>runSlot(c,s)));else for(const s of c.slots)await runSlot(c,s);if(c===current){await postProcess(c);if(!c.stop&&A.compareRates)await optionalRates(c);}}finally{finish(c);}
 };
 A.compareRemainingRates=async function(){if(!current||current.stale||!current.selected)return nativeRates.apply(this,arguments);if(A.busy)return;const c=current,s=c.slots.find(s=>s.kind===c.selected);if(!s?.view)return;c.running=true;c.finished=false;c.stop=false;c.id=++serial;c.phase='rates';A.setCompareRates(true);begin(c);try{await optionalRates(c,[s]);}finally{finish(c);}};
})();
