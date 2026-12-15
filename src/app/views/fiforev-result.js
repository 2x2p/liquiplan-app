/* Presentation adapter: verified weekly actions and ledger -> existing LiquiPlan view schema.
   Never re-simulate FIFORev placements in the monthly optimizer. Currency in the view is euros. */
(function(root){
 'use strict';
 const LP=root.LP,C=LP.core,SIM=LP.sim;
 const eur=n=>n/100, conv={AT_END:'simple',ANNUAL:'annual',COMPOUND:'compound',COMPOUND_QUARTERLY:'quarterly'};
 // Output-only instruction projection. Native reporting folds funding into placements;
 // the to-do list must retain each distinct physical departure, not just the contract.
 function projectActions(state,raw){
   const r=raw.result, bankNames=new Map(raw.report.bankMap.map(b=>[b.nativeId,state.banks.find(x=>x.id===b.sourceId)?.name||b.nativeId]));
   const savings=new Map(r.savingsAccounts.map(x=>[x.id,x]));
   const label=id=>{const sv=savings.get(id);if(sv)return sv.bank+' — '+sv.name;const bank=id?.replace(/-cash$/,'');return bankNames.get(bank)||bankNames.get(id)||id||null;};
   const direct=new Map(),legs=new Map();
   for(const a of r.actions){if(a.kind==='chain')for(const l of a.legs)legs.set(l.id,l);else direct.set(a.id,a);}
   const native=r.plannedActions, rows=[], funding=new Map();
   for(const e of r.ledger)if(e.type==='transfer departure'&&e.fundingPlacementId)funding.set(e.fundingPlacementId,e);
   const opens=r.ledger.filter(e=>e.type==='placements'||e.type==='reinvest').sort((a,b)=>(a.placementDate||a.date).localeCompare(b.placementDate||b.date));
   const maturities=r.ledger.filter(e=>e.type==='local maturity available');
   let oi=0,mi=0;
   for(const row of native){
     if(row[1]==='placement'){const e=opens[oi++];if(!e||row[0]!== (e.placementDate||e.date)||Math.round(row[4]*100)!==e.amount)throw Error('FIFORev placement instruction mismatch');const f=funding.get(e.id),out=[...row],meta={instructionDate:row[0],openingDate:e.date,placementId:e.id,role:'placement'};if(f){meta.originalFundingSource=row[2];meta.fundingFromId=f.from;meta.fundingToId=f.to;meta.fundingSettlementDate=f.arrival;out[2]=label(f.to);}rows.push([...out,meta]);}
     else if(row[1]==='maturity'){const e=maturities[mi++];if(!e||row[0]!==e.date||Math.round(row[4]*100)!==e.amount)throw Error('FIFORev maturity instruction mismatch');rows.push([...row,{settlementDate:e.arrival||e.date,role:'automatic-maturity'}]);}
     else if(row[1]==='remains'||(row[1]==='closure'&&row[4]===0))rows.push([...row,{role:row[1]}]);
   }
   if(oi!==opens.length||mi!==maturities.length)throw Error('FIFORev incomplete contract instructions');
   // A maturity payout already has an automatic maturity row. Do not duplicate it.
   // A transfer funding a NEW contract is a separate instruction, even on the same day.
   const groups=new Map();
   for(const e of r.ledger){
     if(e.type!=='transfer departure'||(e.maturityPayout&&!e.fundingPlacementId))continue;
     const a=direct.get(e.directActionId),l=legs.get(e.fundingPlacementId);
     const instruction=l?.date||a?.date||e.date,arrival=e.arrival||e.date;
     const kind=a?.accountClosure?'closure':savings.has(e.to)?'top up funds':'transfer';
     const role=l?'placement-funding':a?'cash-movement':'automatic-interest';
     const via=(e.via||[]).map(label),to=label(e.to)+(via.length?' (via '+via.join(' → ')+')':'');
     const key=JSON.stringify([instruction,e.date,arrival,e.from,e.to,via,kind,role]);
     let g=groups.get(key);
     if(!g){g={row:[instruction,kind,label(e.from),to,0,null,eur(e.lockedTotal),{instructionDate:instruction,debitDate:e.date,settlementDate:arrival,role,fromId:e.from,toId:e.to,via,placementIds:[],directActionIds:[]}],cents:0};groups.set(key,g);rows.push(g.row);}
     g.cents+=e.amount;g.row[4]=eur(g.cents);g.row[6]=eur(e.lockedTotal);
     if(e.fundingPlacementId)g.row[7].placementIds.push(e.fundingPlacementId);
     if(e.directActionId)g.row[7].directActionIds.push(e.directActionId);
   }
   // A withdrawal is a paid external obligation, not a movement inside the portfolio.
   // Keep the actual amount debited, not the requested amount of an unfunded obligation.
   for(const e of r.ledger){
     if(!['withdrawal','mandatory payment'].includes(e.type)||e.from!=='bank0-cash'||e.to||e.amount<=0)continue;
     rows.push([e.date,'withdrawal',label(e.from),null,eur(e.amount),null,eur(e.lockedTotal),{instructionDate:e.date,debitDate:e.date,role:'external-payment',external:true,paymentName:e.name,requiredAmount:eur(e.required??e.amount),uncoveredAmount:eur(e.uncovered??0)}]);
   }
   const order={maturity:0,withdrawal:1,transfer:1,'top up funds':1,closure:1,placement:2,remains:3};
   return rows.sort((a,b)=>a[0].localeCompare(b[0])||(order[a[1]]??2)-(order[b[1]]??2));
 }
 function project(state,scenario,raw,ms){
   const r=raw.result,P=C.prepare(state,{rateScenario:scenario}),H=P.H;
   if(r.errors.length||r.reconciliation!==0)throw Error('FIFORev result failed native ledger verification');
   if(!r.viewContracts||r.monthly.length!==H)throw Error('FIFORev result lacks complete projection metadata');
   const first=P.months[0].key, index=d=>{const x=C.parseISO(d);return C.ymIdx(x.y,x.m)-P.idx0;}, frac=d=>{const x=C.parseISO(d);return index(d)+(x.d-1)/C.daysInMonth(x.y,x.m);};
   const banks=new Map(raw.report.bankMap.map(b=>[b.nativeId,state.banks.find(x=>x.id===b.sourceId)?.name||b.nativeId]));
   banks.set('bank0',banks.get('bank0')||'Home Bank');
   const initialLocked=r.viewContracts.filter(x=>x.kind==='existing').reduce((n,x)=>n+x.principal,0);
   const base={tg:SIM.allTagesgeld(P),naive:SIM.naive(P)}; // Original monthly comparison strategies, explicitly labelled in UI.
   const s0=r.opening-initialLocked;
   P.s0=eur(s0);P.giro0=eur(r.openingBank0Cash);P.tg0=eur(s0-r.openingBank0Cash);
   const sim={fifo:true,initialLocked:eur(initialLocked),ok:[],tranches:[],lockedByK:P.products.map(()=>Array(H).fill(0)),Tstar:r.runway-1,firstShort:r.runway<H?r.runway:-1,shortfall:eur(r.firstGap?.gap||0)};
   const keys=['s','giro','tg','locked','lockedExisting','place','matPay','intTG','intFG','realizedInterest','tax','avail','trCash','transit','paidNeed','paidOut','actualIn','transitChange','unpaid','uncredited'];
   for(const k of keys)sim[k]=Array(H).fill(0);
   for(const x of r.viewContracts){
     const k=x.kind==='existing'?-1:P.products.findIndex(p=>'lp-product:'+p.id===x.productId);
     if(x.kind==='new'&&k<0)throw Error('Unknown FIFORev result product '+x.productId);
     const tr={id:x.kind==='existing'?x.id.replace(/^lp-holding:/,''):x.id,kind:x.kind,bank:banks.get(x.bank)||x.bank,label:x.name,k,amount:eur(x.principal),rate:x.rate/100,conv:conv[x.payout]||'simple',start:x.kind==='existing'?0:Math.max(0,frac(x.opening)),due:Math.max(0,frac(x.release)),term:x.term||Math.max(1,index(x.maturity)-index(x.opening)),final:eur(x.final),interim:x.annual.map(f=>({date:f.date,amount:eur(f.amount)})),exactDates:{order:x.order,value:x.opening,due:x.maturity,release:x.release,arrival:x.arrival}};
     // Legacy unknown opening date is not a contractual date.
     if(x.kind==='existing'&&!state.existing.find(h=>'lp-holding:'+h.id===x.id)?.startDate)tr.exactDates.value=null;
     sim.tranches.push(tr);
     for(let i=0;i<H;i++)if(index(x.opening)<=i&&index(x.release)>i){if(k<0)sim.lockedExisting[i]+=tr.amount;else sim.lockedByK[k][i]+=tr.amount;}
   }
   for(const e of r.ledger){const i=Math.max(0,index(e.date));if(i>=H)continue;const a=eur(e.amount);
     if(e.type==='placements'||e.type==='reinvest')sim.place[i]+=a;
     if(e.type==='local maturity available')sim.matPay[i]+=a;
     if(e.type==='withdrawal'||(e.type==='mandatory payment'&&e.name==='Additional monthly need'))sim.paidNeed[i]+=a;
     else if(e.type==='mandatory payment')sim.paidOut[i]+=a;
   }
   let prevCash=P.s0,prevLocked=eur(initialLocked),prevTransit=0,prevInterest=0,prevCredit=0,prevExternal=0,prevSpent=0;
   const audit=SIM.monthlyAudit(P,'fifo',r);
   for(let i=0;i<H;i++){
     const m=r.monthly[i],e=m.end;if(!e||m.date.slice(0,7)!==P.months[i].key)throw Error('FIFORev monthly calendar mismatch');
     sim.s[i]=eur(e.allCash);sim.giro[i]=eur(e.allCash-e.overnight);sim.tg[i]=eur(e.overnight);sim.avail[i]=sim.s[i];sim.locked[i]=eur(e.locked);sim.transit[i]=eur(e.transit+e.pending);sim.uncredited[i]=eur(e.accrued);
     // Native ledger locks principal, not forecast maturity value. Check the chart components against it.
     const lockedParts=sim.lockedExisting[i]+sim.lockedByK.reduce((n,a)=>n+a[i],0);
     if(Math.abs(lockedParts-sim.locked[i])>0.005)throw Error('FIFORev chart principal mismatch '+m.date);
     sim.actualIn[i]=eur(e.external)-prevExternal;prevExternal=eur(e.external);
     sim.intTG[i]=eur(e.credited)-prevCredit;prevCredit=eur(e.credited);
     sim.realizedInterest[i]=eur(e.realizedInterest);sim.intFG[i]=sim.realizedInterest[i]-prevInterest-sim.intTG[i];prevInterest=sim.realizedInterest[i];
     // All contract releases and interim payouts, including amounts still in transit.
     sim.trCash[i]=prevLocked+sim.place[i]-sim.locked[i]+sim.intFG[i];prevLocked=sim.locked[i];
     sim.transitChange[i]=prevTransit-sim.transit[i];prevTransit=sim.transit[i];
     const paid=eur(e.spent)-prevSpent;prevSpent=eur(e.spent);
     if(Math.abs(paid-sim.paidNeed[i]-sim.paidOut[i])>0.005)throw Error('FIFORev payment chart mismatch '+m.date);
     const expect=prevCash+sim.actualIn[i]+sim.intTG[i]+sim.trCash[i]-paid-sim.place[i]+sim.transitChange[i];
     if(Math.abs(expect-sim.s[i])>0.005)throw Error('FIFORev waterfall reconciliation failed '+m.date);
     prevCash=sim.s[i];sim.unpaid[i]=audit.rows[i].mandatoryGap;sim.ok[i]=m.gap===0&&sim.unpaid[i]===0;
   }
   const sum=(a,t)=>a.slice(0,t+1).reduce((n,x)=>n+x,0),T=sim.Tstar;
   sim.interestToT=T>=0?sim.realizedInterest[T]:0;sim.interestDepToT=sum(sim.intFG,T);sim.taxToT=0;
   const shares=sim.locked.slice(0,T+1).map((v,i)=>{const a=v+sim.s[i]+sim.transit[i];return a>0?v/a:0;});sim.lockShareAvg=shares.length?shares.reduce((a,b)=>a+b,0)/shares.length:0;sim.lockSharePeak=Math.max(0,...shares);
   const res={T,placements:sim.tranches.filter(x=>x.kind==='new').map(x=>({t:Math.floor(x.start),k:x.k,amount:x.amount})),notes:[],solver:'FIFORev v35.3',stages:{}};
   const scen={};scen[scenario]={T,Ttg:base.tg.Tstar,Tnv:base.naive.Tstar,interest:sim.interestToT,H};
   return {engine:'fifo',P,res,sim,base,scen,ms,audit,plannedActions:projectActions(state,raw),compatibility:raw.report,diagnostics:{fundingCheckpointSummary:r.fundingCheckpointSummary,reserveDaysOutsideTolerance:r.reserveDaysOutsideTolerance,capFlags:r.capFlags,capRelief:r.capRelief,searchStatus:r.search.status,searchLimited:r.search.limited,computation:r.search.diagnostics.computation}};
 }
 // Shared output boundary for either internal engine result. No DOM access.
 function prepare(kind,state,scenario,raw,ms){
   if(kind==='fifo')return project(state,scenario,raw,ms);
   if(kind!=='milp'||!raw.ver?.ok)throw Error('MILP verification failed: '+(raw.ver?.errors||[]).map(x=>x.code).join(', '));
   const {P,res,sim,base}=raw,scen={};scen[scenario]={T:sim.Tstar,Ttg:base.tg.Tstar,Tnv:base.naive.Tstar,interest:sim.interestToT,H:P.H};
   return {engine:'milp',P,res,sim,base,scen,ms,audit:SIM.monthlyAudit(P,'milp',sim)};
 }
 LP.fifoRevResult={project,projectActions}; LP.resultModel={prepare};
})(typeof self!=='undefined'?self:globalThis);
