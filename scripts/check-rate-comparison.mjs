// Run inside the built app with page.evaluate(rateComparisonSmoke). The optimiser alone compares the rate scenarios
// automatically (as in 1.6); Cancel during them keeps the plan and leaves the rest to "Fehlende Szenarien berechnen".
// A real verified embedded-solver plan is used for the primary result; controlled
// asynchronous replies exercise UI and cancellation deterministically.
export async function rateComparisonSmoke() {
  const A=LP.app,V=LP.views,$=A.$,S=A.solver, results=[];
  const check=(name,ok)=>results.push({name,ok:!!ok});
  const tick=()=>new Promise(r=>setTimeout(r,0));
  const wait=async f=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('timed out waiting for stage');};
  const original=A.solveState, cancel=S.cancelAll;
  const st=A.normalize(LP.presets.demo()); st.horizon=12; st.unlimited=false;
  A.wizard.hide(); A.applyState(st); $('langEn').click();
  const calls=[]; let queue=[], cancelled=0;
  function controlled(state,over){calls.push(over?.rateScenario||'primary');return new Promise((resolve,reject)=>queue.push({resolve,reject}));}
  function take(){if(!queue.length)throw Error('no pending solve');return queue.shift();}
  function toggle(id,v){$(id).checked=v;$(id).dispatchEvent(new Event('change'));}
  try {
    const sw=$('in-compare-rates').closest('.fre-rates');
    check('optimiser alone: no rate switch to choose, setting off',!A.compareRates&&sw&&sw.classList.contains('hide')&&!$('runCompareRates').checked);
    // Use real embedded backend so this test does not depend on network services.
    const P=LP.core.prepare(st),base={tg:LP.sim.allTagesgeld(P),naive:LP.sim.naive(P)};
    const res=await LP.solve.optimize(P,{integer:true,loHint:LP.sim.run(P,LP.sim.withPins(P,[])).Tstar,timeScale:0.1,unlimited:false},new LP.solve.Engine(null),()=>{});
    const ver=LP.sim.verify(P,res),r={P,base,res,ver,sim:ver.sim};
    check('actual embedded result independently verified',ver.ok);
    if(!ver.ok)throw Error('fixture did not verify');
    A.solveState=controlled; S.cancelAll=function(){cancelled++;for(const j of queue.splice(0))j.reject(Error('cancelled'));cancel.call(S);};
    let run=A.run(); await wait(()=>queue.length===1);
    check('progress sheet open, no rate switch during an optimiser run',!$('runSheet').classList.contains('hide')&&$('runCompare').classList.contains('hide'));
    take().resolve(r); await wait(()=>queue.length===1);
    check('the other rate scenarios follow automatically, as in 1.6',calls.length===2&&calls[1]!=='primary'&&V.RS.phase==='scen');
    const main=A.view, primary=A.view.res, originalSummary=JSON.stringify(A.view.scen[st.rateScenario]), first=calls[1];
    take().resolve(r); await wait(()=>queue.length===1);
    let c=cancelled; $('runAbort').click(); await run;
    check('Cancel during the scenarios stops only them',cancelled===c+1&&queue.length===0&&!A.busy&&!V.RS.open&&!A.compareRates);
    check('completed primary and alternative retained',A.view===main&&A.view.res===primary&&A.view.scen[first]&&JSON.stringify(A.view.scen[st.rateScenario])===originalSummary&&!A.stale);
    check('missing rows labelled, button to calculate them shown',$('scenTable').textContent.includes(A.t('sc_notCalculated'))&&!$('scenMore').classList.contains('hide')&&!$('btnCompareRates').disabled);
    $('btnCompareRates').click(); await wait(()=>queue.length===1); const failed=calls.at(-1);
    check('button calculates only the missing scenarios',failed!==first&&failed!=='primary'&&V.RS.phase==='scen'&&$('scenMore').classList.contains('hide'));
    take().reject(Error('synthetic optional error')); await wait(()=>queue.length===1);
    check('optional error retains primary and is labelled',A.view===main&&A.view.scen[failed]?.error&&$('scenTable').textContent.includes(A.t('sc_error')));
    while(A.busy){if(queue.length)take().resolve(r);await tick();}
    await wait(()=>!V.RS.open);
    check('primary remains verified after comparison failure',A.view.res===primary&&!A.lastError&&!A.stale);
    $('btnCompareRates').click(); await wait(()=>queue.length===1);check('retry only failed scenario',calls.at(-1)===failed);
    take().resolve(r); await wait(()=>!A.busy);await wait(()=>!V.RS.open);
    check('all scenarios completed, button gone',$('scenMore').classList.contains('hide')&&LP.core.scenariosFor(st).every(sc=>A.view.scen[sc]&&!A.view.scen[sc].fail));
    // a fresh run cancelled during its scenarios leaves rows to calculate later
    run=A.run();await wait(()=>queue.length===1);take().resolve(r);await wait(()=>queue.length===1);
    $('runAbort').click();await run;check('Cancel keeps the new primary',A.view?.res===primary&&!A.busy&&!A.stale);
    // Exercise the real worker client with a deliberately busy, non-financial test worker.
    A.solveState=original; S.cancelAll=cancel;
    S.kill(); S.mainOnly=false;
    const url=URL.createObjectURL(new Blob(['onmessage=function(){while(true){};}'],{type:'text/javascript'}));
    const busyWorker=new Worker(url); URL.revokeObjectURL(url); S.worker=busyWorker;
    const comparison=A.compareRemainingRates(); await wait(()=>Object.keys(S.jobs).length===1);
    const gen=S.gen; $('runAbort').click(); await comparison;
    check('actual worker terminated/replaced and job cleared',S.worker!==busyWorker&&S.gen>gen&&Object.keys(S.jobs).length===0&&A.view.res===primary);
    S.kill(); S.mainOnly=true;
    await A.compareRemainingRates(); await wait(()=>!V.RS.open);
    check('optional work never falls back to blocking main thread',Object.keys(S.jobs).length===0&&A.view.res===primary&&Object.values(A.view.scen).some(x=>x.workerRequired));
    S.mainOnly=false; S.start();
    A.markStale();check('stale plan cannot start separate comparison',$('btnCompareRates').disabled);
    // with FIFORev the scenarios are a choice: the switch appears and both copies stay in step
    $('freEngine').value='fifo';$('freEngine').dispatchEvent(new Event('change'));
    check('FIFORev shows the rate switch',!sw.classList.contains('hide'));
    toggle('in-compare-rates',true);check('settings switch syncs the progress sheet',A.compareRates&&$('runCompareRates').checked);
    toggle('in-compare-rates',false);check('and back',!A.compareRates&&!$('runCompareRates').checked);
    $('freEngine').value='milp';$('freEngine').dispatchEvent(new Event('change'));check('optimiser alone hides it again',sw.classList.contains('hide'));
    $('langDe').click();check('German labels available',$('runCompareRates').parentElement.textContent.includes('Zinsszenarien vergleichen'));
  } catch(e){results.push({name:String(e.stack||e),ok:false});}
  finally {A.solveState=original;S.cancelAll=cancel;A.setCompareRates(false);A.markStale();}
  return results;
}
