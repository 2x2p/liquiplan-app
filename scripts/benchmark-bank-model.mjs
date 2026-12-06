#!/usr/bin/env node
// Offline, reproducible benchmark using LiquiPlan's real embedded solver.
// This is NOT a HiGHS baseline; the embedded backend may thin the candidate grid.
// Usage: node scripts/benchmark-bank-model.mjs [--original=/path] [--preset=g|demo|ruhestand|zinsfalle] [--trace] [--full-grid]
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), option = k => args.find(a=>a.startsWith('--'+k+'='))?.slice(k.length+3);
const original = option('original'), only = option('preset'), trace = args.includes('--trace'), fullGrid = args.includes('--full-grid');
const modules = ['core/core','core/presets','solver/model','solver/simplex','solver/backends','solver/engine','solver/optimize','app/sim'];
function load(dir) { const ctx=vm.createContext({}); for(const f of modules) vm.runInContext(readFileSync(resolve(dir,'src',f+'.js'),'utf8'),ctx,{filename:f}); return ctx.LP; }
function digest(placements) { let h=2166136261; for(const c of JSON.stringify(placements)) h=Math.imul(h^c.charCodeAt(0),16777619)>>>0; return h.toString(16).padStart(8,'0'); }
function modelShape(LP,P,T,grid) { const M=LP.model.buildModel(P,T,{obj:'wealth',integer:true,nativeSemi:true,allowBeyond:true,grid}); return {rows:M.rows.length,cols:M.cols.length,candidates:M.meta.cands.length}; }
async function run(dir,id,uncapped=false) {
  const LP=load(dir), state=LP.presets[id](); if(uncapped){state.bankCap.on=false; for(const b of state.banks||[])delete b.cap;}
  const P=LP.core.prepare(state), hint=LP.sim.run(P,LP.sim.withPins(P,[])).Tstar, engine=new LP.solve.Engine(null), calls=[];
  // Diagnostic only: a separate instance of the same LP backend disables the optimizer's embedded-only grid thinning.
  // No HiGHS, no extra feasibility backend, no change to production code.
  if(fullGrid){engine.primary=new LP.solve.EmbeddedBackend();engine.primary.name='Embedded LP + B&B (full-grid diagnostic)';}
  for(const k of ['lp','milp','ask']){const fn=engine[k];engine[k]=async function(build,o){const t=performance.now(),w=LP.simplex.now();const r=await fn.call(this,build,o);const x={kind:k,wallMs:Math.round(performance.now()-t),workMs:Math.round(LP.simplex.now()-w),rows:r.M.rows.length,cols:r.M.cols.length,status:r.status,nodes:r.nodes??null};calls.push(x);if(trace)console.error(JSON.stringify(x));return r;};}
  const t0=performance.now(), r=await LP.solve.optimize(P,{integer:true,loHint:hint,timeScale:1,unlimited:false},engine,p=>{if(trace)console.error(JSON.stringify(p));});
  const wallMs=Math.round(performance.now()-t0), v=LP.sim.verify(P,r);
  const result={preset:id,fullGridDiagnostic:fullGrid,variant:uncapped?'without caps':'as supplied',solver:r.solver,rateScenario:state.rateScenario,horizonMonths:P.H,products:P.products.length,runwayMonths:v.sim.Tstar+1,lpBoundMonths:r.TLP+1,interestEUR:Math.round(v.sim.interestToT*100)/100,placements:r.placements.length,digest:digest(r.placements),verified:v.ok,errors:v.errors,wallMs,lpCalls:engine.stats.lp,milpCalls:engine.stats.milp,milpWallMs:calls.filter(c=>c.kind==='milp').reduce((n,c)=>n+c.wallMs,0),workMs:calls.reduce((n,c)=>n+c.workMs,0),maxMilpRows:Math.max(0,...calls.filter(c=>c.kind==='milp').map(c=>c.rows)),maxMilpCols:Math.max(0,...calls.filter(c=>c.kind==='milp').map(c=>c.cols)),notes:r.notes,stages:r.stages,fullGridModelAtLPBound:r.TLP>=0?modelShape(LP,P,r.TLP,0):null};
  if(trace)result.calls=calls;
  console.log(JSON.stringify(result));if(!v.ok)process.exitCode=1;return result;
}
const ids=only?[only]:['g','demo'];
for(const id of ids){
  let old=null;if(original && id!=='demo')old=await run(resolve(original),id);
  const current=await run(ROOT,id);
  if(old){const keys=['runwayMonths','lpBoundMonths','interestEUR','placements','digest'];const equal=keys.every(k=>old[k]===current[k]);console.log(JSON.stringify({comparison:id,legacyResultIdentical:equal}));if(!equal)process.exitCode=1;}
  if(id==='demo')await run(ROOT,id,true);
}
