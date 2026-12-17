/* Presentation adapter: verified weekly actions and ledger -> existing Liquiplan view schema.
   Never re-simulate FIFORev placements in the monthly optimizer. Currency in the view is euros.
   No DOM access and no text in a language: names the page shows are references ({bank, savings, product}) that the
   views turn into words (V.freAccount in actions.js), so a change of language needs no new calculation. */
(function(root){
 'use strict';
 const LP=root.LP,C=LP.core,SIM=LP.sim;
 const eur=n=>n/100, conv={AT_END:'simple',ANNUAL:'annual',COMPOUND:'compound',COMPOUND_QUARTERLY:'quarterly'};
 /* Accounts of the dated plan as references: { bank: the bank's name, or null for the current account the adapter adds
    when no bank holds it; savings: true for the overnight account; product: { label, term } for a new deposit }. */
 function accounts(state,raw){
   const r=raw.result, source=new Map(raw.report.bankMap.map(b=>[b.nativeId,b.sourceId]));
   const bankName=nid=>{const b=state.banks.find(x=>x.id===source.get(nid));return b?b.name:null;};
   const nativeOf=id=>{const m=raw.report.bankMap.find(b=>b.sourceId===id);return m?m.nativeId:null;};
   const savingsBank=(state.tgBankId&&nativeOf(state.tgBankId))||'bank0';
   const savings=new Map(r.savingsAccounts.map(x=>[x.id,x]));
   const bankOf=id=>savings.has(id)?savingsBank:String(id).replace(/-cash$/,'');
   const ref=id=>id==null?null:savings.has(id)?{bank:bankName(savingsBank),savings:true}:{bank:bankName(bankOf(id))};
   // the engine's own label of an account (its output names it so): used only to find the account of a row
   const names=state.banks.map(b=>b.name);
   const nativeLabel=id=>{const b=bankOf(id),n=bankName(b)??'Current account (Bank0)';const bank=names.filter(x=>x===n).length>1?n+' ['+b+']':n;const sv=savings.get(id);return sv?bank+' — '+sv.name:bank;};
   const viaText=text=>{const m=/ \(via (.+)\)$/.exec(text||'');return m?m[1].split(' → ').map(n=>n==='Current account (Bank0)'?{bank:null}:{bank:n}):[];};
   return {ref,bankName,nativeLabel,viaText};
 }
 // Output-only instruction projection. Native reporting folds funding into placements;
 // the to-do list must retain each distinct physical departure, not just the contract.
 function projectActions(state,raw){
   const r=raw.result, bankNames=new Map(raw.report.bankMap.map(b=>[b.nativeId,state.banks.find(x=>x.id===b.sourceId)?.name||b.nativeId]));
   const acc=accounts(state,raw),ref=acc.ref;
   const savings=new Map(r.savingsAccounts.map(x=>[x.id,x]));
   const label=id=>{const sv=savings.get(id);if(sv)return sv.bank+' — '+sv.name;const bank=id?.replace(/-cash$/,'');return bankNames.get(bank)||bankNames.get(id)||id||null;};
   const product=id=>{const p=state.products.find(x=>'lp-product:'+x.id===id);return p?{label:String(p.label||'').trim(),term:+p.term}:null;};
   const direct=new Map(),legs=new Map();
   for(const a of r.actions){if(a.kind==='chain')for(const l of a.legs)legs.set(l.id,l);else direct.set(a.id,a);}
   const native=r.plannedActions, rows=[], funding=new Map();
   for(const e of r.ledger)if(e.type==='transfer departure'&&e.fundingPlacementId)funding.set(e.fundingPlacementId,e);
   const opens=r.ledger.filter(e=>e.type==='placements'||e.type==='reinvest').sort((a,b)=>(a.placementDate||a.date).localeCompare(b.placementDate||b.date));
   const maturities=r.ledger.filter(e=>e.type==='local maturity available');
   const remains=Object.entries(r.cash||{}).filter(([,a])=>a>0),used=new Set();
   const accountOf=(row,list)=>{const hit=list.find(([id,a])=>!used.has(id)&&acc.nativeLabel(id)===row[2]&&(a==null||Math.round(row[4]*100)===a));if(hit){used.add(hit[0]);return ref(hit[0]);}return {bank:row[2]};};
   let oi=0,mi=0;const booked=new Map(); // a placement or maturity row and its ledger entry
   for(const row of native){
     if(row[1]==='placement'){const e=opens[oi++];if(!e||row[0]!== (e.placementDate||e.date)||Math.round(row[4]*100)!==e.amount)throw Error('FIFORev placement instruction mismatch');const f=funding.get(e.id),out=[...row],meta={instructionDate:row[0],openingDate:e.date,placementId:e.id,role:'placement',fromRef:ref(f?f.to:e.from),toRef:Object.assign({},ref(e.to),{product:product(e.productId)||{label:'',term:e.termMonths}}),viaRefs:acc.viaText(row[3])};if(f){meta.originalFundingSource=row[2];meta.fundingFromId=f.from;meta.fundingToId=f.to;meta.fundingSettlementDate=f.arrival;out[2]=label(f.to);}rows.push([...out,meta]);booked.set(rows.at(-1),e);}
     else if(row[1]==='maturity'){const e=maturities[mi++];if(!e||row[0]!==e.date||Math.round(row[4]*100)!==e.amount)throw Error('FIFORev maturity instruction mismatch');rows.push([...row,{settlementDate:e.arrival||e.date,role:'automatic-maturity',fromRef:ref(e.from),toRef:ref(e.to)||ref(e.from),viaRefs:acc.viaText(row[3])}]);booked.set(rows.at(-1),e);}
     else if(row[1]==='remains')rows.push([...row,{role:row[1],fromRef:accountOf(row,remains)}]);
     else if(row[1]==='closure'&&row[4]===0)rows.push([...row,{role:row[1],fromRef:accountOf(row,[...savings.keys()].map(id=>[id,null]))}]);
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
     if(!g){g={row:[instruction,kind,label(e.from),to,0,null,eur(e.lockedTotal),{instructionDate:instruction,debitDate:e.date,settlementDate:arrival,role,fromId:e.from,toId:e.to,via,fromRef:ref(e.from),toRef:ref(e.to),viaRefs:(e.via||[]).map(id=>({bank:acc.bankName(id)})),placementIds:[],directActionIds:[]}],cents:0};groups.set(key,g);rows.push(g.row);}
     g.cents+=e.amount;g.row[4]=eur(g.cents);g.row[6]=eur(e.lockedTotal);
     if(e.fundingPlacementId)g.row[7].placementIds.push(e.fundingPlacementId);
     if(e.directActionId)g.row[7].directActionIds.push(e.directActionId);
   }
   // A withdrawal is a paid external obligation, not a movement inside the portfolio.
   // Keep the actual amount debited, not the requested amount of an unfunded obligation.
   for(const e of r.ledger){
     if(!['withdrawal','mandatory payment'].includes(e.type)||e.from!=='bank0-cash'||e.to||e.amount<=0)continue;
     rows.push([e.date,'withdrawal',label(e.from),null,eur(e.amount),null,eur(e.lockedTotal),{instructionDate:e.date,debitDate:e.date,role:'external-payment',external:true,paymentName:e.name,requiredAmount:eur(e.required??e.amount),uncoveredAmount:eur(e.uncovered??0),fromRef:ref(e.from)}]);
   }
   const order={maturity:0,withdrawal:1,transfer:1,'top up funds':1,closure:1,placement:2,remains:3};
   rows.sort((a,b)=>a[0].localeCompare(b[0])||(order[a[1]]??2)-(order[b[1]]??2));
   /* "Locked" after each row's own action, in the order of the list. The engine's lockedTotal is the principal of all
      open deposits right after a ledger entry, in the order the engine books them; the list groups the funding legs of
      one day into one transfer and puts transfers before that day's placements, so a transfer would show the figure
      after placements booked before its last leg. Only placements and maturities change the figure: each row adds
      its own change, starting from the existing deposits. */
   const start=(r.viewContracts||[]).filter(x=>x.kind==='existing').reduce((n,x)=>n+x.principal,0),before=new Map();let prev=start;
   for(const e of r.ledger){before.set(e,prev);if(e.lockedTotal!=null)prev=e.lockedTotal;}
   const change=e=>e&&e.lockedTotal!=null?e.lockedTotal-before.get(e):0;
   let locked=start;
   for(const row of rows){locked+=change(booked.get(row));row[6]=eur(locked);}
   return rows;
 }
 /* What the engine reports beyond the plan, as numbers and dates for the views to put into sentences. T: the last
    month covered by the app's rule; a funding checkpoint or a reserve day counts as inside when it falls in a covered month. */
 function diagnose(state,raw,P,T,index){
   const r=raw.result, acc=accounts(state,raw), d=r.search.diagnostics||{};
   const breaches=(r.capRelief&&r.capRelief.closingBreaches)||[];
   const caps=r.capFlags.map(f=>{const b=breaches.find(x=>x.id===f.id);return {id:f.id,bank:acc.bankName(f.id),group:!/^(bank0|lp-bank:)/.test(f.id),max:eur(f.max),cap:eur(f.cap),excess:eur(f.max-f.cap),first:f.first,last:b?b.last:null};});
   const checks=r.fundingChecks||[], missed=checks.filter(x=>x.gap>0);
   return {
     caps,
     checkpoints:{applicable:r.fundingCheckpointSummary.applicable,missed:r.fundingCheckpointSummary.missed,missedCovered:missed.filter(x=>index(x.withdrawalDate)<=T).length},
     reserve:{amount:eur(r.bank0Reserve||0),days:r.reserveDaysOutsideTolerance||0,daysAfter:r.reserveDaysAfterRunway||0,bank:acc.bankName('bank0')},
     search:{limited:!!r.search.limited,fallback:!!d.primaryFallback,idleLimited:!!d.idleInvestmentLimited,capLimited:!!(r.capRelief&&r.capRelief.limited),
       replays:d.computation?d.computation.searchReplays:null,quantum:d.computation?eur(d.computation.interestRankingQuantumCents):null,version:d.computation?d.computation.version:null}
   };
 }
 function project(state,scenario,raw,ms){
   const r=raw.result,P=C.prepare(state,{rateScenario:scenario}),H=P.H;
   if(r.errors.length||r.reconciliation!==0)throw Error('FIFORev result failed native ledger verification');
   if(!r.viewContracts||r.monthly.length!==H)throw Error('FIFORev result lacks complete projection metadata');
   const first=P.months[0].key, index=d=>{const x=C.parseISO(d);return C.ymIdx(x.y,x.m)-P.idx0;}, frac=d=>{const x=C.parseISO(d);return index(d)+(x.d-1)/C.daysInMonth(x.y,x.m);};
   const banks=new Map(raw.report.bankMap.map(b=>[b.nativeId,state.banks.find(x=>x.id===b.sourceId)?.name||b.nativeId]));
   const initialLocked=r.viewContracts.filter(x=>x.kind==='existing').reduce((n,x)=>n+x.principal,0);
   const base={tg:SIM.allTagesgeld(P),naive:SIM.naive(P)}; // Original monthly comparison strategies, explicitly labelled in UI.
   const s0=r.opening-initialLocked;
   P.s0=eur(s0);P.giro0=eur(r.openingBank0Cash);P.tg0=eur(s0-r.openingBank0Cash);
   // The headline counts by the app's rule (SIM.monthlyAudit): every payment made and liquid money at or above the
   // minimum liquidity at each month end. The engine's own count (r.runway) does not require the minimum; it stays as nativeRunway.
   const audit=SIM.monthlyAudit(P,'fifo',r), T=audit.months-1;
   const sim={fifo:true,initialLocked:eur(initialLocked),ok:[],tranches:[],lockedByK:P.products.map(()=>Array(H).fill(0)),Tstar:T,firstShort:audit.months<H?audit.months:-1,shortfall:0,shortKind:null,nativeRunway:r.runway,nativeFirstGap:r.firstGap?{date:r.firstGap.date,gap:eur(r.firstGap.gap)}:null};
   const keys=['s','giro','tg','locked','lockedExisting','place','matPay','intTG','intFG','realizedInterest','tax','avail','trCash','transit','paidNeed','paidOut','actualIn','transitChange','unpaid','uncredited'];
   for(const k of keys)sim[k]=Array(H).fill(0);
   for(const x of r.viewContracts){
     const k=x.kind==='existing'?-1:P.products.findIndex(p=>'lp-product:'+p.id===x.productId);
     if(x.kind==='new'&&k<0)throw Error('Unknown FIFORev result product '+x.productId);
     const tr={id:x.kind==='existing'?x.id.replace(/^lp-holding:/,''):x.id,kind:x.kind,bank:banks.get(x.bank)||'',label:x.name,k,amount:eur(x.principal),rate:x.rate/100,conv:conv[x.payout]||'simple',start:x.kind==='existing'?0:Math.max(0,frac(x.opening)),due:Math.max(0,frac(x.release)),term:x.term||Math.max(1,index(x.maturity)-index(x.opening)),final:eur(x.final),interim:x.annual.map(f=>({date:f.date,amount:eur(f.amount)})),exactDates:{order:x.order,value:x.opening,due:x.maturity,release:x.release,arrival:x.arrival}};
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
     prevCash=sim.s[i];sim.unpaid[i]=audit.rows[i].mandatoryGap;sim.ok[i]=audit.rows[i].ok;
   }
   // what falls short first: a payment that was not made in full, or the liquid money below the minimum at month end
   if(sim.firstShort>=0){const row=audit.rows[sim.firstShort];if(row.mandatoryGap>0.005){sim.shortKind='payment';sim.shortfall=row.mandatoryGap;}else{sim.shortKind='floor';sim.shortfall=row.floorGap;sim.shortBalance=row.settledCash;}}
   const sum=(a,t)=>a.slice(0,t+1).reduce((n,x)=>n+x,0);
   sim.interestToT=T>=0?sim.realizedInterest[T]:0;sim.interestDepToT=sum(sim.intFG,T);sim.taxToT=0;
   const shares=sim.locked.slice(0,T+1).map((v,i)=>{const a=v+sim.s[i]+sim.transit[i];return a>0?v/a:0;});sim.lockShareAvg=shares.length?shares.reduce((a,b)=>a+b,0)/shares.length:0;sim.lockSharePeak=Math.max(0,...shares);
   const res={T,placements:sim.tranches.filter(x=>x.kind==='new').map(x=>({t:Math.floor(x.start),k:x.k,amount:x.amount})),notes:[],solver:'FIFORev v35.3',stages:{}};
   const scen={};scen[scenario]={T,Ttg:base.tg.Tstar,Tnv:base.naive.Tstar,interest:sim.interestToT,H};
   return {engine:'fifo',P,res,sim,base,scen,ms,audit,plannedActions:projectActions(state,raw),compatibility:raw.report,
     diagnostics:{fundingCheckpointSummary:r.fundingCheckpointSummary,reserveDaysOutsideTolerance:r.reserveDaysOutsideTolerance,capFlags:r.capFlags,capRelief:r.capRelief,searchStatus:r.search.status,searchLimited:r.search.limited,computation:r.search.diagnostics.computation,
       notes:diagnose(state,raw,P,T,index)}};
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
