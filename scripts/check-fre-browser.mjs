// Real worker browser test. Network can be blocked; chart test doubles record actual view options.
export async function freBrowserSmoke(){
 const A=LP.app,V=LP.views,$=A.$,t=A.t,results=[];const done=()=>($('frePanels').textContent.split(t('fre_st_completed')).length-1);/* status words come from the language files */const check=(name,ok)=>results.push({name,ok:!!ok});
 const wait=async(f,ms=20000)=>{let end=Date.now()+ms;while(Date.now()<end){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('timeout '+$('frePanels').textContent.slice(0,200));};
 const clone=x=>JSON.parse(JSON.stringify(x));
 let st=clone(LP.presets.demo());Object.assign(st,{horizon:6,startDate:'2027-01-01',needStart:'2027-01-01',need:1000,needIdx:0,giro:10000,tg:0,tgRate:0,buffer:0,lead:0,weekly:{on:false,nextDate:''},bankCap:{on:false},rateScenario:'current',rateEvents:[],products:[{id:'p',bankId:'demo-home',bank:'Home Bank',label:'1 M',term:1,rate:3,min:100,max:10000,conv:'quarterly',on:true}],existing:[],streams:[],oneoffs:[],overrides:{},pins:[],tax:{on:false},unlimited:false});st.banks.forEach(b=>delete b.cap);
 const opts={};window.echarts={init(node){return {setOption(o){if(o.series)opts[node.id]=o;},clear(){delete opts[node.id];},resize(){}};}};
 let seqResult,parResult;
 try{
 A.wizard.hide();A.applyState(st);$('langEn').click();
 check('MILP default, rate comparison off',$('freEngine').value==='milp'&&!A.compareRates);
 $('freEngine').value='both';$('freEngine').dispatchEvent(new Event('change'));check('mode visible only for compare',!$('freModeLabel').classList.contains('hide'));
 for(const mode of ['sequential','concurrent']){
   $('freMode').value=mode;const promise=A.run();await wait(()=>V.RS.visible);
   check(mode+' uses original progress sheet',!$('runSheet').classList.contains('hide')&&!document.getElementById('freDialog'));
   check(mode+' progress state has no financial results or workers',V.RS.engines.slots.every(s=>!('raw'in s)&&!('view'in s)&&!('job'in s))&&!('state'in V.RS.engines));
   check(mode+' no result in modal',!$('runSheet').textContent.includes('Shared monthly audit')&&$('freResults').classList.contains('hide'));
   await promise;
   const txt=$('frePanels').textContent;check(mode+' both worker results displayed in main UI',txt.includes(t('fre_rowMonths'))&&txt.includes(t('fre_rowOwn'))&&done()===2&&txt.includes(t('fre_nameFifo'))&&txt.includes(t('fre_nameMilp')));
   check(mode+' details collapsed, selected engine identified',!$('freResults').open&&$('freResultIdentity').classList.contains('hide')&&$('freView').value==='milp'&&!$('freViewControl').classList.contains('hide'));
   check(mode+' sheet closed and selected main views',!V.RS.open&&!!A.view&&!$('freResults').classList.contains('hide')&&A.view.sim.Tstar===5);
   const rows=[...$('frePanels').querySelectorAll('tbody tr')];const metrics=rows.slice(1,4).map(x=>x.textContent);if(mode==='sequential')seqResult=metrics;else parResult=metrics;
   $('freView').value='fifo';$('freView').dispatchEvent(new Event('change'));
   const f=A.view;check(mode+' selecting FIFORev switches canonical main result',f.engine==='fifo'&&f.sim.Tstar===5&&!f.raw&&f.plannedActions.length>0);
   check(mode+' identity tracks actual result selection',$('freResultIdentity').classList.contains('hide')&&$('freView').value==='fifo'&&$('freView').selectedOptions[0].textContent.includes('FIFORev'));
   check(mode+' FIFORev ladder and actions populated',$('gantt').querySelectorAll('button').length>0&&$('acts').querySelectorAll('tbody tr').length>0);
   check(mode+' FIFORev balance chart and waterfall options wired',opts.chartMain?.series.some(s=>s.name==='In transit / pending')&&opts.chartWf?.series[0].data.length>1&&opts.chartScen?.series.length===3);
   check(mode+' waterfall reconciles each month',f.sim.s.every((s,i)=>Math.abs(s-((i?f.sim.s[i-1]:f.P.s0)+f.sim.actualIn[i]+f.sim.intTG[i]+f.sim.trCash[i]-f.sim.paidNeed[i]-f.sim.paidOut[i]-f.sim.place[i]+f.sim.transitChange[i]))<.005));
   $('freView').value='milp';$('freView').dispatchEvent(new Event('change'));check(mode+' original result selectable',A.view.engine==='milp'&&A.view.sim.Tstar===5&&!opts.chartMain.series.some(s=>s.name==='In transit / pending'));
 }
 check('sequential and concurrent financial audit results equal',JSON.stringify(seqResult)===JSON.stringify(parResult));
 // Actual worker cancellation and observer clock with no incoming progress messages.
 $('freEngine').value='fifo';$('freEngine').dispatchEvent(new Event('change'));
 const job=A.fifoJob(st,'current',()=>{});job.cancel();let cancelled=false;try{await job.promise;}catch(e){cancelled=e.message==='cancelled';}check('real FIFORev worker cancellation',cancelled);
 V.runOpen(999,0,{engines:{phase:'main',slots:[{kind:'fifo',status:'running',started:performance.now(),ms:0,pct:5,detail:{k:'fifo',p:{stage:'Cash-only benchmark transfers'}}}]}});
 await wait(()=>V.RS.visible&&!!$('runElapsed-fifo'),3000);const before=$('runElapsed-fifo').textContent;await wait(()=>$('runElapsed-fifo').textContent!==before,3000);check('original progress clock advances with no worker message',true);
 check('single FIFORev has one progress bar and one cancel button',$('runSheet').querySelectorAll('[role=progressbar]').length===1&&$('runSteps').querySelectorAll('button').length===0&&!$('runAbort').classList.contains('hide'));
 const spin=$('runSteps').querySelector('.ic'),row=spin.parentElement;await wait(()=>spin.getAnimations().length>0,3000);const animation=spin.getAnimations()[0];
 const priorTime=animation.currentTime;for(let i=0;i<5;i++){V.RS.engines={...V.RS.engines,slots:[{...V.RS.engines.slots[0],detail:{k:'fifo',p:{stage:'Recovering runway',processed:i,total:9,unit:'requirements'}},pct:6+i}]};V.paintRun();await new Promise(r=>setTimeout(r,40));}
 check('progress messages preserve spinner node and animation',$('runSteps').querySelector('.ic')===spin&&spin.getAnimations()[0]===animation&&animation.currentTime>priorTime&&row.textContent.includes(V.fifoProgressText({stage:'Recovering runway',processed:4,total:9,unit:'requirements'})));
 V.RS.engines.phase='output';V.RS.engines.slots[0].status='projecting';V.paintRun();check('spinner continues into output preparation',spin.getAnimations()[0]===animation&&row.classList.contains('now'));
 V.RS.engines.slots[0].status='completed';V.paintRun();check('finished engine shows check instead of spinner',row.classList.contains('done')&&spin.getAnimations().length===0);V.runClose();
 V.runOpen(1000,0,{engines:{phase:'main',slots:[{kind:'milp',status:'running',started:performance.now(),ms:0,pct:10},{kind:'fifo',status:'queued',ms:0,pct:0}]}});
 const stops=[...$('runSteps').querySelectorAll('button')];check('comparison retains independent stop and skip, one overall bar',stops.length===2&&stops[0].textContent===t('fre_stopEngine')&&stops[1].textContent===t('fre_skip')&&$('runSheet').querySelectorAll('[role=progressbar]').length===1);
 const origStop=A.stopComparisonEngine;let stopped;A.stopComparisonEngine=kind=>{stopped=kind;};stops[1].click();A.stopComparisonEngine=origStop;check('independent stop targets the correct engine',stopped==='fifo');
 V.RS.engines.slots[0].status='calculated';V.RS.engines.slots[0].ms=1234;V.RS.engines.slots[1].status='running';V.RS.engines.slots[1].started=performance.now();V.paintRun();check('last active engine uses only Cancel',$('runSteps').querySelectorAll('button').length===0);
 const [doneRow,activeRow]=$('runSteps').querySelectorAll('li');check('worker completion checks first engine immediately',doneRow.classList.contains('done')&&doneRow.querySelector('.ic').getAnimations().length===0&&doneRow.textContent.includes(t('fre_st_calculated'))&&activeRow.classList.contains('now'));
 V.RS.engines.phase='output';V.RS.engines.slots[0].status='projecting';V.RS.engines.slots[1].status='calculated';V.paintRun();check('comparison checks stay visible throughout output preparation',[...$('runSteps').querySelectorAll('li')].every(x=>x.classList.contains('done')&&x.querySelector('.ic').getAnimations().length===0)&&$('runStep').textContent===t('fre_runPrepare')&&!$('runStep').classList.contains('compact-status'));V.runClose();
 const p={stage:'Constructing weekly FIFORev deposit ladder',processed:112,total:121,unit:'funding targets',target:'2036-03-01',cashAttempts:28};
 check('concise English progress',V.fifoProgressText(p)==='Building the deposit ladder · 112 of 121 payments');$('langDe').click();check('concise German progress',V.fifoProgressText(p)==='Festgeld-Leiter aufbauen · 112 von 121 Zahlungen');$('langEn').click();
 let run=A.run();await run;check('FIFORev alone populates main views',A.view.engine==='fifo'&&done()===1&&!V.RS.open);check('single engine compact result and no duplicate export',!$('freResults').open&&$('freViewControl').classList.contains('hide')&&$('freResultIdentity').textContent===t('fre_shown',{e:t('fre_nameFifo')})&&!document.getElementById('freDownload')&&$('menuExport').contains($('btnDlResultJson')));
 let captured;const save=A.saveFile;A.saveFile=(n,d)=>{captured=JSON.parse(d);};$('btnDlResultJson').click();A.saveFile=save;
 check('JSON exports prepared output rather than internal calculation',captured?.results[0].output.sim.fifo===true&&captured.results[0].output.actions.length===A.buildActions(A.view).length&&!('internal'in captured.results[0]));
 $('freEngine').value='both';$('freEngine').dispatchEvent(new Event('change'));$('freMode').value='concurrent';A.setCompareRates(true);
 run=A.run();await wait(()=>V.RS.engines?.phase==='rates');$('runCompareRates').checked=false;$('runCompareRates').dispatchEvent(new Event('change'));await run;
 check('stop optional rates preserves both primary outputs',!A.compareRates&&done()===2&&!V.RS.open);
 $('freEngine').value='fifo';$('freEngine').dispatchEvent(new Event('change'));const previous=A.view;st.tax={on:true,allowance:0};A.applyState(st);await A.run();const refusal=$('freRefusal');check('unsupported tax is refused in plain words, not as an error',!refusal.classList.contains('hide')&&refusal.textContent.includes(t('fre_refuseTitle'))&&refusal.textContent.includes(t('fre_bl_tax',{g:t('f_taxOn')}))&&$('verifyError').classList.contains('hide')&&!$('solverBadge').classList.contains('err'));check('previous result remains stale not replaced',A.view===previous&&A.stale);
 }catch(e){results.push({name:String(e.stack||e),ok:false});}
 return {results,seqResult,parallel:parResult};
}
