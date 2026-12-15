// Run node build.mjs first. The unchanged, full 120-month demo is a mandatory smoke test.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,resolve} from 'node:path';
import vm from 'node:vm';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),read=p=>readFileSync(resolve(root,p),'utf8');
for(const p of ['src/core/core.js','src/core/presets.js','src/solver/fiforev.js','src/solver/fiforev-adapter.js'])vm.runInThisContext(read(p),{filename:p});
const A=LP.fifoRevAdapter,F=LP.fifoRev;
assert.equal(F.version,35.3);
for(const [v,q] of [[0,1],[3000,1],[30000,10],[300000,100],[7000000,100]])assert.equal(F.precisionForVolume(v),q);
const html=read('dist/index.html'),script=id=>html.match(new RegExp('<script id="'+id+'">([\\s\\S]*?)</script>'))[1];
const isolated=vm.createContext({});vm.runInContext(script('src-core')+'\n'+script('src-fiforev'),isolated);
assert.equal(isolated.LP.fifoRev.version,35.3);assert.equal(isolated.LP.solve,undefined);assert.equal(isolated.LP.presets,undefined);
console.log('ok adaptive precision and isolated worker');
const state=LP.presets.demo(),snapshot=JSON.stringify(state),start=performance.now(),stages=new Set();
const {result:r}=A.planFromState(state,{},p=>stages.add(p.stage));const elapsed=performance.now()-start,work=r.search.diagnostics.computation;
assert.equal(JSON.stringify(state),snapshot);assert.equal(r.horizon,120);assert.equal(r.reconciliation,0);assert.deepEqual(r.errors,[]);
assert.ok(work.searchLedgerDays<=work.ledgerDayBudget);assert.ok(work.stages['Redistributing excess bank balances'].replays<=17);assert.ok(stages.has('Redistributing excess bank balances'));assert.ok(stages.has('Constructing weekly FIFORev deposit ladder'));assert.ok(stages.has('Final independent verification'));
assert.ok(r.runway>=r.baselineRunway);assert.ok(r.viewContracts.some(x=>x.kind==='new'),'cash-only result is not a successful investment search');assert.ok(r.capFlags.length,'must not hide pre-existing cap violations');
console.log(JSON.stringify({version:F.version,elapsedMs:Math.round(elapsed),horizon:r.horizon,runway:r.runway,interestCents:r.interest,placements:r.viewContracts.filter(x=>x.kind==='new').length,reconciliation:r.reconciliation,capWarnings:r.capFlags,computation:work},null,2));
console.log('ok full-horizon demo terminates, preserves input, budgets and financial accounting; cap feasibility is reported separately');
// The reported triple is a real contract merge, not a row aggregation.
const triple=r.actions.filter(a=>a.kind==='chain'&&a.legs.length===1&&a.legs[0].product.id==='lp-product:demo-p1'&&a.amount===447207);
assert.equal(triple.length,1);assert.equal(triple[0].final,450002);assert.equal(triple[0].fundingPayoutTarget,450000);assert.equal(triple[0].targets.length,3);
assert.ok(triple[0].final>=triple[0].fundingPayoutTarget+1);
assert.equal(r.viewContracts.filter(x=>x.kind==='new').length,37);assert.equal(r.runway,53);assert.equal(r.interest,424961);
assert.ok(work.stages['Consolidating final contracts'].replays<=24);assert.equal(r.search.diagnostics.monthlyMergeRemaining.length,2);
assert.ok(r.monthly.slice(0,r.runway).every(x=>x.gap===0),'no previously funded month may become short');
console.log('ok final contract consolidation: exact reported triple, pooled +1 cent, 37 new contracts, 53 months, bounded final pass; two unsafe groups retained');


const weekly=JSON.parse(read('scripts/fixtures/fiforev-v35.2-inputs.json')).find(x=>x.id==='weekly-slots').input;
weekly.banks[1].cap=7000;const uncapped=F.plan(weekly);weekly.banks[0].cap=1000;const overflow=F.plan(weekly);
assert.deepEqual(overflow.actions,uncapped.actions);assert.equal(overflow.runway,uncapped.runway);assert.equal(overflow.interest,uncapped.interest);assert.ok(overflow.capFlags.some(x=>x.id==='bank0'&&x.first>weekly.planningStartDate));assert.ok(!overflow.capFlags.some(x=>x.id==='bank1'));assert.equal(overflow.reconciliation,0);
console.log('ok future maturity overflow is reported without rejecting earlier profitable placements');
