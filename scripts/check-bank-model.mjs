#!/usr/bin/env node
// Pure Node regression checks for the bank input model. No browser or network required.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const load = dir => {
  const ctx = vm.createContext({});
  for (const f of ['src/core/core.js','src/core/presets.js','src/solver/model.js','src/app/sim.js']) vm.runInContext(readFileSync(resolve(dir,f),'utf8'),ctx,{filename:f});
  return ctx.LP;
};
const LP = load(root), C = LP.core, M = LP.model, S = LP.sim;
const plain = x => JSON.parse(JSON.stringify(x));
const copy = plain;
// Additional output metadata from FRE is allowed, but every legacy field must still match.
const legacyView=(value,old)=>old!==null&&typeof old==='object'?(Array.isArray(old)?value.map((x,i)=>legacyView(x,old[i])):Object.fromEntries(Object.keys(old).map(k=>[k,legacyView(value[k],old[k])]))):value;
// Legacy calculations can differ in floating-point operation order after the shared payout refactor.
// Compare every numeric coefficient and value to an absolute tolerance of 1e-7 (far below one cent).
function assertNear(a,b,label){
  if(typeof a==='number'&&typeof b==='number'){assert.ok(Math.abs(a-b)<=1e-7,label+': '+a+' != '+b);return;}
  if(a&&b&&typeof a==='object'&&typeof b==='object'){assert.deepEqual(Object.keys(a),Object.keys(b),label+' keys');for(const k of Object.keys(a))assertNear(a[k],b[k],label+'.'+k);return;}
  assert.deepEqual(a,b,label);
}
function assertLegacySim(old,next,label){const a=plain(old),b=plain(next);assertNear(a,legacyView(b,a),label);}
let n = 0;
function test(name, fn) { fn(); n++; console.log('ok  ' + name); }
const state = () => ({startDate:'2027-01-01', horizon:12, giro:200000, tg:0, tgRate:0, need:0, needIdx:0, lead:0, denom:100, buffer:0,
  bankCap:{on:true,cap:10000}, products:[{id:'p1',bank:'A',term:6,rate:3,min:100},{id:'p2',bank:'A',term:12,rate:3,min:100},{id:'p3',bank:'B',term:6,rate:3,min:100}],
  existing:[{id:'e1',bank:'A',amount:2000,rate:1,maturity:'2027-07-01'}], pins:[]});
test('legacy names become unique banks, retaining product order and holding terms', () => {
  const s = state(), before = copy(s); C.syncBanks(s);
  assert.equal(s.banks.length,2); assert.equal(s.products[0].bankId,s.products[1].bankId); assert.equal(s.existing[0].bankId,s.products[0].bankId);
  assert.equal(s.existing[0].rate,before.existing[0].rate); assert.deepEqual(s.products.map(p=>p.id),before.products.map(p=>p.id));
  const snapshot = copy(s); C.syncBanks(s); assert.deepEqual(copy(s),snapshot);
});
test('stable IDs survive renaming, reordering and JSON roundtrip', () => {
  const s=state(); C.syncBanks(s); const id=s.products[0].bankId; s.banks.find(b=>b.id===id).name='A renamed'; s.banks.reverse(); C.syncBanks(s);
  const r=copy(s); C.syncBanks(r); assert.equal(r.products[0].bankId,id); assert.equal(r.products[0].bank,'A renamed'); assert.equal(r.existing[0].bank,'A renamed');
});
test('holdings retain their contractual rate after a product rate change',()=>{
  const s=state(); C.syncBanks(s); s.products[0].rate=9; C.syncBanks(s); assert.equal(s.existing[0].rate,1);
});
test('individual caps override both lower and higher global caps',()=>{
  const s=state(); C.syncBanks(s); s.banks[0].cap=15000; s.banks[1].cap=5000;
  const p=C.prepare(s); assert.equal(C.bankLimit(p,'A'),15000); assert.equal(C.bankLimit(p,'B'),5000);
});
test('undefined / null cap falls back; disabled or undefined global cap means uncapped',()=>{
  const s=state(); C.syncBanks(s); s.banks[0].cap=null;
  assert.equal(C.bankLimit(C.prepare(s),'A'),10000); s.bankCap.on=false;
  assert.equal(C.bankLimit(C.prepare(s),'A'),null); s.bankCap={on:true}; assert.equal(C.bankLimit(C.prepare(s),'A'),null);
  assert.equal(C.hasBankCaps(C.prepare(s)),false);
});
test('explicit zero cap is real, including with global cap disabled',()=>{
  const s=state(); C.syncBanks(s); s.bankCap.on=false; s.banks[0].cap=0;
  const p=C.prepare(s); assert.equal(C.bankLimit(p,'A'),0); assert.equal(C.bankLimit(p,'B'),null); assert.equal(C.hasBankCaps(p),true);
});
test('invalid cap, duplicate name, dangling bank ID fail migration',()=>{
  let s=state(); C.syncBanks(s); s.banks[0].cap=-1; assert.throws(()=>C.syncBanks(s),/Invalid bank cap/);
  s=state(); C.syncBanks(s); s.banks[1].name='A'; assert.throws(()=>C.syncBanks(s),/Duplicate/);
  s=state(); C.syncBanks(s); s.products[0].bankId='missing'; assert.throws(()=>C.syncBanks(s),/Unknown bank ID/);
});
test('model and verifier aggregate same-bank products and existing holdings, with per-bank caps',()=>{
  const s=state(); C.syncBanks(s); s.banks[0].cap=15000; s.banks[1].cap=5000; const p=C.prepare(s);
  const model=M.buildModel(p,5,{obj:'none',integer:false,allowBeyond:true});
  const ci=model.meta.capInfo, a=ci.names.indexOf('A'), b=ci.names.indexOf('B');
  assert.equal(ci.caps[a],15000); assert.equal(ci.caps[b],5000);
  const rowA=model.rows.find(r=>r.name==='k'+a+'_0'), rowB=model.rows.find(r=>r.name==='k'+b+'_0');
  assert.equal(rowA.ub,130); assert.equal(rowA.idx.length,2); assert.equal(rowB.ub,50);
  const ok=[{t:0,k:p.products.find(q=>q.id==='p1').k,amount:9000},{t:0,k:p.products.find(q=>q.id==='p2').k,amount:4000},{t:0,k:p.products.find(q=>q.id==='p3').k,amount:5000}];
  assert.equal(S.verify(p,{T:5,placements:ok,integer:true}).ok,true);
  const bad=copy(ok); bad[1].amount+=100; bad[2].amount+=100;
  assert.deepEqual(plain(S.verify(p,{T:5,placements:bad,integer:true}).errors.filter(e=>e.code==='bankcap').map(e=>e.bank)).sort(),['A','B']);
  const x=new Float64Array(model.cols.length); bad.forEach(p=>{const c=model.meta.cands.find(c=>c.t===p.t&&c.k===p.k);x[c.col]=p.amount/100;});
  assert.deepEqual(plain(M.capViolations(model,x)).sort(),['A|0','B|0']);
});
test('unlimited bank gets no constraint rows, zero-cap bank gets zero headroom',()=>{
  const s=state(); C.syncBanks(s); s.bankCap.on=false; s.banks[0].cap=0; const p=C.prepare(s), model=M.buildModel(p,5,{obj:'none',integer:false,allowBeyond:true});
  const ci=model.meta.capInfo; assert.equal(ci.names.includes('B'),false); assert.equal(model.rows.find(r=>r.name==='k'+ci.names.indexOf('A')+'_0').ub,0);
  assert.equal(S.verify(p,{T:5,placements:[{t:0,k:p.products.find(q=>q.id==='p3').k,amount:100000}],integer:true}).ok,true);
  assert.equal(S.verify(p,{T:5,placements:[{t:0,k:p.products.find(q=>q.id==='p1').k,amount:100}],integer:true}).errors.some(e=>e.code==='bankcap'),true);
});
test('pinned and existing commitments retain legacy treatment',()=>{
  const s=state(); C.syncBanks(s); s.banks[0].cap=1000; s.pins=[{id:'pin',productId:'p1',month:'2027-01',amount:1000}]; const p=C.prepare(s);
  assert.equal(S.verify(p,{T:5,placements:[],integer:true}).ok,true);
  assert.equal(S.verify(p,{T:5,placements:[{t:0,k:p.products.find(q=>q.id==='p1').k,amount:100}],integer:true}).errors.some(e=>e.code==='bankcap'),true);
});
test('all built-in presets prepare and simulate identically before and after migration',()=>{
  for(const id of LP.presetIds){ const s=LP.presets[id](), p=C.prepare(s), v=plain(S.run(p,[])); C.syncBanks(s); assert.deepEqual(plain(C.prepare(s)),plain(p),id); assert.deepEqual(plain(S.run(C.prepare(s),[])),v,id); }
});
// Optional comparison against a checkout of the unmodified upstream project.
if(process.argv[2]) test('legacy presets: original and new model rows, columns and cash simulation identical',()=>{
  const old=load(process.argv[2]);
  for(const id of ['g','ruhestand','zinsfalle']) for(const on of [false,true]){
    const s=LP.presets[id](); s.bankCap={on,cap:100000}; const p0=old.core.prepare(copy(s)); C.syncBanks(s); const p1=C.prepare(s);
    const a=old.model.buildModel(p0,11,{obj:'wealth',integer:true,allowBeyond:true}), b=M.buildModel(p1,11,{obj:'wealth',integer:true,allowBeyond:true});
    assertNear(plain(a.rows),plain(b.rows),id+' rows '+on); assertNear(plain(a.cols),plain(b.cols),id+' cols '+on); assertLegacySim(old.sim.run(p0,[]),S.run(p1,[]),id+' cash '+on);
  }
});
if(process.argv[2]) test('legacy original inputs: model and both baseline simulators agree across scenarios, with and without global caps',()=>{
  const old=load(process.argv[2]);
  for(const id of ['g','ruhestand','zinsfalle']) for(const scenario of old.core.scenariosFor(old.presets[id]())) for(const on of [false,true]){
    const s=old.presets[id](); s.bankCap={on,cap:100000}; const legacy=copy(s); C.syncBanks(s);
    const p0=old.core.prepare(legacy,{rateScenario:scenario}), p1=C.prepare(s,{rateScenario:scenario});
    const T=Math.min(p0.H-1,36), opts={obj:'wealth',integer:true,allowBeyond:true};
    for(const nativeSemi of [false,true]){
      const a=old.model.buildModel(p0,T,{...opts,nativeSemi}),b=M.buildModel(p1,T,{...opts,nativeSemi});
      assertNear(plain(a.rows),plain(b.rows),id+' '+scenario+' rows '+on);
      assertNear(plain(a.cols),plain(b.cols),id+' '+scenario+' cols '+on);
    }
    for(const fn of ['allTagesgeld','naive']) assertLegacySim(old.sim[fn](p0),S[fn](p1),id+' '+scenario+' '+fn+' '+on);
  }
});
test('demo uses stable fictional banks, multiple products, and both cap paths',()=>{
  const s=LP.presets.demo(), p=C.prepare(s);
  assert.equal(s.banks.length,5); assert.equal(s.products.length,9); assert.equal(s.existing.length,3);
  assert.equal(C.bankLimit(p,'Bank A'),15000); assert.equal(C.bankLimit(p,'Bank B'),40000); assert.equal(C.bankLimit(p,'Bank C'),25000);
  assert.equal(s.products.filter(q=>q.bankId==='demo-b').length,3);
});
test('catalogue export excludes holdings and single-bank export includes only its products',()=>{
  const s=LP.presets.demo(), all=C.bankCatalogue(s), one=C.bankCatalogue(s,'demo-b');
  assert.equal(all.banks.length,5); assert.equal(all.products.length,9);
  assert.equal(one.banks.length,1); assert.equal(one.products.length,3);
  for(const key of ['giro','tg','existing','need','bankCap']) assert.equal(key in all,false);
});
test('catalogue update preserves unrelated records, balances, contracts and global fallback',()=>{
  const s=LP.presets.demo(), one=C.bankCatalogue(s,'demo-b'); one.products[0].rate=6;
  const updated=C.importBankCatalogue(s,one,'merge');
  assert.equal(updated.products.length,9); assert.equal(updated.products.find(p=>p.id===one.products[0].id).rate,6);
  assert.deepEqual(plain(updated.existing),plain(s.existing)); assert.equal(updated.giro,s.giro); assert.deepEqual(plain(updated.bankCap),plain(s.bankCap));
  assert.notEqual(s.products.find(p=>p.id===one.products[0].id).rate,6);
});
test('replace rejects orphaned holdings and pinned placements without mutating state',()=>{
  const s=LP.presets.demo(), before=copy(s), one=C.bankCatalogue(s,'demo-b');
  assert.throws(()=>C.importBankCatalogue(s,one,'replace'),/orphan/); assert.deepEqual(plain(s),before);
  const all=C.bankCatalogue(s); s.pins=[{id:'pin',productId:all.products[0].id,month:'2027-01',amount:1000}]; all.products.shift();
  assert.throws(()=>C.importBankCatalogue(s,all,'replace'),/pinned/);
});
test('holdings export and restore preserves contracts, keeps catalogue and planning inputs',()=>{
  const s=LP.presets.demo(), h=C.holdingsJSON(s), other=copy(s); other.giro=1; other.need=900; other.products[0].rate=9;
  const restored=C.importHoldings(other,h); assert.equal(restored.giro,s.giro); assert.equal(restored.need,900); assert.equal(restored.products[0].rate,9); assert.deepEqual(plain(restored.existing),plain(s.existing));
  const bad=copy(h);bad.existing[0].maturity='2027-02-31';assert.throws(()=>C.importHoldings(other,bad),/Invalid/);
});
test('demo naive benchmark is not a cap-compliant strategy',()=>{
  const p=C.prepare(LP.presets.demo()), n=S.naive(p);
  const placements=n.tranches.filter(x=>x.kind==='new').map(x=>({t:x.start,k:x.k,amount:x.amount}));
  const errors=S.verify(p,{T:n.Tstar,integer:true,placements}).errors;
  assert.ok(errors.some(e=>e.code==='bankcap' && e.bank==='Bank B' && e.amount===41000));
});
test('export/import roundtrip preserves prepared model and both comparison baselines',()=>{
  const s=LP.presets.demo(), cat=C.bankCatalogue(s), h=C.holdingsJSON(s);
  const empty=copy(s); empty.banks=[];empty.products=[];empty.existing=[];empty.giro=0;empty.tg=0;delete empty.tgBankId;empty.tgBank='';empty.stash={};
  const restored=C.importHoldings(C.importBankCatalogue(empty,cat,'replace'),h);
  assert.deepEqual(plain(C.prepare(restored)),plain(C.prepare(s)));
  for(const fn of ['allTagesgeld','naive']) assert.deepEqual(plain(S[fn](C.prepare(restored))),plain(S[fn](C.prepare(s))));
});
console.log(n+' checks passed.');
