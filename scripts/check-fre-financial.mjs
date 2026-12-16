#!/usr/bin/env node
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'), ctx=vm.createContext({});
const html=readFileSync(resolve(root,'dist/index.html'),'utf8');for(const id of ['src-core','src-presets','src-solver','src-fiforev'])vm.runInContext(html.match(new RegExp('<script id="'+id+'">([\\s\\S]*?)</script>'))[1],ctx);
vm.runInContext(readFileSync(resolve(root,'src/app/sim.js'),'utf8'),ctx);
const {core:C,model:M,sim:S,fifoRevAdapter:A}=ctx.LP;
const clone=x=>JSON.parse(JSON.stringify(x));let count=0;
const close=(a,b,tol=.005)=>assert.ok(Math.abs(a-b)<=tol,`${a} differs from ${b}`);
async function test(name,f){await f();console.log('ok '+(++count)+' '+name);}
function state(){const s=clone(ctx.LP.presets.demo());Object.assign(s,{startDate:'2027-01-01',needStart:'2027-01-01',horizon:14,giro:50000,tg:0,tgRate:0,need:0,needIdx:0,buffer:0,lead:0,denom:100,weekly:{on:false,nextDate:''},bankCap:{on:false},rateScenario:'current',rateEvents:[],products:[],existing:[],streams:[],oneoffs:[],pins:[],overrides:{},tax:{on:false}});s.banks.forEach(b=>delete b.cap);return s;}
await test('quarterly maturity and partial-quarter growth',()=>{for(const L of [1,3,4,12,13,36]){const r=.04,q=Math.floor(L/3),expected=(1+r/4)**q*(1+r*(L%3)/12),events=M.unitFlows('quarterly',r,L);close(events.at(-1).cash,expected,1e-10);close(events.reduce((a,e)=>a+e.tax,0),expected-1,1e-10);close(M.unitAccrued('quarterly',r,L),expected,1e-10);}});
await test('quarterly payout in independent simulator and embedded optimisation coefficients',async()=>{let s=state();s.products=[{id:'p',bankId:'demo-a',term:12,rate:4,min:100,max:10000,conv:'quarterly'}];let P=C.prepare(s), v=S.run(P,[{t:0,k:0,amount:10000}]);close(v.matPay[12],10406.0401);close(v.realizedInterest[12],406.0401);let m=M.buildModel(P,13,{obj:'wealth',integer:false,allowBeyond:true,cand:{'0_0':1}}),c=m.meta.cands[0].col;m.cols[c].lb=m.cols[c].ub=100;let sol=await new ctx.LP.solve.EmbeddedBackend().lp(m);assert.equal(sol.status,'optimal');assert.equal(M.checkSolution(m,sol.x).ok,true);close(sol.x[m.meta.uCol[13]],v.s[13]);});
await test('exact maturity overrides rate in both engines, no opening date invented',()=>{let s=state();s.horizon=4;s.existing=[{id:'x',bankId:'demo-a',amount:10000,rate:4,maturity:'2027-02-15',maturityValue:11234.56,conv:'quarterly'}];let P=C.prepare(s), m=S.run(P,[]), a=A.planFromState(s,{searchBudget:0});close(m.matPay[1],11234.56);assert.equal(a.result.reconciliation,0);assert.equal(a.result.ledger.find(x=>x.type==='local maturity available').amount,1123456);assert.equal(a.result.interest,123456);assert.equal(A.adapt(s).input.deposits[0].startDate,'');});
await test('known opening annual payout and remaining contractual anniversaries',()=>{let s=state();s.horizon=18;s.existing=[{id:'x',bankId:'demo-a',amount:10000,rate:4,startDate:'2026-03-01',maturity:'2028-03-01',conv:'annual'}];let P=C.prepare(s), m=S.run(P,[]), a=A.planFromState(s,{searchBudget:0}).result;close(m.matPay[14],10400);close(m.intFG[2],400);close(m.realizedInterest[14],800);assert.equal(a.interest,80000);assert.equal(a.reconciliation,0);});
await test('multi-hop weekday settlement shifts monthly payout and does not change contractual amount',()=>{let s=state();s.horizon=4;let A1=s.banks.find(b=>b.id==='demo-a'),B=s.banks.find(b=>b.id==='demo-b'),D=s.banks.find(b=>b.id==='demo-d');Object.assign(A1,{referenceBankId:B.id,outgoingDays:1});Object.assign(B,{referenceBankId:D.id,outgoingDays:1});Object.assign(D,{referenceBankId:'demo-home',outgoingDays:1});s.existing=[{id:'x',bankId:'demo-a',amount:10000,rate:4,maturity:'2027-01-28',maturityValue:10123.45,procDays:1}];C.syncBanks(s);let P=C.prepare(s),m=S.run(P,[]),a=ctx.LP.fifoRevAdapter.planFromState(s,{searchBudget:0});assert.equal(P.existing[0].contractT,0);assert.equal(P.existing[0].t,1);assert.equal(C.iso(P.existing[0].releaseDate.y,P.existing[0].releaseDate.m,P.existing[0].releaseDate.d),'2027-02-03');close(m.matPay[0],0);close(m.matPay[1],10123.45);assert.equal(a.result.ledger.find(x=>x.type==='transfer settlement').date,'2027-02-03');assert.equal(a.result.reconciliation,0);});
await test('route cycles rejected, reference fields preserved in catalogue',()=>{let s=state(),a=s.banks[1],b=s.banks[2];a.referenceBankId=b.id;a.outgoingDays=1;let r=C.importBankCatalogue(s,C.bankCatalogue(s),'replace');assert.equal(r.banks.find(x=>x.id===a.id).referenceBankId,b.id);b.referenceBankId=a.id;assert.throws(()=>C.syncBanks(s),/Invalid reference bank route/);});
await test('explicit savings credit schedule defers cash and model agrees with simulator',async()=>{let s=state();Object.assign(s,{horizon:5,giro:0,tg:12000,tgRate:12,nextCreditDate:'2027-04-01',payoutFrequency:'QUARTERLY'});let P=C.prepare(s),v=S.run(P,[]);assert.deepEqual(clone(P.creditMonths),[false,false,false,true,false]);close(v.s[2],12000);close(v.s[3],12480);close(v.uncredited[2],360);let m=M.buildModel(P,4,{obj:'wealth',integer:false,allowBeyond:true}),sol=await new ctx.LP.solve.EmbeddedBackend().lp(m);assert.equal(sol.status,'optimal');for(let t=0;t<P.H;t++)close(sol.x[m.meta.uCol[t]],v.avail[t]);close(M.wealthOf(m,sol.x),v.s[4]+v.uncredited[4]);});
await test('credit model including lead-reserved payouts and tax matches independent simulator',async()=>{let s=state();Object.assign(s,{horizon:14,giro:0,tg:50000,tgRate:3,nextCreditDate:'2027-04-01',payoutFrequency:'QUARTERLY',lead:1,tax:{on:true,allowance:0,church:0}});s.products=[{id:'p',bankId:'demo-a',term:3,rate:4,min:100,max:10000,conv:'quarterly'}];let P=C.prepare(s),v=S.run(P,[{t:0,k:0,amount:10000}]),m=M.buildModel(P,13,{obj:'wealth',integer:false,allowBeyond:true,cand:{'0_0':1}}),c=m.meta.cands[0].col;m.cols[c].lb=m.cols[c].ub=100;let sol=await new ctx.LP.solve.EmbeddedBackend().lp(m);assert.equal(sol.status,'optimal');for(let t=0;t<P.H;t++)close(sol.x[m.meta.uCol[t]],v.avail[t],.01);close(M.wealthOf(m,sol.x),v.s[13]+v.uncredited[13],.01);});
await test('group limit is an aggregate constraint in MILP model and verifier',()=>{let s=state();s.banks[1].groupId=s.banks[2].groupId='test';s.banks[1].groupCap=10000;s.products=[{id:'a',bankId:s.banks[1].id,term:6,rate:3,min:100,max:10000},{id:'b',bankId:s.banks[2].id,term:6,rate:3,min:100,max:10000}];let P=C.prepare(s),M1=M.buildModel(P,5,{obj:'none',integer:false,allowBeyond:true}),g=M1.meta.capInfo.names.findIndex(n=>n.includes('Protection group'));assert.ok(g>=0);assert.equal(M1.rows.find(r=>r.name==='k'+g+'_0').ub,100);let ver=S.verify(P,{T:5,integer:true,placements:[{t:0,k:0,amount:6000},{t:0,k:1,amount:6000}]});assert.equal(ver.ok,false);assert.ok(ver.errors.some(e=>e.bank?.includes('Protection group')));});
await test('new contract and savings fields survive holdings round trip',()=>{let s=state();Object.assign(s,{nextCreditDate:'2027-04-01',payoutFrequency:'QUARTERLY',withdrawalDays:2});s.existing=[{id:'x',bankId:'demo-a',amount:10000,rate:4,startDate:'2026-01-01',maturity:'2027-07-01',maturityValue:10600,conv:'quarterly'}];let r=C.importHoldings(s,C.holdingsJSON(s));assert.equal(r.existing[0].maturityValue,10600);assert.equal(r.existing[0].conv,'quarterly');assert.equal(r.nextCreditDate,s.nextCreditDate);assert.equal(r.withdrawalDays,2);});
await test('common monthly audit compares matching months and realized cash interest, denomination remains MILP only',()=>{let s=state();Object.assign(s,{horizon:4,need:1000,buffer:100,denom:1000});let P=C.prepare(s),m=S.run(P,[]),f=A.planFromState(s,{searchBudget:0}).result;let ma=S.monthlyAudit(P,'milp',m),fa=S.monthlyAudit(P,'fifo',f);assert.equal(ma.months,4);assert.equal(fa.months,4);assert.equal(fa.rows[3].realizedInterest,0);assert.equal(fa.rows[3].settledCash,ma.rows[3].settledCash);});
// ---------- when the money of a maturity arrives: processing days, day counting, routes (core.settlementDate) ----------
const LPSolver=ctx.LP.solve.EmbeddedBackend, D=(y,m,d)=>({y,m,d}), isoOf=x=>C.iso(x.y,x.m,x.d);
const bank=(s,id)=>s.banks.find(b=>b.id===id), kOf=(P,id)=>P.products.find(p=>p.id===id).k;
// The model (as an LP with the given placements fixed), the simulator and the verifier must tell the same story:
// liquidity u[t] equals the simulator's available money in every month up to T, and the verifier finds no error.
async function agree(P,placements,T,label){
  const sim=S.run(P,S.withPins(P,placements)), amount={};
  for(const p of placements) amount[p.t+'_'+p.k]=(amount[p.t+'_'+p.k]||0)+p.amount;
  const m=M.buildModel(P,T,{obj:'wealth',integer:false,allowBeyond:true,cand:Object.fromEntries(Object.keys(amount).map(k=>[k,1]))});
  assert.equal(m.meta.cands.length,Object.keys(amount).length,label+': every placement is a candidate');
  for(const c of m.meta.cands){m.cols[c.col].lb=m.cols[c.col].ub=amount[c.t+'_'+c.k]/P.denom;}
  const sol=await new LPSolver().lp(m);
  assert.equal(sol.status,'optimal',label+': the model accepts the plan');
  for(let t=0;t<=T;t++) assert.ok(Math.abs(sol.x[m.meta.uCol[t]]-sim.avail[t])<=0.01,label+': month '+t+' model '+sol.x[m.meta.uCol[t]]+' simulator '+sim.avail[t]);
  const ver=S.verify(P,{T,integer:true,placements});
  assert.equal(ver.errors.length,0,label+': verifier '+JSON.stringify(ver.errors));
  return {sim,m,sol,wealth:M.wealthOf(m,sol.x)};
}
await test('demo: a holding maturing on 29 April 2027 with 3 processing days pays out in May, with 0 days in April; model, simulator and verifier agree',async()=>{
  for(const [days,release,month] of [[3,'2027-05-04',4],[0,'2027-04-29',3]]){
    const s=clone(ctx.LP.presets.demo()); s.existing[0].maturity='2027-04-29'; s.existing[0].procDays=days; s.buffer=0;
    const P=C.prepare(s), x=P.existing[0], v=S.run(P,[]);
    assert.equal(x.contractT,3); assert.equal(x.t,month); assert.equal(isoOf(x.releaseDate),release);
    assert.equal(v.matPay[month],x.final); assert.equal(v.matPay[month===4?3:4],0);
    assert.equal(x.final,12000+12000*0.022*3/12,'interest for the contract months only, as in 1.6');
    await agree(P,[],8,days+' days');
  }
});
await test('processing days: Monday to Friday by default and for WEEKDAY, every day for CALENDAR',()=>{
  for(const [conv,release,t] of [[undefined,'2027-03-02',2],['WEEKDAY','2027-03-02',2],['CALENDAR','2027-02-28',1]]){
    const s=state(); if(conv) bank(s,'demo-a').dayConvention=conv;
    s.existing=[{id:'x',bankId:'demo-a',amount:10000,rate:3,maturity:'2027-02-25',procDays:3}];
    const P=C.prepare(s), x=P.existing[0];
    assert.equal(isoOf(x.releaseDate),release,String(conv)); assert.equal(x.contractT,1); assert.equal(x.t,t,String(conv));
    const v=S.run(P,[]); assert.equal(v.matPay[t],x.final); assert.equal(v.tranches[0].due,t);
  }
  const byId={a:{id:'a',dayConvention:'CALENDAR'},w:{id:'w'}};
  assert.equal(isoOf(C.settlementDate(D(2027,2,26),'w',1,byId,null)),'2027-03-01','Friday + 1 working day = Monday');
  assert.equal(isoOf(C.settlementDate(D(2027,2,26),'a',1,byId,null)),'2027-02-27','Friday + 1 calendar day = Saturday');
  assert.throws(()=>C.settlementDate(D(2027,2,26),'w',1.5,byId,null),/Invalid processing days/);
  assert.throws(()=>C.settlementDate(D(2027,2,26),'w',366,byId,null),/Invalid processing days/);
});
await test('payout routes: outgoing days of each bank, incoming days of the next, through a reference bank to the current account',async()=>{
  const route=(edit,holdingBank='demo-a')=>{
    const s=state(); Object.assign(bank(s,'demo-a'),{referenceBankId:'demo-b',outgoingDays:1}); Object.assign(bank(s,'demo-b'),{incomingDays:2}); Object.assign(bank(s,'demo-home'),{incomingDays:1});
    if(edit) edit(s);
    s.existing=[{id:'x',bankId:holdingBank,amount:10000,rate:3,maturity:'2027-02-25'}]; C.syncBanks(s);
    const P=C.prepare(s); return {P,x:P.existing[0],when:isoOf(P.existing[0].releaseDate)};
  };
  // A out 1 (Fri 26), B in 2 working days (Mon 1, Tue 2 March), B to the Hausbank: in 1 (Wed 3)
  let r=route(); assert.equal(r.when,'2027-03-03'); assert.equal(r.x.t,2); assert.equal(r.x.contractT,1);
  await agree(r.P,[],3,'route via B');
  // B counts calendar days and the Hausbank books on the day: Sat 27, Sun 28 February: the payout stays in February
  r=route(s=>{bank(s,'demo-b').dayConvention='CALENDAR';bank(s,'demo-home').incomingDays=0;}); assert.equal(r.when,'2027-02-28'); assert.equal(r.x.t,1);
  // a holding at the current account's bank takes no route
  r=route(null,'demo-home'); assert.equal(r.when,'2027-02-25');
  // no current account bank (none chosen, none named like one): the route ends after the last bank's outgoing days
  r=route(s=>{bank(s,'demo-home').name='Konto';}); assert.equal(r.when,'2027-03-02');
  // the chosen current account bank wins over the name: from the Hausbank (out 2) to Bank C (in 1)
  r=route(s=>{s.giroBankId='demo-c';Object.assign(bank(s,'demo-home'),{outgoingDays:2});bank(s,'demo-c').incomingDays=1;},'demo-home'); assert.equal(r.when,'2027-03-02');
  r=route(s=>{s.giroBankId='demo-c';},'demo-c'); assert.equal(r.when,'2027-02-25');
});
await test('product releaseOffsets: month by month, used alike by model, simulator and verifier',async()=>{
  const s=state(); s.horizon=6; bank(s,'demo-c').dayConvention='CALENDAR';
  s.products=[{id:'p',bankId:'demo-c',term:1,rate:4,min:100,max:20000,procDays:28}];
  const P=C.prepare(s), pr=P.products[0];
  // placed on 4 January (1 January is a holiday): matures 4 February, + 28 days = 4 March; placed 1 February: 1 + 28 March
  assert.deepEqual(clone(pr.releaseOffsets).slice(0,2),[1,0]);
  const placements=[{t:0,k:0,amount:10000},{t:1,k:0,amount:5000}], {sim}=await agree(P,placements,4,'offsets');
  assert.deepEqual(clone(sim.tranches.map(x=>x.due)),[2,2]); close(sim.matPay[2],10000*(1+0.04/12)+5000*(1+0.04/12),1e-9); assert.equal(sim.matPay[1],0);
  // without allowBeyond a placement must be back by T: month 0 needs T >= 2 now, month 1 still T >= 2
  const keys=T=>M.buildModel(P,T,{obj:'none',integer:false,allowBeyond:false}).meta.cands.map(c=>c.t);
  assert.deepEqual(clone(keys(1)),[]); assert.deepEqual(clone(keys(2)),[0,1]);
});
await test('a release after T: the wealth counts the payout that will arrive, bank limits count the deposit until it leaves',async()=>{
  const s=state(); s.horizon=6; bank(s,'demo-c').dayConvention='CALENDAR'; bank(s,'demo-c').cap=10000;
  s.products=[{id:'p',bankId:'demo-c',term:1,rate:4,min:100,max:20000,procDays:28}];
  s.existing=[{id:'x',bankId:'demo-a',amount:10000,rate:3,maturity:'2027-02-25',procDays:3}];
  let P=C.prepare(s); const x=P.existing[0]; assert.equal(x.contractT,1); assert.equal(x.t,2);
  // existing holding: matured in month 1, arrives in month 2; at T = 1 its payout is open wealth
  const m1=M.buildModel(P,1,{obj:'wealth',integer:false,allowBeyond:true});
  assert.equal(m1.meta.wConst,x.final);
  const cand=m1.meta.cands.find(c=>c.t===0), unit=M.unitFlows('simple',P.products[0].rate[0],1).at(-1).cash;
  assert.equal(m1.meta.wealthVal[m1.meta.wealthIdx.indexOf(cand.col)],100*unit,'a placement of month 0, back in month 2: its payout');
  assert.equal(m1.meta.capInfo.terms[m1.meta.capInfo.names.indexOf('Bank C')].find(e=>e.c===cand.col).to,1);
  const w=await agree(P,[{t:0,k:0,amount:10000}],1,'release after T');
  close(w.wealth,w.sim.s[1]+x.final+10000*unit,1e-6);
  // the limit of Bank C: the first deposit is still there in month 1, so 100 more in month 1 are too much
  const bad=[{t:0,k:0,amount:10000},{t:1,k:0,amount:100}], ver=S.verify(P,{T:3,integer:true,placements:bad});
  assert.deepEqual(clone(ver.errors.map(e=>[e.code,e.bank,e.t])),[['bankcap','Bank C',1]]);
  const m3=M.buildModel(P,3,{obj:'none',integer:false,allowBeyond:true}), xs=new Float64Array(m3.cols.length);
  for(const p of bad) xs[m3.meta.cands.find(c=>c.t===p.t&&c.k===p.k).col]=p.amount/100;
  assert.deepEqual(clone(M.capViolations(m3,xs)),['Bank C|1']);
  // with the money back in its maturity month the same plan keeps the limit
  s.products[0].procDays=0; P=C.prepare(s);
  assert.equal(S.verify(P,{T:3,integer:true,placements:bad}).errors.length,0);
  // a pinned placement whose release is after T: its payout is open wealth, its exposure counts until it leaves
  s.products[0].procDays=28; s.pins=[{id:'pin',productId:'p',month:'2027-01',amount:5000}]; P=C.prepare(s);
  const m4=M.buildModel(P,1,{obj:'wealth',integer:false,allowBeyond:true});
  assert.equal(m4.meta.wConst,P.existing[0].final+5000*unit);
  assert.equal(m4.meta.capInfo.fixed[m4.meta.capInfo.names.indexOf('Bank C')][1],5000);
});
// ---------- review of the payout conventions, the credit schedule and group limits ----------
await test('unitAccrued at the full term is the payout at maturity, to the bit, for every convention',()=>{
  for(const conv of ['simple','annual','compound','quarterly']) for(const r of [0.0123,0.04,0.0377]) for(let L=1;L<=121;L++)
    assert.equal(M.unitAccrued(conv,r,L),M.unitFlows(conv,r,L).at(-1).cash,conv+' '+r+' '+L);
  // a quarterly deposit after e whole quarters is worth (1 + r/4)^(e/3): the capitalised principal of the simulator
  const r=0.04; for(const e of [3,6,9]) close(M.unitAccrued('quarterly',r,e),(1+r/4)**(e/3),1e-12);
});
await test('quarterly stubs: simulator and model agree for terms with 0, 1 and 2 months after the last whole quarter',async()=>{
  for(const L of [1,2,3,4,5,6,13,14]){
    const s=state(); s.horizon=L+2; s.products=[{id:'q',bankId:'demo-a',term:L,rate:4,min:100,max:20000,conv:'quarterly'}];
    const P=C.prepare(s), {sim}=await agree(P,[{t:0,k:0,amount:10000}],L+1,'quarterly '+L);
    close(sim.matPay[L],10000*M.unitFlows('quarterly',0.04,L).at(-1).cash,1e-6);
    close(sim.tranches[0].interest,10000*(M.unitFlows('quarterly',0.04,L).at(-1).cash-1),1e-6);
  }
});
await test('annual credits: interest of December is credited and taxed in January, in the model as in the simulator',async()=>{
  const s=state(); Object.assign(s,{horizon:27,giro:0,tg:50000,tgRate:3,nextCreditDate:'2028-01-01',payoutFrequency:'ANNUAL',lead:1,tax:{on:true,allowance:100,church:0}});
  s.products=[{id:'p',bankId:'demo-a',term:12,rate:4,min:100,max:20000}];
  const P=C.prepare(s); assert.deepEqual(clone(P.creditMonths.map((c,i)=>c?i:-1).filter(i=>i>=0)),[12,24]);
  const {sim,m,sol,wealth}=await agree(P,[{t:0,k:0,amount:10000},{t:13,k:0,amount:10000}],25,'annual credits');
  assert.equal(sim.tax[11],0,'nothing credited in 2027'); assert.ok(sim.tax[23]>0);
  for(const [y,t] of [[2027,11],[2028,23]]) close(sol.x[m.byName['q'+y]]*P.tax.rate,sim.tax[t],0.01);
  close(wealth,sim.s[25]+sim.uncredited[25],0.01);
});
await test('protection groups: a limit of its own, apart from the bank limits and the global limit; model and verifier agree',()=>{
  const s=state(); s.giro=100000; s.bankCap={on:true,cap:100000}; Object.assign(bank(s,'demo-b'),{cap:40000,groupId:'g',groupCap:30000}); bank(s,'demo-c').groupId='g';
  s.products=[{id:'b',bankId:'demo-b',term:6,rate:3,min:100,max:40000},{id:'d',bankId:'demo-d',term:6,rate:3,min:100,max:40000}];
  s.existing=[{id:'x',bankId:'demo-c',amount:10000,rate:2,maturity:'2027-07-15'}]; C.syncBanks(s);
  const P=C.prepare(s), g=P.groupByBank['Bank B'];
  assert.equal(P.groupByBank['Bank C'],g); assert.equal(C.bankLimit(P,g),30000); assert.equal(C.bankLimit(P,'Bank C'),100000);
  assert.deepEqual(clone(C.capKeysFor(P,'Bank B')),['Bank B',g]); assert.deepEqual(clone(C.capKeysFor(P,'Bank D')),['Bank D']);
  const m=M.buildModel(P,5,{obj:'none',integer:false,allowBeyond:true}), gi=m.meta.capInfo.names.indexOf(g);
  assert.equal(m.meta.capInfo.fixed[gi][0],10000,'the holding at Bank C counts towards the group');
  assert.equal(m.rows.find(r=>r.name==='k'+gi+'_0').ub,200);
  const plan=a=>[{t:0,k:kOf(P,'b'),amount:a},{t:0,k:kOf(P,'d'),amount:35000}];
  {const e0=S.verify(P,{T:5,integer:true,placements:plan(20000)}).errors;assert.equal(e0.length,0,JSON.stringify(e0));}
  const ver=S.verify(P,{T:5,integer:true,placements:plan(25000)});
  assert.deepEqual(clone(ver.errors.map(e=>[e.code,e.bank,e.t,e.amount])),[['bankcap',g,0,35000]]);
  const xs=new Float64Array(m.cols.length); for(const p of plan(25000)) xs[m.meta.cands.find(c=>c.t===p.t&&c.k===p.k).col]=p.amount/100;
  assert.deepEqual(clone(M.capViolations(m,xs)),[g+'|0']);
  bank(s,'demo-c').groupCap=20000; assert.throws(()=>C.syncBanks(s),e=>e.code==='bankGroupConflict');
  delete bank(s,'demo-c').groupCap; delete bank(s,'demo-b').groupId; assert.throws(()=>C.syncBanks(s),e=>e.code==='bankGroupCap');
});
await test('an annual coupon after the start date but before the first whole month is booked in month 0',()=>{
  const s=state(); s.startDate='2027-01-15';
  s.existing=[{id:'x',bankId:'demo-a',amount:10000,rate:4,startDate:'2026-01-20',maturity:'2028-01-20',conv:'annual'}];
  const P=C.prepare(s); assert.deepEqual(clone(P.existing[0].interim),[{t:0,amount:400}]);
  const v=S.run(P,[]); close(v.intFG[0],400,1e-9); close(v.realizedInterest[11],800,1e-9);
  s.startDate='2027-01-21'; assert.deepEqual(clone(C.prepare(s).existing[0].interim),[],'a coupon before the start date is already in the balance');
});
console.log(count+' extended financial checks passed.');
