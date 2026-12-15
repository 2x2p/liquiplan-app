// Run inside the built app with page.evaluate(rateComparisonSmoke).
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
    check('default off, both controls unchecked',!A.compareRates&&!$('in-compare-rates').checked&&!$('runCompareRates').checked);
    // Use real embedded backend so this test does not depend on network services.
    const P=LP.core.prepare(st),base={tg:LP.sim.allTagesgeld(P),naive:LP.sim.naive(P)};
    const res=await LP.solve.optimize(P,{integer:true,loHint:LP.sim.run(P,LP.sim.withPins(P,[])).Tstar,timeScale:0.1,unlimited:false},new LP.solve.Engine(null),()=>{});
    const ver=LP.sim.verify(P,res),r={P,base,res,ver,sim:ver.sim};
    check('actual embedded result independently verified',ver.ok);
    if(!ver.ok)throw Error('fixture did not verify');
    A.solveState=controlled; S.cancelAll=function(){cancelled++;for(const j of queue.splice(0))j.reject(Error('cancelled'));cancel.call(S);};
    let run=A.run(); await wait(()=>queue.length===1);
    check('modal switch accessible during primary',!$('runSheet').classList.contains('hide')&&!$('runCompareRates').disabled);
    toggle('runCompareRates',true); check('modal on syncs settings',A.compareRates&&$('in-compare-rates').checked);
    toggle('runCompareRates',false); check('modal off syncs settings, does not cancel primary',!$('in-compare-rates').checked&&queue.length===1);
    take().resolve(r); await run;
    check('off skips every extra solve',calls.join(',')==='primary'&&Object.keys(A.view.scen).length===1);
    check('skipped rows labelled and manual button enabled',$('scenTable').textContent.includes('Not calculated')&&!$('btnCompareRates').disabled);
    await wait(()=>!V.RS.open);
    const main=A.view, primary=A.view.res, originalSummary=JSON.stringify(A.view.scen[st.rateScenario]);
    $('btnCompareRates').click(); await wait(()=>queue.length===1);
    check('results button starts only alternatives',calls.length===2&&calls[1]!=='primary'&&V.RS.phase==='scen');
    const first=calls[1]; take().resolve(r); await wait(()=>queue.length===1);
    const c=cancelled; toggle('runCompareRates',false); await tick();
    check('off cancels active optional solve',cancelled===c+1&&queue.length===0&&!A.busy&&!V.RS.open);
    check('completed primary and alternative retained',A.view===main&&A.view.res===primary&&A.view.scen[first]&&JSON.stringify(A.view.scen[st.rateScenario])===originalSummary);
    check('retry button enabled after stop',!$('btnCompareRates').disabled);
    $('btnCompareRates').click(); await wait(()=>queue.length===1); const failed=calls.at(-1);
    check('retry does not recalculate completed scenarios',failed!==first&&failed!=='primary');
    take().reject(Error('synthetic optional error')); await wait(()=>queue.length===1);
    check('optional error retains primary and is labelled',A.view===main&&A.view.scen[failed]?.error&&$('scenTable').textContent.includes('Calculation failed'));
    while(A.busy){if(queue.length)take().resolve(r);await tick();}
    await wait(()=>!V.RS.open);
    check('primary remains verified after comparison failure',A.view.res===primary&&!A.lastError&&!A.stale);
    $('btnCompareRates').click(); await wait(()=>queue.length===1);check('retry only failed scenario',calls.at(-1)===failed);
    take().resolve(r); await wait(()=>!A.busy);await wait(()=>!V.RS.open);
    check('all scenarios completed, retry disabled',$('btnCompareRates').disabled&&LP.core.scenariosFor(st).every(sc=>A.view.scen[sc]&&!A.view.scen[sc].fail));
    toggle('in-compare-rates',false);check('settings sync and no stale primary',!$('runCompareRates').checked&&!A.stale);
    run=A.run();await wait(()=>queue.length===1);toggle('runCompareRates',true);take().resolve(r);await wait(()=>queue.length===1);
    check('turning on mid-primary schedules alternatives',V.RS.phase==='scen'&&calls.at(-1)!=='primary');
    $('runAbort').click();await run;check('stop comparison button preserves new primary',A.view?.res===primary&&!A.busy&&!A.compareRates);
    // Exercise the real worker client with a deliberately busy, non-financial test worker.
    A.solveState=original; S.cancelAll=cancel;
    S.kill(); S.mainOnly=false;
    const url=URL.createObjectURL(new Blob(['onmessage=function(){while(true){};}'],{type:'text/javascript'}));
    const busyWorker=new Worker(url); URL.revokeObjectURL(url); S.worker=busyWorker;
    const comparison=A.compareRemainingRates(); await wait(()=>Object.keys(S.jobs).length===1);
    const gen=S.gen; toggle('runCompareRates',false); await comparison;
    check('actual worker terminated/replaced and job cleared',S.worker!==busyWorker&&S.gen>gen&&Object.keys(S.jobs).length===0&&A.view.res===primary);
    S.kill(); S.mainOnly=true;
    await A.compareRemainingRates(); await wait(()=>!V.RS.open);
    check('optional work never falls back to blocking main thread',Object.keys(S.jobs).length===0&&A.view.res===primary&&Object.values(A.view.scen).some(x=>x.workerRequired));
    S.mainOnly=false; S.start();
    A.markStale();check('stale plan cannot start separate comparison',$('btnCompareRates').disabled);
    $('langDe').click();check('German labels available',$('runCompareRates').parentElement.textContent.includes('Zinsszenarien vergleichen'));
  } catch(e){results.push({name:String(e.stack||e),ok:false});}
  finally {A.solveState=original;S.cancelAll=cancel;A.setCompareRates(false);A.markStale();}
  return results;
}
