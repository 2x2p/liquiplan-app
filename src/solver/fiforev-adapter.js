/* Liquiplan v1 -> FIFORev v35.3 (native input schema v2).
   This adapter does not mutate Liquiplan state or start an optimiser. */
(function (root) {
  'use strict';
  const LP = root.LP;
  const clone = x => JSON.parse(JSON.stringify(x));
  const cents = x => Math.round(x * 100) / 100;
  const iso = d => d.toISOString().slice(0, 10);
  const date = (x, label) => {
    if (typeof x !== 'string' || !/^\d{4}-\d{1,2}(?:-\d{1,2})?$/.test(x)) throw Error('FIFORev adapter: invalid '+label);
    const [y,m,d=1] = x.split('-').map(Number);
    const s = `${String(y).padStart(4,'0')}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const z = new Date(s+'T00:00:00Z');
    if (!Number.isFinite(+z) || iso(z)!==s) throw Error('FIFORev adapter: invalid '+label);
    return s;
  };
  const addDays = (s,n) => iso(new Date(Date.parse(s+'T00:00:00Z')+n*86400000));
  const num = (x,label,def) => {
    if (x==null || x==='') { if (def!==undefined) return def; throw Error('FIFORev adapter: missing '+label); }
    if (typeof x!=='number' && typeof x!=='string' || typeof x==='string' && !x.trim() || !Number.isFinite(Number(x))) throw Error('FIFORev adapter: invalid '+label);
    return Number(x);
  };
  const arr = (s,k) => {const a=s[k]??[]; if(!Array.isArray(a)||a.some(x=>!x||typeof x!=='object'||Array.isArray(x)))throw Error('FIFORev adapter: invalid '+k);return a;};
  const payout = {simple:'AT_END',annual:'ANNUAL',compound:'COMPOUND',quarterly:'COMPOUND_QUARTERLY',compound_quarterly:'COMPOUND_QUARTERLY',AT_END:'AT_END',ANNUAL:'ANNUAL',COMPOUND:'COMPOUND',COMPOUND_QUARTERLY:'COMPOUND_QUARTERLY'};
  function adapt(raw, options={}) {
    if (!raw || typeof raw!=='object' || raw.v!==1 || raw.format) throw Error('FIFORev adapter: expected Liquiplan full plan v1');
    const s=clone(raw), issues=[];
    // message: English, for the JSON export; params: what the app needs to say the same in the page's language (by code).
    const issue=(severity,code,message,recordId=null,params={})=>issues.push({severity,code,message,recordId,params});
    const note=(code,msg,id,params)=>issue('assumption',code,msg,id,params);
    const warn=(code,msg,id,params)=>issue('difference',code,msg,id,params);
    const block=(code,msg,id,params)=>issue('blocking',code,msg,id,params);
    const readDate=(x,label,id)=>{const d=date(x,label);if(!/^\d{4}-\d{2}-\d{2}$/.test(x))note('date_precision',label+' normalized to '+d+'; missing day means first of month.',id,{date:d});return d;};
    for (const k of ['banks','products','existing','streams','oneoffs','pins','rateEvents']) s[k]=arr(s,k);
    s.startDate=readDate(s.startDate,'planning start');
    if(s.needStart)s.needStart=readDate(s.needStart,'first withdrawal');
    const snapshot=readDate(s.balanceAsOfDate||s.startDate,'balance snapshot');
    if(snapshot>s.startDate)throw Error('FIFORev adapter: snapshot follows planning start');
    if(snapshot!==s.startDate)warn('snapshot_difference','FIFORev uses a separate opening balance snapshot; Liquiplan does not replay the pre-planning period.');
    s.horizon=num(s.horizon,'horizon');if(!Number.isInteger(s.horizon)||s.horizon<1||s.horizon>360)throw Error('FIFORev adapter: horizon must be 1–360 months');
    s.need=num(s.need,'monthly need');if(s.need<0)throw Error('FIFORev adapter: negative monthly need');
    s.needIdx=num(s.needIdx,'withdrawal index',0);if(s.needIdx<=-100)throw Error('FIFORev adapter: invalid withdrawal index');
    s.giro=num(s.giro,'giro',0);s.tg=num(s.tg,'savings',0);s.tgRate=num(s.tgRate,'savings rate',0);s.buffer=num(s.buffer,'buffer',0);
    if([s.giro,s.tg,s.tgRate,s.buffer].some(x=>x<0))throw Error('FIFORev adapter: negative balance, savings rate or reserve');
    for(const r of s.streams){r.amount=num(r.amount,'stream amount');r.idx=num(r.idx,'stream index',0);if(r.idx<=-100)throw Error('FIFORev adapter: invalid stream index');if(r.start)r.start=readDate(r.start,'stream start',r.id);if(r.end)r.end=readDate(r.end,'stream end',r.id);if(r.freq&&!['m','q','y'].includes(r.freq))block('stream_frequency','Unknown stream frequency; Liquiplan would treat it as monthly.',r.id,{name:r.name||r.label||r.id||''});}
    for(const r of s.oneoffs){r.date=readDate(r.date,'one-off date',r.id);r.amount=num(r.amount,'one-off amount');}
    for(const r of s.rateEvents){r.date=readDate(r.date,'rate event',r.id);r.change=num(r.change,'rate event change');}
    if(s.overrides!=null&&(typeof s.overrides!=='object'||Array.isArray(s.overrides)))throw Error('FIFORev adapter: invalid overrides');
    for(const [k,v] of Object.entries(s.overrides||{})){
      if(!/^\d{4}-\d{2}$/.test(k)||!v||typeof v!=='object'||Array.isArray(v))throw Error('FIFORev adapter: invalid monthly override '+k);
      date(k+'-01','override month');
      for(const field of ['extraNeed','extraIn','minLiq'])if(v[field]!=null&&v[field]!==''){v[field]=num(v[field],'override '+field);if(v[field]<0)throw Error('FIFORev adapter: negative override '+field);}
    }
    if(s.bankCap?.on){s.bankCap.cap=num(s.bankCap.cap,'global bank cap');if(s.bankCap.cap<0)throw Error('FIFORev adapter: negative global cap');}
    LP.core.syncBanks(s);
    const productName=(p,id)=>{const b=s.banks.find(x=>x.id===p.bankId);return [b&&b.name,p.label].filter(Boolean).join(' · ')||id;};
    const sourceScenario=s.rateScenario||'current', scenario=options.rateScenario||sourceScenario;
    if(!['current','events','fall2028','rise','inverse'].includes(scenario))throw Error('FIFORev adapter: unknown rate scenario '+scenario);
    if(scenario!==sourceScenario)note('scenario_override','Explicit rate scenario override: '+sourceScenario+' → '+scenario+'. Apply the same override to MILP.',null,{from:sourceScenario,to:scenario});
    if(s.tax?.on)block('tax','FIFORev v35.3 does not calculate tax; the native result would be gross.');
    if(s.unlimited)block('unlimited','Unlimited horizon is unsupported; select a finite horizon.');
    if(s.pins.length)block('pins','Pinned placements are unsupported by FIFORev v35.3.');
    if(s.trancheCap?.on)block('tranche_limit','The maximum new deposit count is unsupported by FIFORev v35.3.');
    const rateShift=num(options.rateShift,'rate shift',0);
    // Use Liquiplan's own timeline; its annual steps differ from native smooth monthly inflation.
    const P=LP.core.prepare(s,{rateScenario:scenario,rateShift}), first=P.months[0].key+'-01', last=P.months.at(-1), end=last.key+'-'+String(LP.core.daysInMonth(last.y,last.m)).padStart(2,'0');
    const n={comparisonAudit:true,timeSlotMode:'WEEKLY',needRounding:'CENTS',balanceAsOfDate:snapshot,planningStartDate:s.startDate,monthlyNeed:s.need>0?s.need:1,inflationPercent:s.needIdx,horizonMonths:P.H,maxSlackMonths:1,dust:1,shortfallTolerance:0,bank0Reserve:s.buffer,bank0ReserveTolerance:0,minBank0Transfer:1,placementDay:22,currency:'EUR',searchBudget:num(options.searchBudget,'search budget',120),sameDayBeforeCutoff:false,banks:[],overnight:{enabled:false},savingsAccounts:[],deposits:[],products:[],payments:[],overrides:[],rateScenarioEnabled:scenario==='events',baseRatePercent:s.baseRate==null?null:num(s.baseRate,'base rate'),rateEvents:s.rateEvents.map((e,i)=>({id:e.id||'rate-'+i,date:e.date,change:e.change}))};
    P.months.forEach((m,i)=>n.overrides.push({id:'need-'+m.key,date:m.key+'-01',amount:cents(P.need[i])}));
    note('withdrawal_calendar','All '+P.H+' gross monthly needs copied from Liquiplan’s calendar as explicit cent-rounded overrides (including zero before first withdrawal); annual indexation and projection end retained.',null,{n:P.H});
    if(s.need===0)note('zero_need','Native base need is a positive placeholder; all modeled withdrawals are explicitly zero.');
    if(P.needStartIdx>0)warn('runway_basis','Native runway includes '+Math.min(P.needStartIdx,P.H)+' initial months without regular withdrawals; comparison must distinguish projection months from funded positive withdrawals.',null,{n:Math.min(P.needStartIdx,P.H)});
    if(P.manualMin.some(v=>v!=null&&v!==P.buffer))block('monthly_liquidity_floor','Variable monthly minimum liquidity cannot be enforced by the native standing reserve.');
    if(P.lead>0)warn('lead','Liquiplan’s '+P.lead+'-month safety lead is not equivalent to FIFORev’s exact settlement and third-Thursday checkpoints.',null,{n:P.lead});
    warn('reserve','Liquiplan month-end pooled liquidity floor differs from FIFORev’s Bank0 standing reserve (eligible at-call savings included).');
    const homeNamed=s.banks.filter(b=>['home bank','hausbank','bank0'].includes(b.name.trim().toLowerCase()));
    let home=s.giroBankId?s.banks.find(b=>b.id===s.giroBankId):homeNamed.length===1?homeNamed[0]:null;
    if(s.giroBankId&&!home)throw Error('FIFORev adapter: unknown current-account bank');
    if(!home){home={id:null,name:'Current account (Bank0)'};note('home_bank','No unambiguous current-account bank in legacy state; separate synthetic Bank0 used, not an arbitrary deposit bank.',null,{bank:null});}
    else note('home_bank','Current account assigned to '+home.name+' as Bank0.',home.id,{bank:home.name});
    const ids=new Map();if(home.id!=null)ids.set(home.id,'bank0');
    for(const b of s.banks)if(b!==home)ids.set(b.id,'lp-bank:'+b.id);
    function resolve(id,label){if(!ids.has(id))throw Error('FIFORev adapter: unassigned bank for '+label);return ids.get(id);}
    function addBank(b,isHome){const id=isHome?'bank0':resolve(b.id,b.name);const cap=b.cap==null?(s.bankCap?.on?s.bankCap.cap:null):num(b.cap,'bank cap');n.banks.push({id,name:b.name,openingCash:isHome?s.giro:0,cap,groupId:b.groupId||'',groupCap:b.groupCap??null,incomingDays:num(b.incomingDays,'incoming days',0),outgoingDays:num(b.outgoingDays,'outgoing days',0),dayConvention:b.dayConvention||'WEEKDAY',referenceBankId:b.referenceBankId?resolve(b.referenceBankId,b.name):isHome?'':'bank0'});}
    addBank(home,true);for(const b of s.banks)if(b!==home)addBank(b,false);
    note('transfer_defaults','Configured transfer days and reference routes retained; unspecified delays default to zero. MILP uses effective monthly settlement; FIFORev uses dated routes.');
    if(n.banks.some(b=>b.cap!=null||b.groupCap!=null))warn('exposure_basis','Effective individual cap (including zero) overrides enabled global cap. FIFORev includes cash, savings and accrued/contractual values, unlike MILP’s fixed-term principal exposure; Home Bank individual cap is a redistribution target, not a blocking limit; other bank and group limits retain their checks. Exposure warnings remain visible.');
    const bankId=s.tgBankId?resolve(s.tgBankId,'savings'):'bank0';
    let settled=0;
    for(const [i,d] of s.existing.entries()){
      const id=d.id||'existing-'+i, label=d.label||id, bid=resolve(d.bankId,label), maturityDate=readDate(d.maturityDate||d.maturity,'maturity',id), amount=num(d.amount,'holding amount'), startDate=d.startDate?readDate(d.startDate,'contract opening',id):'';
      if(amount<0)throw Error('FIFORev adapter: negative holding '+id);if(!amount&&d.maturityValue==null)continue;
      const ratePercent=num(d.ratePercent??d.rate,'holding rate',0), prepared=P.existing.find(x=>x.id===id), final=d.maturityValue==null?(startDate&&maturityDate<snapshot?null:prepared?cents(prepared.final):startDate?null:amount):num(d.maturityValue,'final payout');
      if(maturityDate<snapshot){if(final==null){block('past_maturity_unknown','Past contract has no exact payout; cannot credit it safely.',id,{name:label,date:maturityDate});continue;}settled+=final;note('past_maturity','Maturity before snapshot added once to accessible savings: '+final.toFixed(2)+'. Confirm not already included in opening savings.',id,{name:label,amount:final});continue;}
      if(!startDate)warn('maturity_value','No opening date: uses the same legacy remaining-month payout estimate as MILP (or explicit payout). Opening carrying value uses principal.',id,{name:label});
      if(d.type&&d.type!=='festgeld')warn('holding_type','Dated '+d.type+' holding treated as a locked maturity claim; verify access terms.',id,{name:label,type:d.type});
      const conv=d.payout||d.conv||'simple';if(!payout[conv])throw Error('FIFORev adapter: unknown holding payout '+conv);
      n.deposits.push({id:'lp-holding:'+id,bankId:bid,name:label,principal:num(d.principal??amount,'principal'),startDate,maturityDate,ratePercent,payout:payout[conv],maturityValue:final,exposureBound:d.exposureBound==null?(startDate?null:Math.max(amount,final)):num(d.exposureBound,'exposure bound'),processingDays:num(d.processingDays??d.procDays,'holding processing',0),dayConvention:n.banks.find(b=>b.id===bid).dayConvention,destinationAccountId:d.destinationAccountId||'bank0-cash',transferDays:d.transferDays??null,interimFlows:d.interimFlows??(startDate?null:[])});
    }
    if(s.tg>0||settled>0||s.tgRate>0||s.weekly?.on){
      const weekly=s.weekly?.on===true;let anchor=weekly?(s.weekly.nextDate?readDate(s.weekly.nextDate,'weekly access date'):snapshot):'';
      if(weekly&&!s.weekly.nextDate)note('weekly_anchor','Missing weekly access date provisionally anchored to snapshot '+snapshot+'. Review before use.',null,{date:snapshot});
      if(weekly&&anchor<snapshot){anchor=addDays(anchor,7*Math.ceil((Date.parse(snapshot)-Date.parse(anchor))/604800000));note('weekly_roll','Weekly access cycle advanced to '+anchor+' without changing weekday.',null,{date:anchor});}
      let credit=s.nextCreditDate?readDate(s.nextCreditDate,'savings credit date'):(Number(snapshot.slice(0,4))+1)+'-01-01';
      const interval={MONTHLY:1,QUARTERLY:3,ANNUAL:12}[s.payoutFrequency||'ANNUAL'];if(!interval)throw Error('FIFORev adapter: invalid savings credit interval');
      if(credit<snapshot){const original=credit,[y,m,d]=credit.split('-').map(Number);let n=0;while(credit<snapshot){const z=new Date(Date.UTC(y,m-1+(++n)*interval,1));credit=iso(new Date(Date.UTC(z.getUTCFullYear(),z.getUTCMonth(),Math.min(d,new Date(Date.UTC(z.getUTCFullYear(),z.getUTCMonth()+1,0)).getUTCDate()))));}note('credit_roll','Prior interest credit date rolled to '+credit+' from '+original+'.',null,{from:original,to:credit});}
      n.savingsAccounts.push({enabled:true,id:'lp-savings',bankId,name:'Accessible savings',openingBalance:cents(s.tg+settled),ratePercent:s.tgRate,payoutFrequency:s.payoutFrequency||'ANNUAL',nextCreditDate:credit,access:weekly?'WEEKLY':'AT_CALL',nextAccessDate:anchor,withdrawalDays:num(s.withdrawalDays,'withdrawal notice',0),incomingDays:null,outgoingDays:null,dayConvention:n.banks.find(b=>b.id===bankId).dayConvention,dayCount:'ACT_365'});
      warn('savings_model','FIFORev uses dated access and daily interest; '+(s.nextCreditDate?'specified credit date '+credit:'provisional annual credit on '+credit)+' versus Liquiplan’s pooled monthly accrual'+(P.creditMonths?' and explicit credit months.':' and legacy monthly credit.'),null,{date:credit,given:!!s.nextCreditDate});
    }
    for(const [i,p] of s.products.entries()){
      if(p.on===false)continue;const term=num(p.term,'product term',0);if(term===0)continue;
      const id=p.id||'product-'+i, conv=p.conv||'simple';if(!payout[conv])throw Error('FIFORev adapter: unknown product payout '+conv);
      if(!Number.isInteger(term)||term<1||term>120){block('product_term','Product term outside FIFORev’s 1–120 month range.',id,{name:productName(p,id),term});continue;}
      const max=num(p.max,'product maximum',0);if(max<0)throw Error('FIFORev adapter: negative product maximum');
      n.products.push({id:'lp-product:'+id,bankId:resolve(p.bankId,p.label||id),name:p.label||id,termMonths:term,ratePercent:num(p.rate,'product rate'),minDeposit:num(p.min,'product minimum',0),maxDeposit:max===0?null:max,increment:null,payout:payout[conv],openingDays:0,fundingDays:null,processingDays:num(p.processingDays??p.procDays,'product processing',0),transferDays:null,dayConvention:n.banks.find(b=>b.id===resolve(p.bankId,p.label||id)).dayConvention,availableFrom:'',availableUntil:''});
      if(max===0)note('product_max','Liquiplan zero maximum means no user limit; native maximum is null (MILP internally uses a finite large bound).',id,{name:productName(p,id)});
    }
    note('denomination','Global placement denomination is MILP-only. FIFORev uses unrestricted cent-precision placements within product minimum and maximum.');
    if(scenario!=='current'||rateShift!==0){const rates={};for(const p of n.products){const pp=P.products.find(q=>'lp-product:'+q.id===p.id);if(!pp)throw Error('FIFORev adapter: missing rate calendar for '+p.id);rates[p.id]=pp.rate.map(r=>r*100);}if(n.savingsAccounts.length)rates['lp-savings']=P.rTG.map(r=>r*100);n.rateCalendar={scenario,rates};note('rate_calendar','Monthly projected rates from Liquiplan.prepare are used directly. Fixed contracts lock rates at opening; savings rates vary by month. Existing holding payouts remain unchanged.');}
    let seq=0;function payment(name,amount,d){if(!amount)return;n.payments.push({id:'lp-flow-'+(++seq),name,amount:cents(amount),startDate:d,endDate:'',everyMonths:0,accountId:'bank0-cash'});}
    P.months.forEach((m,i)=>{const d=m.key+'-01';payment('Recurring income',P.recIn[i],d);payment('Recurring expenditure',-P.recOut[i],d);payment('Additional monthly income',P.extraIn[i],d);payment('Additional monthly need',-P.extraNeed[i],d);});
    if(s.streams.length||P.extraIn.some(Boolean)||P.extraNeed.some(Boolean))warn('monthly_flows','Recurring streams and monthly extras expanded from Liquiplan’s own signed/indexed monthly totals at the first day; FIFORev uses real debit/credit ordering, not pooled monthly netting.');
    for(const r of s.oneoffs){let d=r.date;if(d<first){d=first;note('oneoff_clamped','One-off before first modeled month assigned to '+first+' as in Liquiplan.',r.id,{name:r.label||'',date:first});}if(d<=end)payment(r.label||'One-off cash flow',r.amount,d);}
    if(s.oneoffs.length)warn('oneoff_dates','One-off cash flows retain exact in-horizon dates; MILP aggregates them by month.');
    n.depositsEnabled=!!n.deposits.length;n.productsEnabled=!!n.products.length;n.paymentsEnabled=!!n.payments.length;n.overridesEnabled=true;
    if(!options.deferEngineValidation)LP.fifoRev.normalize(n); // public adapter validates; worker plan normalizes once.
    return {input:n,report:{adapterVersion:'0.2a',sourceVersion:1,specVersion:35.3,sourceScenario,effectiveScenario:scenario,rateModel:n.rateCalendar?'liquiplan-monthly':'constant',rateShift,firstModelMonth:first,firstPositiveWithdrawal:n.overrides.find(o=>o.amount>0)?.date??null,endDate:end,sourceHorizon:P.H,bankMap:s.banks.map(b=>({sourceId:b.id,nativeId:ids.get(b.id)})),pastMaturityAdded:cents(settled),openingCapital:cents(n.banks.reduce((a,b)=>a+b.openingCash,0)+n.savingsAccounts.reduce((a,b)=>a+b.openingBalance,0)+n.deposits.reduce((a,b)=>a+(b.principal??b.maturityValue),0)),issues,ready:!issues.some(i=>i.severity==='blocking'),equivalentAssumptions:false}};
  }
  function requireRunnable(adapted){if(!adapted?.report?.ready)throw Error('FIFORev adapter: unresolved compatibility blockers: '+(adapted?.report?.issues||[]).filter(i=>i.severity==='blocking').map(i=>i.code).join(', '));return adapted.input;}
  function planFromState(state,options={},notify=()=>{}){const adapted=adapt(state,{...options,deferEngineValidation:true});return {report:adapted.report,result:LP.fifoRev.plan(requireRunnable(adapted),notify)};}
  LP.fifoRevAdapter=Object.freeze({version:'0.2a',adapt,requireRunnable,planFromState});
})(typeof self!=='undefined'?self:globalThis);
