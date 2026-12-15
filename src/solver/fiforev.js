/* FIFORev v35.3 — bounded weekly reverse allocation. Native schema v2, integer cents.
   No DOM, standalone worker protocol, presets, or global bindings. */
(function (root) {
'use strict';
const DAY=86400000, D=s=>Math.round(Date.parse(s+'T00:00:00Z')/DAY), ISO=d=>new Date(d*DAY).toISOString().slice(0,10), dt=d=>new Date(d*DAY), C=n=>Math.round(Number(n)*100), M=n=>n/100, cp=x=>JSON.parse(JSON.stringify(x));
function addMonths(d,n){let z=dt(d), y=z.getUTCFullYear(),m=z.getUTCMonth()+n,a=z.getUTCDate();return Math.round(Date.UTC(y,m,Math.min(a,new Date(Date.UTC(y,m+1,0)).getUTCDate()))/DAY)}
// FIFORev v35: ISO Monday weeks; Wednesday close is the receipt cutoff.
// Thursday instructions are distinct from actual settlement/opening dates.
const weekStart=d=>d-(dt(d).getUTCDay()+6)%7;
const weekThursday=d=>weekStart(d)+3;
function weekId(d){let th=weekThursday(d),year=dt(th).getUTCFullYear(),jan4=D(year+'-01-04');return year+'-W'+String(1+Math.floor((weekStart(d)-weekStart(jan4))/7)).padStart(2,'0');}
function receiptCutoff(d){return weekThursday(d)-1;}
function batchDate(d){let th=weekThursday(d);return d<=th-1?th:th+7;}
function nextBatch(d){return weekThursday(d)+7;}
function thirdThursday(d){let month=d-dt(d).getUTCDate()+1,first=month+(4-dt(month).getUTCDay()+7)%7;return first+14;}
function fundingCheckpoint(d){return thirdThursday(addMonths(d-dt(d).getUTCDate()+1,-1));}
function fundingDeadline(c,t){return t.fundingDate==null?t.date-(c.sameDayBeforeCutoff?0:1):t.fundingDate;}
function weeklySlots(c,actions){let slots=[];let earliest=Math.min(c.start,...actions.map(a=>a.date));for(let mon=weekStart(earliest);mon<=c.end;mon+=7){let th=mon+3;slots.push({week:weekId(mon),monday:ISO(mon),receiptCutoff:ISO(mon+2),instructionDate:ISO(th),fundingCheckpoint:th===thirdThursday(th),partial:mon<c.start||mon+6>c.end,placementCount:0,directInstructionCount:0,offCycleDirectCount:0});}let byWeek=new Map(slots.map(s=>[s.week,s]));for(let a of actions){if(a.kind==='chain'){for(let l of a.legs){let s=byWeek.get(weekId(l.date));if(s)s.placementCount++;}}else{let s=byWeek.get(weekId(a.date));if(s){s.directInstructionCount++;if(dt(a.date).getUTCDay()!==4)s.offCycleDirectCount++;}}}return slots;}
function weeklyInstructions(c,actions){let rows=[],label=id=>{let b=c.bankMap[c.accounts[id]?.bankId];return c.savingsMap[id]?(b?.name||id)+' — '+c.savingsMap[id].name:b?.name||id;};for(let a of actions){if(a.kind==='chain'){for(let l of a.legs){rows.push({week:weekId(l.date),instructionDate:ISO(l.date),onCycle:true,kind:'placement',from:label(l.from||a.from),to:label(l.bank+'-cash')+' — '+l.product.termMonths+' months',amount:l.principal,debitDate:ISO(gate(c,l.from||a.from,l.date)),settlementDate:ISO(l.arrival),openingDate:ISO(l.start),targetDate:ISO(a.targetDate),rate:l.rate});}}else{rows.push({week:weekId(a.date),instructionDate:ISO(a.date),onCycle:dt(a.date).getUTCDay()===4,kind:a.accountClosure?'closure':a.capRelief?'cap redistribution':c.savingsMap[a.to]?'top up funds':c.savingsMap[a.from]?'withdrawal':'transfer',from:label(a.from),to:label(a.to),amount:a.amount,debitDate:ISO(gate(c,a.from,a.date)),settlementDate:ISO(route(c,a.from,a.to,a.date,a.transferDays??null)),targetDate:ISO(a.targetDate)});}}return rows.sort((a,b)=>a.instructionDate.localeCompare(b.instructionDate)||a.kind.localeCompare(b.kind)||a.from.localeCompare(b.from));}
function first(d){return dt(d).getUTCDate()===1?d:addMonths(d-dt(d).getUTCDate()+1,1)}
function delay(d,n,conv='CALENDAR',hol=[]){while(n>0){d++;if(conv==='CALENDAR'||(![0,6].includes(dt(d).getUTCDay())&&!hol.includes(ISO(d))))n--}return d}
function validDate(s){return typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(D(s))&&ISO(D(s))===s}
function overrideDateIssues(rows){
 const issues=[],counts=new Map();for(const p of rows)counts.set(p.date,(counts.get(p.date)||0)+1);
 rows.forEach((p,i)=>{let label='Chapter 2 · 05a · Monthly override #'+(i+1)+' ('+(p.date||'no date entered')+')',message='';
 if(!validDate(p.date))message='Enter a valid withdrawal date.';
 else if(dt(D(p.date)).getUTCDate()!==1)message='Withdrawal date must be the first day of a month. For this month, use '+p.date.slice(0,7)+'-01.';
 else if(counts.get(p.date)>1)message='Duplicate withdrawal date. Keep only one override for this month.';
 if(message)issues.push({path:'overrides.'+i+'.date',chapter:1,recordId:p.id,label,message});});return issues;
}
// FRE 0.2: optional rate calendar supplied by LiquiPlan.core.prepare. Native v35.2
// inputs without this extension retain their original calculation and output.
function scheduledRate(c,p,d){const a=c.rateCalendar?.rates[p.id];if(!a)return p.ratePercent;const x=dt(d),f=dt(c.first),i=(x.getUTCFullYear()-f.getUTCFullYear())*12+x.getUTCMonth()-f.getUTCMonth();return i<0?(c.products.find(q=>q.id===p.id)?.ratePercent??p.ratePercent):a[Math.min(i,a.length-1)];}
function hasPositiveRate(c,p){return p.ratePercent>0||!!c.rateCalendar?.rates[p.id]?.some(r=>r>0);}
function NORMALIZE(input){let c=cp(input), errors=[];const err=s=>errors.push(s), num=(x,lo=0,hi=1e12)=>typeof x==='number'&&Number.isFinite(x)&&x>=lo&&x<=hi, integer=(x,lo,hi)=>num(x,lo,hi)&&Number.isInteger(x), date=(x,n)=>{if(!validDate(x))err(n+' must be a valid date.')}, amount=(x,n)=>{if(!num(x))err(n+' must be a nonnegative amount.')}, rate=(x,n)=>{if(!num(x,0,100))err(n+' must be between 0 and 100%.')}, days=(x,n)=>{if(!integer(x??0,0,365))err(n+' must be 0–365 whole days.')}, unique=(xs,n)=>{let ids=new Set();for(let x of xs){if(!x.id||ids.has(x.id))err(n+': missing or duplicate ID.');ids.add(x.id)}};
 if(!c||typeof c!=='object')throw Error('Missing input.');for(let k of ['banks','deposits','products','payments','rateEvents','overrides','savingsAccounts']){c[k]??=[];if(!Array.isArray(c[k]))throw Error(k+' must be an array.');if(c[k].some(x=>!x||typeof x!=='object'))throw Error(k+' contains an invalid record.');}
 date(c.planningStartDate,'Planning start');c.balanceAsOfDate||=c.planningStartDate;date(c.balanceAsOfDate,'Balance snapshot');if(c.balanceAsOfDate>c.planningStartDate)err('Balance snapshot cannot follow planning start.');if(validDate(c.balanceAsOfDate)&&validDate(c.planningStartDate)&&D(c.planningStartDate)-D(c.balanceAsOfDate)>3660)err('Snapshot must be within ten years of planning start.');c.needRounding??='CENTS';if(!['CENTS','NEAREST','CEILING'].includes(c.needRounding))err('Invalid monthly need rounding mode.');amount(c.monthlyNeed,'Monthly need');if(!(c.monthlyNeed>0))err('Monthly need must be positive.');if(!num(c.inflationPercent,-99,100))err('CPI must be greater than −100% and at most 100%.');if(!integer(c.horizonMonths,1,480))err('Horizon must be 1–480 months.');if(!num(c.maxSlackMonths??1,0,120))err('Invalid slack preference.');amount(c.dust??1,'Dust');amount(c.shortfallTolerance??0,'Tolerance');amount(c.bank0Reserve??0,'Bank0 minimum reserve');amount(c.minBank0Transfer??10,'Minimum discretionary Bank0 transfer');amount(c.bank0ReserveTolerance??0,'Bank0 reserve tolerance');if((c.bank0ReserveTolerance??0)>(c.bank0Reserve??0))err('Bank0 reserve tolerance cannot exceed the minimum reserve.');if(!integer(c.searchBudget??120,0,1000))err('Search budget must be 0–1000.');if(!/^[A-Z]{3}$/.test(c.currency||'EUR'))err('Currency must be a three-letter code.');
 unique(c.banks,'Banks');unique(c.deposits,'Deposits');unique(c.products,'Products');unique(c.payments,'Payments');unique(c.savingsAccounts,'Savings accounts');if(!integer(c.placementDay??22,1,31))err('Placement day must be 1–31.');if(!c.banks.some(b=>b.id==='bank0'))err('Bank0 missing.');let ids=new Set(c.banks.map(b=>b.id));const bank=(x,n)=>{if(!ids.has(x))err(n+': unknown bank ID '+x)}, conv=(x,n)=>{if(x&&!['CALENDAR','WEEKDAY'].includes(x))err(n+': unsupported day convention.')};let accounts=new Set(c.banks.map(b=>b.id+'-cash'));if(c.overnight?.enabled)accounts.add('overnight');for(let o of c.savingsAccounts){if(o.id==='overnight'||accounts.has(o.id)||ids.has(o.id))err('Duplicate savings account ID '+o.id);accounts.add(o.id);} const acct=(x,n)=>{if(!accounts.has(x))err(n+': unknown account '+x)};
 for(let b of c.banks){if(!String(b.name||'').trim())err('Bank name required.');amount(b.openingCash??0,b.name+' opening cash');if(b.cap!=null)amount(b.cap,b.name+' cap');if(b.groupCap!=null)amount(b.groupCap,b.name+' group cap');if(b.groupCap!=null&&!b.groupId)err(b.name+': group cap needs a group ID.');days(b.incomingDays,b.name+' incoming days');days(b.outgoingDays,b.name+' outgoing days');conv(b.dayConvention,b.name);if(b.referenceBankId&&(!ids.has(b.referenceBankId)||b.referenceBankId===b.id))err(b.name+': invalid reference bank.');}let bankById=new Map(c.banks.map(b=>[b.id,b]));for(let b of c.banks){let seen=new Set(),x=b;while(x?.referenceBankId){if(seen.has(x.id)){err('Reference bank cycle at '+b.name);break;}seen.add(x.id);x=bankById.get(x.referenceBankId);}}let groups={};for(let b of c.banks)if(b.groupId&&b.groupCap!=null){if(groups[b.groupId]!=null&&groups[b.groupId]!==b.groupCap)err('Conflicting caps for group '+b.groupId);groups[b.groupId]=b.groupCap}
 let savings=[...(c.overnight?.enabled?[{...c.overnight,id:'overnight'}]:[]),...c.savingsAccounts];for(let o of savings){bank(o.bankId,o.name||'Savings');if(!String(o.name||'').trim())err('Savings account name required.');conv(o.dayConvention,o.name);if(o.dayCount&&!['ACT_365','ACT_ACT'].includes(o.dayCount))err('Unsupported savings day count.');amount(o.openingBalance,'Overnight balance');rate(o.ratePercent,'Overnight rate');if(!['AT_CALL','WEEKLY'].includes(o.access))err('Invalid overnight access.');if(o.access==='WEEKLY')date(o.nextAccessDate,'Next weekly access');date(o.nextCreditDate,'Next credit date');if(o.nextCreditDate<c.balanceAsOfDate)err('Next overnight credit must be on/after snapshot.');if(![1,3,12].includes(Number(o.creditMonths??({MONTHLY:1,QUARTERLY:3,ANNUAL:12}[o.payoutFrequency]))))err('Invalid overnight credit interval.');days(o.withdrawalDays,'Overnight notice days');days(o.incomingDays,'Overnight incoming days');days(o.outgoingDays,'Overnight outgoing days');if(o.openingBalance>0&&o.balanceIncludedInBank0)err('Overnight balance must not be included in Bank0 cash.');}
 for(let d of c.deposits){bank(d.bankId,d.name);date(d.maturityDate,d.name+' maturity');if(d.maturityDate<c.balanceAsOfDate)err(d.name+': maturity before snapshot is not supported (enter settled cash instead).');if(d.maturityValue==null){amount(d.principal,d.name+' principal');date(d.startDate,d.name+' start');rate(d.ratePercent,d.name+' rate');}else amount(d.maturityValue,d.name+' maturity value');if(d.principal!=null){amount(d.principal,d.name+' principal');if(d.startDate||d.maturityValue==null)date(d.startDate,d.name+' start');rate(d.ratePercent,d.name+' rate');}if(d.startDate&&(d.startDate>c.balanceAsOfDate||d.startDate>=d.maturityDate))err(d.name+': existing deposit start must be on/before snapshot and before maturity.');if(d.exposureBound!=null){amount(d.exposureBound,d.name+' exposure bound');if(d.maturityValue!=null&&d.exposureBound<d.maturityValue)err(d.name+': exposure bound must cover the known final payout.');}if(!['AT_END','COMPOUND','COMPOUND_QUARTERLY','ANNUAL'].includes(d.payout||'AT_END'))err(d.name+': invalid payout.');days(d.processingDays,d.name+' processing');if(d.transferDays!=null)days(d.transferDays,d.name+' transfer');conv(d.dayConvention,d.name);acct(d.destinationAccountId||(bankById.get(d.bankId)?.referenceBankId?bankById.get(d.bankId).referenceBankId+'-cash':'bank0-cash'),d.name);if(d.interimFlows!=null){if(!Array.isArray(d.interimFlows))err(d.name+': interim flows must be an array.');else for(let f of d.interimFlows){date(f.date,d.name+' interim date');amount(f.amount,d.name+' interim amount');if(f.date>=d.maturityDate)err(d.name+': interim payout must precede maturity.');}}}
 for(let p of c.products){bank(p.bankId,p.name);if(!integer(p.termMonths,1,120))err(p.name+': fixed term must be 1–120 months; define accessible savings in Chapter 4.');rate(p.ratePercent,p.name+' rate');amount(p.minDeposit??0,p.name+' minimum');if(p.maxDeposit!=null){amount(p.maxDeposit,p.name+' maximum');if(p.maxDeposit<(p.minDeposit??0))err(p.name+': maximum below minimum.');}if(p.increment!=null&&(!num(p.increment,.01)||C(p.increment)<1))err(p.name+': invalid increment.');if(!['AT_END','COMPOUND','COMPOUND_QUARTERLY','ANNUAL'].includes(p.payout||'AT_END'))err(p.name+': invalid payout.');days(p.processingDays,p.name+' processing');days(p.openingDays,p.name+' opening');if(p.fundingDays!=null)days(p.fundingDays,p.name+' funding');if(p.transferDays!=null)days(p.transferDays,p.name+' transfer');conv(p.dayConvention,p.name);for(let k of ['availableFrom','availableUntil'])if(p[k])date(p[k],p.name+' '+k);if(p.availableFrom&&p.availableUntil&&p.availableFrom>p.availableUntil)err(p.name+': inverted availability dates.');}
 for(let p of c.payments){date(p.startDate||p.start,p.name+' start');if(p.endDate||p.until){date(p.endDate||p.until,p.name+' end');if((p.endDate||p.until)<(p.startDate||p.start))err(p.name+': end before start.');}if(!num(p.amount,-1e12,1e12))err(p.name+': invalid signed amount.');if(!integer(p.everyMonths??0,0,120))err(p.name+': invalid recurrence.');acct(p.accountId||'bank0-cash',p.name)}let overrideIssues=overrideDateIssues(c.overrides);for(let issue of overrideIssues)err(issue.label+': '+issue.message);for(let [i,p] of c.overrides.entries())amount(p.amount,'Monthly override #'+(i+1)+' ('+(p.date||'no date entered')+') amount')
 for(let p of c.rateEvents){date(p.date,'Rate event');if(!num(p.change,-100,100))err('Invalid rate event change.');}if(c.baseRatePercent!=null&&!num(c.baseRatePercent,-100,100))err('Invalid base rate.');if(c.rateCalendar!=null){let r=c.rateCalendar,known=new Set([...c.products,...savings].map(x=>x.id));if(!r||typeof r!=='object'||!r.rates||typeof r.rates!=='object'||Array.isArray(r.rates))err('Invalid rate calendar.');else{if(!['current','events','fall2028','rise','inverse'].includes(r.scenario))err('Invalid rate calendar scenario.');for(let [id,a] of Object.entries(r.rates)){if(!known.has(id)||!Array.isArray(a)||a.length!==c.horizonMonths||a.some(x=>!num(x,0,100)))err('Invalid monthly rate calendar for '+id);}}}if(errors.length){let e=Error(errors.join('\n'));e.issues=overrideIssues;throw e;}
 c.currency||='EUR';c.searchBudget??=120;c.maxSlackMonths??=1;c.dust??=1;c.shortfallTolerance??=0;c.sameDayBeforeCutoff=!!c.sameDayBeforeCutoff;c.snap=D(c.balanceAsOfDate);c.start=D(c.planningStartDate);c.first=first(c.start);c.end=addMonths(c.first,c.horizonMonths)-1;c.bankMap=Object.fromEntries(c.banks.map(b=>[b.id,b]));c.accounts=Object.fromEntries(c.banks.map(b=>[b.id+'-cash',{bankId:b.id,opening:C(b.openingCash??0),name:b.name}]));c.savingsMap=Object.fromEntries(savings.map(o=>[o.id,{...o,creditMonths:Number(o.creditMonths??({MONTHLY:1,QUARTERLY:3,ANNUAL:12}[o.payoutFrequency]))}]));for(let o of Object.values(c.savingsMap))c.accounts[o.id]={bankId:o.bankId,opening:C(o.openingBalance),name:o.name,accessAccount:true};c.routeCache=new Map();c.monthCache=new Map();c.placementDay??=22;c.timeSlotMode='WEEKLY';c.groupCaps=groups;c.tol=C(c.shortfallTolerance);c.bank0Reserve??=0;c.bank0ReserveTolerance??=0;c.reserve=C(c.bank0Reserve);c.reserveTol=C(c.bank0ReserveTolerance);c.reserveSavings=Object.values(c.savingsMap).filter(o=>o.bankId==='bank0'&&o.access==='AT_CALL'&&(o.withdrawalDays??0)===0&&(o.outgoingDays??0)===0).sort((a,b)=>b.ratePercent-a.ratePercent||a.id.localeCompare(b.id)).map(o=>o.id);c.reserveAccounts=['bank0-cash',...c.reserveSavings];c.reserveDestination=c.reserveSavings[0]||'bank0-cash';c.minBank0Transfer??=10;c.minTransfer=C(c.minBank0Transfer);return c;
}
function extrapolatedNeed(c,k){return c.monthlyNeed*Math.pow(1+c.inflationPercent/100,k/12)}
function roundNeed(value,mode='CENTS'){if(mode==='CENTS')return C(value);let nearest=Math.round(value);if(Math.abs(value-nearest)<=Math.max(1,Math.abs(value))*Number.EPSILON*4)value=nearest;return (mode==='CEILING'?Math.ceil(value):Math.round(value))*100}
function NEED_AT(c,k){let d=ISO(addMonths(c.first,k)),o=c.overrides.find(x=>x.date===d);return o?C(o.amount):k===0?C(c.monthlyNeed):roundNeed(extrapolatedNeed(c,k),c.needRounding)}
function BUILD_CALENDAR(c){let req=[],credits=[],id=0;for(let k=0;k<c.horizonMonths;k++)req.push({id:'m'+k,date:addMonths(c.first,k),amount:NEED_AT(c,k),account:'bank0-cash',name:'Monthly withdrawal',month:k});for(let p of c.payments){let s=D(p.startDate||p.start),end=p.endDate||p.until?D(p.endDate||p.until):c.end,step=p.everyMonths??0;for(let i=0,d=s;d<=Math.min(end,c.end);d=addMonths(s,++i*step)){if(d>=c.snap){let a=C(p.amount),e={id:'f'+id++,date:d,amount:Math.abs(a),account:p.accountId||'bank0-cash',name:p.name||'Other cash flow'};(a<0?req:credits).push(e)}if(!step)break;if(i>20000)throw Error('Recurring cash flow starts too far in the past.')}}req.sort((a,b)=>a.date-b.date||(a.month==null?-1:1)-(b.month==null?-1:1)||a.id.localeCompare(b.id));for(let t of req.filter(x=>x.month!=null)){let fd=fundingCheckpoint(t.date);t.nominalFundingDate=fd;t.fundingDate=fd>=c.start?fd:null;t.fundingRequired=t.amount+req.filter(x=>x.month==null&&x.account===t.account&&x.date>fd&&x.date<=t.date).reduce((n,x)=>n+x.amount,0);}return {req,credits}}
function bankPath(c,from,to){let a=c.accounts[from].bankId,b=c.accounts[to].bankId;if(a===b)return [a];let k=a+'|'+b,old=c.routeCache.get(k);if(old)return old;let ancestors=id=>{let path=[id];while(c.bankMap[id].referenceBankId){id=c.bankMap[id].referenceBankId;path.push(id);}return path;};let x=ancestors(a),y=ancestors(b),i=x.findIndex(id=>y.includes(id)),path=i>=0?[...x.slice(0,i+1),...y.slice(0,y.indexOf(x[i])).reverse()]:[...x,...y.reverse()];c.routeCache.set(k,path);return path;}
function route(c,from,to,date,override=null,overrideAt='first'){if(from===to)return date;let a=c.accounts[from],b=c.accounts[to],source=c.savingsMap[from],target=c.savingsMap[to],d=gate(c,from,date);let path=bankPath(c,from,to);if(path.length===1){if(source)d=delay(d,source.outgoingDays??0,source.dayConvention||c.bankMap[a.bankId].dayConvention);if(target)d=delay(d,target.incomingDays??0,target.dayConvention||c.bankMap[b.bankId].dayConvention);return d;}
 for(let i=0;i<path.length-1;i++){let A=c.bankMap[path[i]],B=c.bankMap[path[i+1]],firstHop=i===0,lastHop=i===path.length-2;if(override!=null&&(overrideAt==='last'?lastHop:firstHop))d=delay(d,override,A.dayConvention);else{d=delay(d,firstHop?(source?.outgoingDays??A.outgoingDays??0):(A.outgoingDays??0),A.dayConvention);d=delay(d,lastHop?(target?.incomingDays??B.incomingDays??0):(B.incomingDays??0),B.dayConvention);}}return d;}
function latestDispatch(c,from,to,due){let cutoff=due-(c.sameDayBeforeCutoff?0:1),lo=c.snap,hi=cutoff,ans=null;while(lo<=hi){let mid=(lo+hi)>>1;if(route(c,from,to,mid)<=cutoff){ans=mid;lo=mid+1}else hi=mid-1}return ans}
function latestWeeklyDispatch(c,from,to,deadline){let d=weekThursday(deadline);if(d>deadline)d-=7;for(;d>=c.start;d-=7){if(route(c,from,to,d)<=deadline)return d;}return null;}
function exactDispatchBy(c,from,to,deadline){return latestDispatch(c,from,to,deadline+(c.sameDayBeforeCutoff?0:1));}
function checkpointPreserves(before,trial){let old=new Map((before.fundingChecks||[]).map(x=>[x.id,x.gap]));return (trial.fundingChecks||[]).every(x=>!old.has(x.id)||x.gap<=old.get(x.id));}
function monthsElapsed(a,b){if(b<=a)return 0;let x=dt(a),y=dt(b),n=(y.getUTCFullYear()-x.getUTCFullYear())*12+y.getUTCMonth()-x.getUTCMonth();if(addMonths(a,n)>b)n--;let t=addMonths(a,n),u=addMonths(a,n+1);return n+(b-t)/(u-t)}
// Bounded cache of exact month-anniversary boundaries, reused across candidate replays.
function elapsedCached(c,a,b){if(b<=a)return 0;let row=c.monthCache.get(a);if(!row){if(c.monthCache.size>=1024)c.monthCache.clear();row=[a];c.monthCache.set(a,row);}while(row[row.length-1]<=b)row.push(addMonths(a,row.length));let lo=0,hi=row.length-1;while(lo+1<hi){let mid=(lo+hi)>>1;if(row[mid]<=b)lo=mid;else hi=mid;}return lo+(b-row[lo])/(row[lo+1]-row[lo]);}
function UNIT_GROWTH(rate,payout,e){let r=rate/100,f=Math.floor(e/12),p=e-12*f;if(payout==='COMPOUND')return Math.pow(1+r,f)*(1+r*p/12);if(payout==='COMPOUND_QUARTERLY'){let q=Math.floor(e/3),rem=e-3*q;return Math.pow(1+r/4,q)*(1+r*rem/12);}if(payout==='ANNUAL')return 1+r*(p===0&&e>0?12:p)/12;return 1+r*e/12}
function FLOWS(p,principal,start,maturity,known=null){let e=monthsElapsed(start,maturity),payout=p.payout||'AT_END',annual=[];if(payout==='ANNUAL')for(let k=12;addMonths(start,k)<maturity;k+=12)annual.push({date:addMonths(start,k),amount:Math.round(principal*p.ratePercent/100)});return {final:known??Math.round(principal*UNIT_GROWTH(p.ratePercent||0,payout,e)),annual}}
function VALUE_AT(pos,d,before=false,c=null){if(pos.unknown)return pos.bound||0;if(pos.knownPayoutNoStart)return Math.max(pos.principal,pos.final,pos.bound||0);if(d<pos.start)return pos.principal;let e=c?elapsedCached(c,pos.start,Math.min(d,pos.maturity)):monthsElapsed(pos.start,Math.min(d,pos.maturity)),r=pos.rate/100;if(d>=pos.maturity)return pos.final;if(pos.payout==='ANNUAL'){let rem=e%12;if(before&&e>0&&Math.abs(rem)<1e-8)rem=12;return Math.max(0,Math.ceil(pos.principal*(1+r*rem/12)))}return Math.max(0,Math.ceil(pos.principal*UNIT_GROWTH(pos.rate,pos.payout,e)))}
function INIT_STATE(c,cal){let known=[],unknown=[];for(let d of c.deposits){let maturity=D(d.maturityDate),start=d.startDate?D(d.startDate):c.snap,principal=d.principal==null?null:C(d.principal),knownFinal=d.maturityValue==null?null:C(d.maturityValue),f=FLOWS(d,principal??knownFinal??0,start,maturity,knownFinal);if(d.interimFlows)f.annual=d.interimFlows.map(x=>({date:D(x.date),amount:C(x.amount)}));let local=delay(maturity,d.processingDays??0,d.dayConvention||c.bankMap[d.bankId].dayConvention),dest=d.destinationAccountId||(c.bankMap[d.bankId].referenceBankId?c.bankMap[d.bankId].referenceBankId+'-cash':'bank0-cash'),source=d.bankId+'-cash',arr=route(c,source,dest,local,d.transferDays??null);let pos={id:d.id,name:d.name||'Existing deposit',bank:d.bankId,principal:principal??f.final,rate:d.ratePercent??0,payout:d.payout||'AT_END',start,maturity,local,arr,dest,transferDays:d.transferDays??null,final:f.final,annual:f.annual,unknown:principal==null,knownPayoutNoStart:principal!=null&&!d.startDate,bound:d.exposureBound==null?null:C(d.exposureBound)};known.push(pos);if(pos.unknown)unknown.push(pos.name+(pos.bound==null?' — unknown exposure; new placements at constrained bank/group blocked':' — supplied exposure bound used'));}return {known,unknown}}
function ROUTE(c,from,product,date){let dest=product.bankId+'-cash',arrival=route(c,from,dest,date,product.fundingDays??null,'last'),open=delay(arrival,product.openingDays??0,product.dayConvention||c.bankMap[product.bankId].dayConvention),maturity=addMonths(open,product.termMonths),local=delay(maturity,product.processingDays??0,product.dayConvention||c.bankMap[product.bankId].dayConvention);if(product.availableFrom&&open<D(product.availableFrom)||product.availableUntil&&open>D(product.availableUntil))return null;return {from,product:c.rateCalendar?{...product,ratePercent:scheduledRate(c,product,open)}:product,date,arrival,open,maturity,local}}
function chainRoute(c,from,products,date,dest='bank0-cash',scheduled=false){let legs=[],account=from,d=scheduled&&date>=c.start?date:batchDate(Math.max(c.start,date));if(dt(d).getUTCDay()!==4)return null;date=d;for(let [i,p] of products.entries()){let l=ROUTE(c,account,p,d);if(!l)return null;let local=p.bankId+'-cash',ref=c.bankMap[p.bankId].referenceBankId;let releaseAccount=ref?ref+'-cash':local;let releaseArrival=route(c,local,releaseAccount,l.local,p.transferDays??null);l.releaseAccount=releaseAccount;l.releaseArrival=releaseArrival;legs.push(l);d=batchDate(releaseArrival);account=releaseAccount;}let last=legs.at(-1),local=last.product.bankId+'-cash',arrival=last.releaseAccount===local?route(c,local,dest,last.local,last.product.transferDays??null):route(c,last.releaseAccount,dest,last.releaseArrival);return {from,legs,date,arrival,dest}}
function CHAIN_GROWTH(chain){return chain.legs.reduce((g,l)=>g*UNIT_GROWTH(l.product.ratePercent,l.product.payout||'AT_END',l.product.termMonths),1)}
function makeChain(chain,x,id,target){let legs=[],amount=x;for(let l of chain.legs){let p=l.product,f=FLOWS(p,amount,l.open,l.maturity);let inc=p.increment?C(p.increment):1;if(amount<Math.max(1,C(p.minDeposit??0))||p.maxDeposit!=null&&amount>C(p.maxDeposit)||amount%inc!==0)return null;legs.push({...l,id:id+'-'+legs.length,name:p.name||p.id,bank:p.bankId,principal:amount,rate:p.ratePercent,payout:p.payout||'AT_END',start:l.open,final:f.final,annual:f.annual});amount=f.final;}return {kind:'chain',id,date:chain.date,from:chain.from,amount:x,legs,arrival:chain.arrival,dest:chain.dest,final:amount,target:target.id,targetDate:target.date}}
function minimumPostedPrincipal(chain,remaining,g){let lo=0,hi=Math.max(1,Math.ceil(remaining/g)+chain.legs.length+2);const factors=chain.legs.map(l=>UNIT_GROWTH(l.product.ratePercent,l.product.payout||'AT_END',monthsElapsed(l.open,l.maturity)));const posted=x=>{for(let factor of factors)x=Math.round(x*factor);return x};while(posted(hi)<remaining)hi*=2;while(lo<hi){let mid=lo+Math.floor((hi-lo)/2);if(posted(mid)>=remaining)hi=mid;else lo=mid+1}return lo}
// Reverse solve to the uncovered payout plus one cent, with an exact-funding fallback.
function SOLVE(chain,remaining,bucket){let low=1,high=bucket,g=1;for(let l of chain.legs){let p=l.product;low=Math.max(low,Math.ceil((Math.max(1,C(p.minDeposit??0))-.49)/g));if(p.maxDeposit!=null)high=Math.min(high,Math.floor((C(p.maxDeposit)+.49)/g));g*=UNIT_GROWTH(p.ratePercent,p.payout||'AT_END',p.termMonths)}if(high<low||g<=0)return [];let inc=chain.legs[0].product.increment?C(chain.legs[0].product.increment):1,w=minimumPostedPrincipal(chain,remaining+1,g),exact=minimumPostedPrincipal(chain,remaining,g),ceil=x=>Math.ceil(x/inc)*inc,floor=x=>Math.floor(x/inc)*inc;let opts=[ceil(Math.max(low,Math.min(high,w))),ceil(Math.max(low,Math.min(high,exact))),floor(high),ceil(low),floor(Math.max(low,Math.min(high,w))),floor(high/2)];let out=[];for(let x of opts){for(let j=0;j<3;j++){let v=x+j*inc;if(v>=low&&v<=high&&!out.includes(v)&&makeChain(chain,v,'check',{id:'x',date:0}))out.push(v)}}return out.slice(0,5)}
function gate(c,from,d){let o=c.savingsMap[from];if(!o)return d;let a=c.bankMap[o.bankId];d=delay(d,o.withdrawalDays??0,o.dayConvention||a.dayConvention);if(o.access==='WEEKLY'){let anchor=D(o.nextAccessDate);d=anchor+Math.max(0,Math.ceil((d-anchor)/7))*7;}return d;}
// All candidate replays consume one shared work budget. A full, independent
// output replay is reserved; a search stop never changes a monetary constraint.
const BUDGET_STOP=Object.freeze({budgetStop:true});
function precisionForVolume(cents){return Math.max(1,Math.min(100,Math.floor(cents/3000)));}
function replayCharge(c){const w=c.work;if(!w)return;const days=c.end-c.snap+1;if(!w.verifying&&(w.days+days>w.limit||w.days+days>w.phaseLimit))throw BUDGET_STOP;w.days+=days;w.replays++;w.stages[w.stage]??={days:0,replays:0};w.stages[w.stage].days+=days;w.stages[w.stage].replays++;}
function setPhase(c,name,notify,days=Infinity,percent=30){const w=c.work;w.stage=name;w.phaseLimit=Math.min(w.limit,w.days+days);notify({stage:name,percent,processed:w.days,total:w.limit,unit:'ledger-day work units'});}
function boundedPhase(c,name,notify,days,percent,incumbent,fn){setPhase(c,name,notify,days,percent);try{return fn();}catch(e){if(e!==BUDGET_STOP)throw e;c.work.stops.push(name);return incumbent;}}
function REPLAY(c,cal,initial,actions=[],reference=null,detail=false,progress=null,shortages=null,captureCaps=false){
 replayCharge(c);
 let cash=Object.fromEntries(Object.entries(c.accounts).map(([k,a])=>[k,a.opening])), keys=Object.keys(cash), snapshots=Object.fromEntries(keys.map(k=>[k,new Float64Array(c.end-c.snap+1)])), exposure={}, capKeys=[...c.banks.filter(b=>b.cap!=null).map(b=>b.id),...Object.keys(c.groupCaps).map(g=>'group:'+g)];for(let k of capKeys)exposure[k]=new Float64Array(c.end-c.snap+1);const capDefs=capKeys.map(k=>({k,members:k.startsWith('group:')?c.banks.filter(b=>b.groupId===k.slice(6)).map(b=>b.id):[k],cap:C(k.startsWith('group:')?c.groupCaps[k.slice(6)]:c.bankMap[k].cap)}));
 const closingExposure=captureCaps?Object.fromEntries(capKeys.map(k=>[k,new Float64Array(c.end-c.snap+1)])):null,closingCash=captureCaps?Object.fromEntries(keys.map(k=>[k,new Float64Array(c.end-c.snap+1)])):null;
 let fundingChecks=[],checkpointMap=new Map();for(let t of cal.req){if(t.fundingDate==null||t.fundingDate<c.snap||t.fundingDate>c.end)continue;let list=checkpointMap.get(t.fundingDate)||[];list.push(t);checkpointMap.set(t.fundingDate,list);}
 let bucketSeq=0,bucketLots=Object.fromEntries(keys.map(k=>[k,[]])),bucketHistory=[],bucketUses={};
 function newBucket(account,date,amount,origin,sourcePositionId=null){if(!amount)return;let b={id:'bucket-'+(++bucketSeq),account,date,origin,initial:amount,remaining:amount,...(sourcePositionId?{sourcePositionId}:{})};bucketLots[account].push(b);bucketHistory.push(b);}
 for(let k of keys)newBucket(k,c.snap,cash[k],'Opening cash');
 let savingsState=Object.fromEntries(Object.values(c.savingsMap).map(o=>[o.id,{accrued:0,credited:0,next:D(o.nextCreditDate),seq:0}])),savingsWithdrawals=[];let events=new Map(), debits=new Map(), starts=new Map(), positions=new Map(initial.known.map(p=>[p.id,p])), pending=new Map(), ledger=[], obligations=[], monthly=[], capFlags=new Map(), errors=[], capViolations=[], inTransit=0, accrued=0, interest=0, external=0, spent=0, opening=Object.values(cash).reduce((a,b)=>a+b,0)+initial.known.reduce((a,p)=>a+p.principal,0), lastCredit=0, openingSnapshot=null, cashAtPlanning=null, monthEnd=new Map(), current=c.snap,reserveDailyGaps=c.reserve?new Float64Array(c.end-c.snap+1):null,reserveDailyDeficit=0,reserveDaysBelow=0,reserveDaysOutsideTolerance=0,reserveWorstDeficit=0;
 const sumCash=()=>Object.values(cash).reduce((a,b)=>a+b,0), locked=()=>[...positions.values()].reduce((a,p)=>a+p.principal,0), log=(date,type,name,amount=0,from='',to='',extra={})=>{if(detail)ledger.push({date:ISO(date),type,name,amount,from,to,...extra,lockedTotal:locked()})}, add=(map,d,e)=>{if(d<c.snap)return;if(!map.has(d))map.set(d,[]);map.get(d).push(e)}, post=(a,x,origin='Cash credit',sourcePositionId=null,preferred=null)=>{cash[a]+=x;if(!Number.isSafeInteger(cash[a])||cash[a]<0)errors.push('Invalid cash posting '+a+' '+ISO(current));if(x>0)newBucket(a,current,x,origin,sourcePositionId);let used=[];if(x<0){let left=-x;for(let b of (preferred?bucketLots[a].slice().sort((x,y)=>Number(preferred.has(y.sourcePositionId))-Number(preferred.has(x.sourcePositionId))):bucketLots[a])){if(!left)break;let take=Math.min(left,b.remaining);if(take){b.remaining-=take;left-=take;used.push({id:b.id,account:a,date:b.date,origin:b.origin,amount:take,...(b.sourcePositionId?{sourcePositionId:b.sourcePositionId}:{})});}}if(left)errors.push('Bucket overdraft '+a+' '+ISO(current));}return used;}, incoming=(date,account,x,name,type='receipt',sourcePositionId=null)=>{if(x<0){errors.push('Negative receipt');return}if(date===current){post(account,x,name,sourcePositionId);log(date,type,name,x,'',account)}else add(events,date,{type:'cash',account,amount:x,name,kind:type,sourcePositionId})};
 function transit(date,arr,amount,from,to,name,callback,maturityPayout=false,fundingPlacementId=null,directActionId=null){if(arr<date){errors.push('Invalid transit date');return}let path=bankPath(c,from,to),via=path.slice(1,-1);log(date,'transfer departure',name+(via.length?' via '+via.map(b=>c.bankMap[b].name).join(' → '):''),amount,from,to,{arrival:ISO(arr),maturityPayout,via,...(fundingPlacementId?{fundingPlacementId}:{}),...(directActionId?{directActionId}:{})});if(arr===date){log(date,'transfer settlement',name,amount,from,to);callback(date)}else {inTransit+=amount;add(events,arr,{type:'transit',amount,from,to,name,callback});}}
 function payAnnual(p,d,amount,existing){interest+=amount;let a=p.bank+'-cash',name=p.name+' — interim interest';let dest=existing?p.dest:(p.releaseAccount||a);if(dest!==a){let arr=route(c,a,dest,d,p.transferDays??p.product?.transferDays??null);transit(d,arr,amount,a,dest,name,dd=>incoming(dd,dest,amount,name,'interest_paid_out'));}else incoming(d,a,amount,name,'interest_paid_out');}
 function existingRelease(p,d){if(!positions.delete(p.id)){errors.push('Duplicate maturity '+p.id);return}interest+=p.final-p.principal;log(d,'local maturity available',p.name,p.final,p.bank,p.dest,{maturity:ISO(p.maturity),arrival:ISO(p.arr)});let from=p.bank+'-cash';if(p.dest===from)incoming(d,p.dest,p.final,p.name);else transit(d,p.arr,p.final,from,p.dest,p.name,dd=>incoming(dd,p.dest,p.final,p.name),true);}
 function openLeg(action,i,date){let l=action.legs[i];if(!l){errors.push('Missing chain leg');return}let src=l.from||action.from, dst=l.bank+'-cash', fundingDate=i===0?gate(c,src,action.date):l.date;
  const arrive=dd=>{pending.set(l.id,{bank:l.bank,amount:l.principal});if(l.start===dd)open(dd);else add(events,l.start,{type:'call',callback:open});};
  const open=dd=>{pending.delete(l.id);positions.set(l.id,l);log(dd,i?'reinvest':'placements',l.name,l.principal,src,dst,{id:l.id,actionId:action.id,legIndex:i,maturity:ISO(l.maturity),available:ISO(l.local),held_for:ISO(action.targetDate),held_amount:action.final,productId:l.product.id,termMonths:l.product.termMonths,rate:l.rate,placementDate:ISO(l.date)});for(let f of l.annual)add(events,f.date,{type:'call',callback:d=>payAnnual(l,d,f.amount,false)});add(events,l.maturity,{type:'call',callback:d=>log(d,'contract maturity',l.name,l.final,dst)});add(events,l.local,{type:'call',callback:d=>{if(!positions.delete(l.id)){errors.push('Missing position '+l.id);return}interest+=l.final-l.principal;let release=l.releaseAccount||dst,releaseDate=l.releaseArrival??d,next=action.legs[i+1],payoutDest=release===dst?(next?next.bank+'-cash':action.dest):release;
 log(d,'local maturity available',l.name,l.final,dst,payoutDest,{held_for:ISO(action.targetDate),positionId:l.id,productId:l.product.id,nextPlacementId:next?.id??null,arrival:ISO(release!==dst?releaseDate:next?next.arrival:action.arrival)});
 const onward=dd=>{if(next){if(next.date===dd)openLeg(action,i+1,dd);else if(next.date>dd){pending.set(next.id,{bank:c.accounts[release].bankId,amount:l.final});log(dd,'held for weekly placement',next.name,l.final,release,release,{available:ISO(next.date)});add(events,next.date,{type:'call',callback:date=>{pending.delete(next.id);openLeg(action,i+1,date);}});}else errors.push('Reinvestment before reference settlement');}
 else if(release===action.dest)incoming(dd,action.dest,l.final,l.name+' — chain settlement','receipt',l.id);else transit(dd,action.arrival,l.final,release,action.dest,l.name+' — chain payout',date=>incoming(date,action.dest,l.final,l.name+' — chain settlement','receipt',l.id),release===dst);};
 if(release===dst)onward(d);else transit(d,releaseDate,l.final,dst,release,l.name+' — reference payout',onward,true);}});};
  if(src===dst&&l.arrival===date)arrive(date);else transit(date,l.arrival,l.principal,src,dst,l.name+' — funding',arrive,i>0&&action.legs[i-1].releaseAccount===action.legs[i-1].bank+'-cash',l.id);
 }
 for(let p of initial.known){for(let f of p.annual)if(f.date>=c.snap)add(events,f.date,{type:'call',callback:d=>payAnnual(p,d,f.amount,true)});add(events,p.maturity,{type:'call',callback:d=>log(d,'contract maturity',p.name,p.final,p.bank)});add(events,p.local,{type:'call',callback:d=>existingRelease(p,d)});}
 for(let e of cal.credits)add(events,e.date,{type:'external',e});for(let r of cal.req)add(debits,r.date,r);let targetPositions=new Map();for(let a of actions)if(a.kind==='chain'){let ts=a.targets?.map(t=>t.id)||[a.target];for(let id of ts){if(!targetPositions.has(id))targetPositions.set(id,new Set());targetPositions.get(id).add(a.legs.at(-1).id);}}for(let a of actions){let d=gate(c,a.from,a.date);if(d<c.snap||d>c.end||a.kind==='chain'&&a.date<c.start){errors.push('Action outside valid planning dates');continue}add(starts,d,a);}
 // A reserve checkpoint observes cash; it never posts a debit or consumes a bucket.
 const reserveBalance=()=>c.reserveAccounts.reduce((n,id)=>n+cash[id],0);
 function checkReserve(d,kind,id){if(!c.reserve||d<c.start)return;let balance=reserveBalance(),gap=Math.max(0,c.reserve-balance);obligations.push({id:'reserve-'+id,date:d,account:c.reserveDestination,cashBalance:cash['bank0-cash'],savingsBalance:balance-cash['bank0-cash'],name:'Bank0 reserve — '+kind,reserve:true,amount:c.reserve,before:balance,paid:Math.min(balance,c.reserve),gap,after:balance,tolerated:gap>0&&gap<=c.reserveTol});}
 function runEvents(d){let q=events.get(d)||[];for(let i=0;i<q.length;i++){let e=q[i];if(e.type==='external'){external+=e.e.amount;incoming(d,e.e.account,e.e.amount,e.e.name,'external income')}else if(e.type==='cash')incoming(d,e.account,e.amount,e.name,e.kind,e.sourcePositionId);else if(e.type==='transit'){inTransit-=e.amount;log(d,'transfer settlement',e.name,e.amount,e.from,e.to);e.callback(d)}else e.callback(d);}events.delete(d)}
 function direct(a,d){if(cash[a.from]<a.amount){if(shortages)shortages.push({id:a.id,missing:a.amount-cash[a.from],date:d});errors.push('Transfer exceeds settled cash: '+a.from+' '+ISO(d));return}bucketUses[a.id]=post(a.from,-a.amount);if(c.savingsMap[a.from])savingsWithdrawals.push({id:a.id,account:a.from,date:d,remaining:cash[a.from]});let arr=route(c,a.from,a.to,a.date,a.transferDays??null);transit(d,arr,a.amount,a.from,a.to,'Cash for '+ISO(a.targetDate),dd=>incoming(dd,a.to,a.amount,'Cash for '+ISO(a.targetDate),c.savingsMap[a.from]?'from_overnight':c.savingsMap[a.to]?'to_overnight':'to_bank0'),false,null,a.id);}
 function creditOvernight(d){for(let [id,o] of savingEntries){let st=savingsState[id];if(d!==st.next)continue;let x=Math.round(st.accrued);st.accrued-=x;st.credited+=x;interest+=x;lastCredit+=x;if(x)post(id,x,'Savings interest credit');log(d,'interest_paid_out',o.name+' — interest credit',x,'',id);st.next=addMonths(D(o.nextCreditDate),++st.seq*o.creditMonths);}accrued=Object.values(savingsState).reduce((n,x)=>n+x.accrued,0);}
 const bankScratch=Object.fromEntries(c.banks.map(b=>[b.id,0])),bankIds=Object.keys(bankScratch),savingEntries=Object.entries(c.savingsMap);function checkCaps(d,phase){if(!capKeys.length)return;let bank=bankScratch;for(let id of bankIds)bank[id]=0;for(let a of keys)bank[c.accounts[a].bankId]+=cash[a];for(let [id,o] of savingEntries)bank[o.bankId]+=Math.max(0,Math.ceil(savingsState[id].accrued));for(let p of positions.values())bank[p.bank]+=VALUE_AT(p,d,phase==='before',c);for(let p of pending.values())bank[p.bank]+=p.amount;for(let {k,members,cap} of capDefs){let val=members.reduce((n,id)=>n+bank[id],0);let idx=d-c.snap;if(captureCaps&&phase==='closing')closingExposure[k][idx]=val;exposure[k][idx]=Math.max(exposure[k][idx],val);if(val>cap){let f=capFlags.get(k)||{id:k,first:ISO(d),max:0,cap};f.max=Math.max(f.max,val);capFlags.set(k,f);if(k!=='bank0'&&reference&&val>Math.max(cap,reference.exposure[k]?.[idx]||0)&&!capViolations.length)capViolations.push(k+' '+ISO(d));}}}
 for(let d=c.snap;d<=c.end;d++){if(progress&&((d-c.snap)%64===0||d===c.end))progress(d-c.snap,c.end-c.snap+1,ISO(d));current=d;if(d===c.start){cashAtPlanning={...cash};openingSnapshot={cash:sumCash(),locked:locked(),transit:inTransit};}checkCaps(d,'before');let acts=starts.get(d)||[];if(c.sameDayBeforeCutoff){creditOvernight(d);runEvents(d);for(let a of acts.filter(x=>x.kind==='direct'))direct(a,d);checkCaps(d,'before');}
  for(let r of debits.get(d)||[]){let before=cash[r.account],paid=Math.min(before,r.amount);bucketUses[r.id]=post(r.account,-paid,'Withdrawal',null,targetPositions.get(r.id));spent+=paid;let o={...r,before,paid,gap:r.amount-paid,after:cash[r.account],bank0ReserveAfter:reserveBalance()};obligations.push(o);if(r.month!=null)monthly.push(o);log(d,r.month!=null?'withdrawal':'mandatory payment',r.name,paid,r.account,'',{required:r.amount,uncovered:o.gap});if(r.account==='bank0-cash')checkReserve(d,r.month!=null?'after withdrawal':'after mandatory payment',r.id);}
  if(!c.sameDayBeforeCutoff){creditOvernight(d);runEvents(d)}
  for(let a of keys)snapshots[a][d-c.snap]=cash[a];
  for(let a of acts.filter(x=>x.kind==='chain')){if(cash[a.from]<a.amount){if(shortages)shortages.push({id:a.id,missing:a.amount-cash[a.from],date:d});errors.push('Placement exceeds settled cash: '+a.from+' '+ISO(d));continue}bucketUses[a.id]=post(a.from,-a.amount);if(dt(a.date).getUTCDay()!==4)errors.push('Placement instruction outside Thursday slot: '+a.id);if(bucketUses[a.id].some(b=>b.date>receiptCutoff(a.date)))errors.push('Placement uses cash settled after weekly receipt cutoff: '+a.id+' '+ISO(a.date));openLeg(a,0,d);checkCaps(d,'after');}
  if(!c.sameDayBeforeCutoff)for(let a of acts.filter(x=>x.kind==='direct'))direct(a,d);
  for(let [id,o] of savingEntries)savingsState[id].accrued+=cash[id]*(c.rateCalendar?scheduledRate(c,o,d):o.ratePercent)/100/(o.dayCount==='ACT_ACT'?(new Date(Date.UTC(dt(d).getUTCFullYear(),1,29)).getUTCMonth()===1?366:365):365);accrued=Object.values(savingsState).reduce((n,x)=>n+x.accrued,0);
  checkCaps(d,'closing');for(let t of checkpointMap.get(d)||[]){let available=cash[t.account],required=t.fundingRequired??t.amount;fundingChecks.push({id:t.id,date:d,withdrawalDate:t.date,amount:t.amount,required,available,gap:Math.max(0,required-available)});}if(captureCaps)for(let a of keys)closingCash[a][d-c.snap]=cash[a];if(c.reserve&&d>=c.start){let gap=Math.max(0,c.reserve-reserveBalance());reserveDailyGaps[d-c.snap]=gap;reserveDailyDeficit+=gap;reserveWorstDeficit=Math.max(reserveWorstDeficit,gap);if(gap>0)reserveDaysBelow++;if(gap>c.reserveTol)reserveDaysOutsideTolerance++;if(d===c.start&&dt(d+1).getUTCDate()!==1)checkReserve(d,'planning start','start');}if(d===c.end||dt(d+1).getUTCDate()===1){checkReserve(d,'month end','end-'+ISO(d));monthEnd.set(ISO(d).slice(0,7),{...(c.comparisonAudit?{realizedInterest:interest,spent,external}:{}),cash:cash['bank0-cash'],bank0ReserveBalance:reserveBalance(),bank0EligibleSavings:reserveBalance()-cash['bank0-cash'],overnight:Object.keys(c.savingsMap).reduce((n,id)=>n+cash[id],0),allCash:sumCash(),locked:locked(),lockedValue:[...positions.values()].reduce((s,p)=>s+VALUE_AT(p,d,false,c),0),pending:[...pending.values()].reduce((s,p)=>s+p.amount,0),transit:inTransit,credited:lastCredit,accrued:Math.round(accrued),exposure:Object.fromEntries(capKeys.map(k=>[k,exposure[k][d-c.snap]]))});}
 }
 for(let k of keys)if(bucketLots[k].reduce((n,b)=>n+b.remaining,0)!==cash[k])errors.push('Bucket reconciliation mismatch '+k);
 let heldPending=[...pending.values()].reduce((s,p)=>s+p.amount,0), ending=sumCash()+locked()+inTransit+heldPending, reconciliation=opening+interest+external-spent-ending;if(reconciliation!==0)errors.push('Cash/principal conservation difference: '+reconciliation+' cents');if(inTransit<0)errors.push('Negative in-transit balance');let runway=0;while(runway<monthly.length&&monthly[runway].gap<=c.tol)runway++;let firstGap=monthly.find(x=>x.gap>c.tol),gaps=obligations.filter(x=>!x.reserve&&x.gap>c.tol),reserveChecks=obligations.filter(x=>x.reserve),reserveGaps=reserveChecks.filter(x=>x.gap>0),reserveOutside=reserveGaps.filter(x=>x.gap>c.reserveTol),reserveTotal=reserveGaps.reduce((s,x)=>s+x.gap,0),totalGap=gaps.reduce((s,x)=>s+x.gap,0),priorGap=gaps.find(x=>x.date<c.start),beforeFirst=firstGap?.gap||0;return {actions,fundingChecks,fundingGap:fundingChecks.reduce((n,x)=>n+x.gap,0),bucketHistory,bucketUses,savingsWithdrawals,savingsState,errors,capViolations,capFlags:[...capFlags.values()],snapshots,exposure,closingExposure,closingCash,obligations,monthly,runway,firstGap,gaps,totalGap,beforeFirst,priorGap,reserveChecks,reserveGaps,reserveOutside,reserveTotal,reserveDailyGaps,reserveDailyDeficit,reserveDaysBelow,reserveDaysOutsideTolerance,reserveWorstDeficit,ledger,monthEnd,opening,openingSnapshot,cashAtPlanning,ending,interest,external,spent,reconciliation,cash,locked:locked(),lockedValue:[...positions.values()].reduce((s,p)=>s+VALUE_AT(p,c.end,false,c),0),pending:heldPending,inTransit,accrued:Math.round(accrued),lastCredit};
}
function COMPARE_PLANS(a,b){if(a.errors.length)return -1;if(b.errors.length)return 1;return a.runway-b.runway||b.beforeFirst-a.beforeFirst||b.totalGap-a.totalGap||b.gaps.length-a.gaps.length||(b.fundingGap||0)-(a.fundingGap||0)||b.reserveTotal-a.reserveTotal||b.reserveDailyDeficit-a.reserveDailyDeficit||b.reserveWorstDeficit-a.reserveWorstDeficit||(a.ending+a.accrued)-(b.ending+b.accrued)||b.actions.length-a.actions.length}
function protects(a,b,target){let prev=new Map(b.obligations.map(x=>[x.id,x.gap]));return a.obligations.every(x=>x.date>target.date||x.id===target.id||(!target.reserve&&x.reserve)||x.gap<=(prev.get(x.id)??0));}
function FUNDING_ORDER(c,target){
 const cash=Object.keys(c.accounts).filter(a=>!c.savingsMap[a]&&a!==target.account);
 const savings=Object.keys(c.savingsMap).filter(a=>a!==target.account).sort((a,b)=>c.savingsMap[a].ratePercent-c.savingsMap[b].ratePercent||a.localeCompare(b));
 if(target.reserve)return [...cash,...savings].filter(a=>!c.reserveAccounts.includes(a)).map(a=>({a,protect:false}));
 return [...cash.map(a=>({a,protect:c.reserveAccounts.includes(a)})),...savings.map(a=>({a,protect:c.reserveAccounts.includes(a)})),...[...cash,...savings].filter(a=>c.reserveAccounts.includes(a)).map(a=>({a,protect:false}))];
}
function DIRECT_CASH_FALLBACK(c,cal,init,plan,limit=500,progress=null){let attempts=0,cur=plan,seq=0,processed=0,total=plan.obligations.length;for(let r of cur.obligations){let target=r;if(progress)progress(processed,total,attempts,ISO(target.date));let order=FUNDING_ORDER(c,target);for(let {a,protect} of order){if(a===target.account)continue;let g=cur.obligations.find(x=>x.id===target.id)?.gap||0;if(g<=(target.reserve?0:c.tol))break;let date=latestDispatch(c,a,target.account,target.date);if(date==null||target.reserve&&date<c.start)continue;let debit=gate(c,a,date),avail=cur.snapshots[a][debit-c.snap]||0;if(c.sameDayBeforeCutoff&&debit===target.date){ // snapshots are after debit; source is distinct
 avail=cur.snapshots[a][debit-c.snap]||0;}
 if(protect){let pool=c.reserveAccounts.reduce((n,id)=>n+(cur.snapshots[id][debit-c.snap]||0),0);avail=Math.min(avail,Math.max(0,pool-c.reserve));}if(avail<=0)continue;let amount=Math.min(avail,g);for(let tries=0;tries<3&&amount>0&&attempts<limit;tries++,amount=Math.floor(amount/2)){let action={id:'direct-'+target.id+'-'+a+'-'+cur.actions.length+'-'+seq++,kind:'direct',date,from:a,to:target.account,amount,targetDate:target.date,target:target.id},test=REPLAY(c,cal,init,[...cur.actions,action],cur);attempts++;if(progress)progress(processed,total,attempts,ISO(target.date));let gap=test.obligations.find(x=>x.id===target.id)?.gap??g;if(!test.errors.length&&gap<g&&protects(test,cur,target)&&(!target.reserve||test.obligations.every((x,i)=>x.reserve||x.gap<=cur.obligations[i].gap)&&test.reserveTotal<cur.reserveTotal)){let checked=test;if(!checked.capViolations.length){cur=checked;break}}}}processed++;if(progress)progress(processed,total,attempts,ISO(target.date));if(attempts>=limit)break;}return {plan:cur,attempts,limited:attempts>=limit}}
function unknownBlocked(c,init,chain){for(let l of chain.legs){let b=c.bankMap[l.product.bankId];for(let p of init.known){if(!p.unknown||p.bound!=null||p.local<=l.arrival)continue;let other=c.bankMap[p.bank];if(p.bank===b.id&&b.cap!=null||b.groupId&&b.groupId===other.groupId&&c.groupCaps[b.groupId]!=null)return true}}return false}
function MIN_FIXED_DEPOSIT(c){return c.products.length?Math.min(...c.products.map(p=>Math.max(1,C(p.minDeposit??0)))):Infinity}
function SWEEP_SMALL_BUCKETS(c,plan){return Object.entries(plan.cash).filter(([a,x])=>x>0&&x<MIN_FIXED_DEPOSIT(c)).map(([account,amount])=>({account,amount,tag:'small accessible residual (not physically swept)'}))}
function PROMOTE_OVERNIGHT(c,plan){return c.overnight?.enabled?{account:'overnight',amount:plan.cash.overnight,tag:'eligible only through access route'}:null}
// Dated FIFO buckets: reserve mandatory requirements chronologically, use the
// actual settled lot assigned to each cash reservation, and dispatch placements
// as soon as the originating cash is available. The cash-only baseline is the
// safety benchmark; it is not a permanent reservation of uninvestable cash.
// Cap relief is a separate cash-allocation objective, even when every withdrawal is funded.
function CAP_DEFS(c){return [...c.banks.filter(b=>b.cap!=null).map(b=>({id:b.id,members:[b.id],cap:C(b.cap)})),...Object.entries(c.groupCaps).map(([g,cap])=>({id:'group:'+g,members:c.banks.filter(b=>b.groupId===g).map(b=>b.id),cap:C(cap)}))];}
function CAP_SUMMARY(c,r){return CAP_DEFS(c).map(k=>{let xs=r.closingExposure?.[k.id];if(!xs)return null;let first=null,last=null,days=0,peak=0;for(let i=0;i<xs.length;i++){let x=Math.max(0,xs[i]-k.cap);if(x){first??=ISO(c.snap+i);last=ISO(c.snap+i);days++;peak=Math.max(peak,x);}}return {id:k.id,cap:k.cap,first,last,days,peakExcess:peak,endingExcess:Math.max(0,xs.at(-1)-k.cap)};}).filter(x=>x&&x.days);}
function CAP_RELIEF(c,cal,init,incumbent,notify=()=>{}){
 if(!incumbent.capFlags.length)return {plan:incumbent,attempts:0,accepted:0,amount:0};
 let best=REPLAY(c,cal,init,incumbent.actions,null,false,null,null,true),attempts=0,accepted=0,amount=0;const defs=CAP_DEFS(c),limit=Math.min(16,Math.max(4,Math.ceil(c.searchBudget/8))),seen=new Set();
 const score=r=>defs.reduce((n,k)=>n+r.closingExposure[k.id].reduce((z,x)=>z+Math.max(0,x-k.cap),0),0);
 const safe=(r,old)=>!r.errors.length&&!r.capViolations.length&&mergePreserves(c,old,r,0,true)&&COMPARE_PLANS(r,old)>=0&&score(r)<score(old);
 // Revisit each date after a successful transfer. A later receipt can create a new opportunity.
 for(let d=c.snap;d<=c.end&&attempts<limit;d++){
  let i=d-c.snap,over=defs.filter(k=>best.closingExposure[k.id][i]>k.cap);if(!over.length)continue;
  let sources=Object.keys(c.accounts).filter(a=>over.some(k=>k.members.includes(c.accounts[a].bankId))&&best.closingCash[a][i]>0);
  for(let from of sources){if(attempts>=limit)break;let src=c.accounts[from].bankId;
   let destinations=c.banks.filter(b=>b.id!==src).map(b=>b.id+'-cash');
   for(let to of destinations){if(attempts>=limit)break;let dst=c.accounts[to].bankId,day=gate(c,from,d),arrival=route(c,from,to,d);if(day>c.end||arrival>c.end)continue;
    let di=day-c.snap,ai=arrival-c.snap,relieved=defs.filter(k=>k.members.includes(src)&&!k.members.includes(dst));
    let excess=Math.max(0,...relieved.map(k=>best.closingExposure[k.id][di]-k.cap));if(!excess)continue;
    let bounds=defs.filter(k=>k.members.includes(dst)&&!k.members.includes(src));let room=Math.min(...bounds.map(k=>k.cap-best.closingExposure[k.id][ai]));
    // Unknown destination exposure is not spare capacity. Require an explicit bank or group limit.
    if(!bounds.length||init.known.some(p=>p.bank===dst&&p.unknown&&p.bound==null&&p.local>=arrival))continue;
    let avail=best.closingCash[from][di];if(c.reserveAccounts.includes(from))avail=Math.min(avail,Math.max(0,c.reserveAccounts.reduce((n,a)=>n+best.closingCash[a][di],0)-c.reserve));
    let x=Math.min(excess,room,avail);if(x<=0)continue;
    let key=[accepted,from,to,day,arrival,x].join('|');if(seen.has(key))continue;seen.add(key);let action={id:'cap-relief-'+(accepted+1)+'-'+attempts,kind:'direct',date:d,from,to,amount:x,targetDate:arrival,target:'cap-relief',capRelief:true};
    attempts++;let r=REPLAY(c,cal,init,[...best.actions,action],best,false,null,null,true);
    if(safe(r,best)){best=r;accepted++;amount+=x;}
    notify({stage:'Redistributing excess bank balances',percent:91,processed:attempts,total:limit,unit:'cap trials',runway:best.runway});
   }
  }
 }
 return {plan:best,attempts,accepted,amount,limited:attempts>=limit};
}

// v34: construct a ladder one actual funding target at a time. No future
// withdrawal is reserved before its turn. All accepted placements are replayed.
function ALLOCATE_BUCKETS(c,cal,init,baseline,notify=()=>{}){
 const paths=c.products.filter(p=>hasPositiveRate(c,p)).map(p=>[p]);
 for(let p of c.products)for(let q of c.products)if(hasPositiveRate(c,p)&&hasPositiveRate(c,q))paths.push([p,q]);
 const fixed=baseline.actions.filter(a=>a.capRelief),chosen=[],targets=cal.req,prefix=[],defs=CAP_DEFS(c),pathCache=new Map();
 function preparedPaths(from,date,to){let key=from+'|'+date+'|'+to,old=pathCache.get(key);if(old)return old;
  if(pathCache.size>=24)pathCache.delete(pathCache.keys().next().value);
  let out=paths.map(ps=>chainRoute(c,from,ps,date,to,true)).filter(p=>p&&CHAIN_GROWTH(p)>1);pathCache.set(key,out);return out;
 }
 const diag={algorithm:'FIFORev-weekly-slots',targetsVisited:0,targetsFunded:0,bucketTrials:0,bucketPlacements:0,rejectedCash:0,rejectedCap:0,rejectedLiquidity:0,primaryLimitReached:false,primaryAllocations:[],directAllocations:0};
 let attempts=0,accepted=0,seq=0,limited=false;
 const safety=Math.max(64,targets.length*24),quantum=c.work.quantum;
 function safe(old,r){
  if(r.errors.length){diag.rejectedCash++;return false;}
  if(r.capViolations.length){diag.rejectedCap++;(diag.capReasons??={})[r.capViolations[0]]=((diag.capReasons??={})[r.capViolations[0]]||0)+1;return false;}if(!checkpointPreserves(old,r)){diag.rejectedLiquidity++;return false;}
  let prior=new Map(old.obligations.map(x=>[x.id,x.gap]));
  if(r.obligations.some(x=>x.gap>Math.max(prior.get(x.id)||0,x.reserve?c.reserveTol:c.tol))){diag.rejectedLiquidity++;return false;}
  if(r.reserveDailyGaps&&old.reserveDailyGaps){for(let i=0;i<r.reserveDailyGaps.length;i++)if(r.reserveDailyGaps[i]>Math.max(old.reserveDailyGaps[i],c.reserveTol)){diag.rejectedLiquidity++;return false;}}
  return true;
 }
 for(let ti=0;ti<targets.length;ti++){
  let t=targets[ti];prefix.push(t);diag.targetsVisited++;if(c.work.days+(t.date-c.snap+1)*2>c.work.phaseLimit){limited=true;break;}let targetTrials=0,groupVisits=0;
  let sub={...c,end:t.date},calendar={req:prefix.slice(),credits:cal.credits};
  let actions=()=>[...fixed.filter(a=>gate(c,a.from,a.date)<=t.date),...chosen];
  let cur=REPLAY(sub,calendar,init,actions(),null,false,null,null,true);
  if(cur.errors.length){diag.primaryPrefixError=cur.errors.slice(0,5);limited=true;break;}
  let remaining=t.amount,ignored=new Set(),ownAllocated=0,trace={id:t.id,date:ISO(t.date),fundingDate:t.fundingDate==null?null:ISO(t.fundingDate),need:t.amount,placements:0,principal:0,assignedPayout:0,directCash:0,transfers:0};
  const targetRow=()=>cur.obligations.find(x=>x.id===t.id);
  const trial=a=>{if(attempts>=safety||c.work.days+(sub.end-sub.snap+1)*2>c.work.phaseLimit){limited=true;return null;}attempts++;targetTrials++;return REPLAY(sub,calendar,init,[...actions(),a],cur,false,null,null,true);};
  function groups(){
   // Only the current debit is added back; earlier spending stays committed.
   let used=new Map((cur.bucketUses[t.id]||[]).map(b=>[b.id,b.amount])),g=new Map();
   const reserved=new Set(chosen.filter(a=>a.kind==='chain'&&a.target===t.id).map(a=>a.legs.at(-1).id));
   for(let b of cur.bucketHistory){if(reserved.has(b.sourcePositionId))continue;let n=b.remaining+(used.get(b.id)||0);if(n<=0)continue;let date=batchDate(Math.max(c.start,b.date)),key=b.account+'|'+date;let x=g.get(key)||{key,from:b.account,date,origin:b.date,amount:0,ownUsed:0};x.amount+=n;x.ownUsed+=used.get(b.id)||0;x.origin=Math.min(x.origin,b.date);g.set(key,x);}
   return [...g.values()].sort((a,b)=>Number(!!c.savingsMap[a.from])-Number(!!c.savingsMap[b.from])||(c.savingsMap[a.from]&&c.savingsMap[b.from]?c.savingsMap[a.from].ratePercent-c.savingsMap[b.from].ratePercent:0)||a.origin-b.origin||a.date-b.date||(a.from===t.account?-1:b.from===t.account?1:a.from.localeCompare(b.from)));
  }
  while(remaining>0&&!limited&&paths.length&&t.date>=c.start&&targetTrials<12&&groupVisits++<12){
   let gs=groups(),g=gs.find(x=>!ignored.has(x.key));if(!g)break;ignored.add(g.key);
   const cutoff=fundingDeadline(c,t);let choices=[];
   if(g.date<=cutoff){
    // Roll over smaller old lots at this same account, never across banks.
    let available=gs.filter(x=>x.from===g.from&&x.date<=g.date).reduce((n,x)=>n+x.amount,0);
    const idx=gate(c,g.from,g.date)-c.snap;
    if(idx>=0&&idx<cur.closingCash[g.from].length){
     available=Math.min(available,cur.closingCash[g.from][idx],cur.closingCash[g.from][receiptCutoff(g.date)-c.snap]||0);
     for(let path of preparedPaths(g.from,g.date,t.account)){if(path.arrival>cutoff||unknownBlocked(c,init,path))continue;
      let high=available,mult=1,prev=g.from;
      for(let leg of path.legs){let p=leg.product,src=c.accounts[prev].bankId;
       for(let def of defs.filter(k=>k.id!=='bank0'&&k.members.includes(p.bankId))){let xs=cur.exposure[def.id];if(!def.members.includes(src)&&xs){let room=Math.max(0,def.cap-xs[leg.arrival-c.snap]);high=Math.min(high,Math.floor(room/mult));}}
       mult*=UNIT_GROWTH(p.ratePercent,p.payout||'AT_END',p.termMonths);prev=leg.releaseAccount;
      }
      let sizes=SOLVE(path,remaining,high);if(!sizes.length)continue;
      let candidates=sizes.map(x=>makeChain(path,x,'preview',t)).filter(Boolean);
      // Aim one cent above the uncovered target; the actual withdrawal is unchanged.
      candidates.sort((a,b)=>Math.min(remaining+1,b.final)-Math.min(remaining+1,a.final)||a.amount-b.amount);
      let a=candidates[0];if(!a||a.final<=a.amount||a.final<Math.min(remaining,Math.max(100,Math.ceil(t.amount/20))))continue;let slack=cutoff-path.arrival;
      choices.push({path,slack,band:slack<=c.maxSlackMonths*30.5?0:1,full:a.final>=remaining?0:1,buffered:a.final>=remaining+1?0:1,covered:Math.min(remaining,a.final),saved:Math.min(remaining,a.final)-a.amount,amount:a.amount,alternatives:candidates.slice(1).filter(v=>v.amount<a.amount&&v.final>v.amount&&v.final>=Math.min(remaining,Math.max(100,Math.ceil(t.amount/20)))&&(a.amount-v.amount>=quantum||v.final>=remaining&&a.final>=remaining+1&&v.final<remaining+1)).map(v=>v.amount)});
     }
    }
   }
   choices.sort((a,b)=>a.full-b.full||(a.full===0?a.buffered-b.buffered:0)||a.band-b.band||Math.floor(b.saved/quantum)-Math.floor(a.saved/quantum)||b.covered-a.covered||a.slack-b.slack||a.path.legs.length-b.path.legs.length||a.amount-b.amount);
   let committed=false;
   if(choices.length>8)diag.rankedCandidatesDeferred=(diag.rankedCandidatesDeferred||0)+choices.length-8;
   choices=choices.slice(0,4);
   for(let pass=0;pass<2&&!committed&&!limited;pass++)for(let q of choices){
    let sizes=pass===0?[q.amount]:q.alternatives.slice(0,1);
    for(let amount of sizes){if(targetTrials>=12)break;let a=makeChain(q.path,amount,'fifo-'+(++seq),t);if(!a)continue;let r=trial(a);diag.bucketTrials++;if(!r||!safe(cur,r))continue;
     let improvement=r.ending+r.accrued+r.spent-cur.ending-cur.accrued-cur.spent;
     if(improvement<=0)continue;
     if(improvement<quantum&&r.runway<=cur.runway&&r.totalGap>=cur.totalGap&&r.fundingGap>=cur.fundingGap)continue;
     let cover=Math.min(remaining,a.final);a.fundingPayoutTarget=cover;chosen.push(a);cur=r;remaining-=cover;trace.placements++;trace.principal+=a.amount;trace.assignedPayout+=cover;diag.bucketPlacements++;accepted++;committed=true;break;
    }if(committed||limited)break;
   }
   if(committed){continue;}
   if(g.from===t.account&&g.ownUsed){let n=Math.min(remaining,g.ownUsed,Math.max(0,(targetRow()?.paid||0)-ownAllocated));remaining-=n;ownAllocated+=n;trace.directCash+=n;}
  }
  // Direct funding must run even when no placement fits or optional budget is zero.
  function fund(target,checkpoint=false){
   const gapOf=r=>checkpoint?(r.fundingChecks.find(x=>x.id===target.id)?.gap||0):(r.obligations.find(x=>x.id===target.id)?.gap||0);
   let gap=gapOf(cur),tol=checkpoint?0:target.reserve?c.reserveTol:c.tol;
   if(gap<=tol)return;
   const order=FUNDING_ORDER(sub,target),age=a=>Math.min(Infinity,...cur.bucketHistory.filter(b=>b.account===a&&b.remaining>0).map(b=>b.date));
   const tier=q=>c.reserveAccounts.includes(q.a)&&!q.protect?3:c.savingsMap[q.a]?2:0;
   order.sort((a,b)=>tier(a)-tier(b)||(tier(a)===0?age(a.a)-age(b.a):tier(a)===2?(c.savingsMap[a.a]?.ratePercent||0)-(c.savingsMap[b.a]?.ratePercent||0):0));
   const deadline=checkpoint?target.fundingDate:target.date-(c.sameDayBeforeCutoff?0:1);
   for(let {a:from,protect} of order){if(limited||gap<=tol)break;
    let dates=[latestWeeklyDispatch(sub,from,target.account,deadline),exactDispatchBy(sub,from,target.account,deadline)];
    for(let date of new Set(dates)){if(date==null||gap<=tol)continue;let debit=gate(c,from,date),i=debit-c.snap;
     let avail=cur.closingCash[from][i]||0;if(protect){let pool=c.reserveAccounts.reduce((n,id)=>n+(cur.closingCash[id][i]||0),0);avail=Math.min(avail,Math.max(0,pool-c.reserve));}if(avail<=0)continue;
     let n=Math.min(avail,gap);for(let x of new Set([n,Math.floor(n/2),Math.floor(n/4)])){if(x<=0)continue;let a={kind:'direct',id:'fifo-direct-'+(++seq),from,to:target.account,date,amount:x,target:target.id,targetDate:target.date,checkpointFunding:checkpoint};let r=trial(a);if(!r||r.errors.length||r.capViolations.length||!checkpointPreserves(cur,r))continue;let ng=gapOf(r);
      let prior=new Map(cur.obligations.filter(z=>!z.reserve).map(z=>[z.id,z.gap]));if(ng>=gap||r.obligations.some(z=>!z.reserve&&z.id!==target.id&&z.gap>Math.max(prior.get(z.id)||0,c.tol)))continue;
      if((checkpoint||target.reserve)&&!safe(cur,r))continue;
      chosen.push(a);cur=r;gap=ng;trace.transfers++;diag.directAllocations++;break;
     }
    }
   }
  }
  if(t.fundingDate!=null)fund(t,true);
  fund(t);
  if(targetRow()?.gap<=c.tol){let checkpoint=cur.obligations.find(x=>x.id==='reserve-'+t.id);if(checkpoint)fund(checkpoint);}
  trace.paid=targetRow()?.paid||0;trace.directCash=Math.max(0,trace.paid-trace.assignedPayout);trace.gap=targetRow()?.gap||0;trace.checkpointGap=cur.fundingChecks.find(x=>x.id===t.id)?.gap??null;diag.primaryAllocations.push(trace);if(trace.gap<=c.tol)diag.targetsFunded++;
  notify({stage:'Constructing weekly FIFORev deposit ladder',phase:'Reverse-calculating each chronological need',processed:ti+1,total:targets.length,attempts,unit:'funding targets',target:ISO(t.date),runway:cur.runway,percent:30+50*(ti+1)/Math.max(1,targets.length)});
  if(limited)break;
 }
 diag.primaryLimitReached=limited;diag.primaryTrials=attempts;
 let oldPhase=c.work.phaseLimit;c.work.phaseLimit=c.work.limit;let best=REPLAY(c,cal,init,[...fixed,...chosen],baseline,false,null,null,true);c.work.phaseLimit=oldPhase;
 if(best.errors.length||best.capViolations.length||COMPARE_PLANS(best,baseline)<0){diag.primaryFallback={runway:best.runway,baselineRunway:baseline.runway,errors:best.errors.slice(0,8),capViolations:best.capViolations.slice(0,8),reserveDeficit:best.reserveDailyDeficit,baselineReserveDeficit:baseline.reserveDailyDeficit};best=baseline;}
 return {best,attempts,accepted,limited,diagnostics:diag};
}


function mergePreserves(c,before,trial,allowance,preserveCheckpoints=true){
 if(trial.runway<before.runway)return false;
 if(preserveCheckpoints){let oldChecks=new Map((before.fundingChecks||[]).map(x=>[x.id,x.gap]));if((trial.fundingChecks||[]).some(x=>{let old=oldChecks.get(x.id)??0;return x.gap>old&&(old===0||x.gap-old>allowance);}))return false;}
 const old=new Map(before.obligations.map(x=>[x.id,x.gap]));
 const worsens=(previous,gap,tolerance)=>gap>previous&&(gap-previous>allowance||(previous<=tolerance&&gap>tolerance));
 if(trial.obligations.some(x=>worsens(old.get(x.id)??0,x.gap,x.reserve?c.reserveTol:c.tol)))return false;
 if(trial.reserveDailyGaps&&before.reserveDailyGaps){for(let j=0;j<trial.reserveDailyGaps.length;j++)if(worsens(before.reserveDailyGaps[j],trial.reserveDailyGaps[j],c.reserveTol))return false;}
 return true;
}
// Repair only actual cent-sized cash shortages caused by a merged payout. Each
// adjusted action is rebuilt and the entire ledger replayed; no overdraft is allowed.
function replayMerge(c,cal,init,next,baseline,allowance,maxRepairs=32){
 let adjusted=0,actions=next,steps=0,adjustments=new Map();
 for(;;){let shortages=[],trial=REPLAY(c,cal,init,actions,baseline,false,null,shortages);
  if(!trial.errors.length||!shortages.length||steps>=maxRepairs)return {trial,adjusted};
  let {id,missing}=shortages[0],prior=adjustments.get(id)||0;if(missing<=0||prior+missing>allowance)return {trial,adjusted};
  let a=actions.find(x=>x.id===id);if(!a||a.amount<missing)return {trial,adjusted};
  let amount=a.amount-missing,changed;
  if(a.kind==='direct')changed=amount?{...a,amount}:null;
  else {let path=chainRoute(c,a.from,a.legs.map(l=>l.product),a.date,a.dest,true);changed=path&&makeChain(path,amount,a.id,{id:a.target,date:a.targetDate});if(!changed)return {trial,adjusted};changed.targets=a.targets;}
  actions=actions.flatMap(x=>x.id===id?(changed?[changed]:[]):[x]);adjusted+=missing;adjustments.set(id,prior+missing);steps++;
 }
}
function CONSOLIDATE(c,cal,init,baseline,search,notify=()=>{}){
 let best=search.best, trials=0, merged=0, savedLegs=0, rejected=0;
 const limit=80, routeKey=a=>JSON.stringify([a.from,a.dest,a.date,a.arrival,a.legs.map(l=>[l.product.id,l.arrival,l.start,l.maturity,l.local])]);
 const targets=a=>a.targets||[{id:a.target,date:a.targetDate,principal:a.amount}];
 const count=a=>a.reduce((n,x)=>n+(x.kind==='chain'?x.legs.length:0),0);
 const groups=new Map();for(let a of best.actions)if(a.kind==='chain'){let key=routeKey(a);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(a.id);}
 let candidates=[...groups.values()].filter(g=>g.length>1),processed=0;
 function attempt(ids){if(trials>=limit)return false;let selected=ids.map(id=>best.actions.find(a=>a.id===id));if(selected.some(a=>!a)||selected.length<2)return false;let a=selected[0],allTargets=selected.flatMap(targets).sort((a,b)=>a.date-b.date||a.id.localeCompare(b.id)), target=allTargets[0];let path=chainRoute(c,a.from,a.legs.map(l=>l.product),a.date,a.dest,true);let combined=path&&makeChain(path,selected.reduce((n,a)=>n+a.amount,0),a.id,{id:target.id,date:target.date});trials++;if(!combined){rejected++;return false;}combined.targets=allTargets;
  let remove=new Set(ids),next=best.actions.filter(x=>!remove.has(x.id)),index=best.actions.findIndex(x=>remove.has(x.id));next.splice(index,0,combined);
  let trial=REPLAY(c,cal,init,next,baseline);if(trial.errors.length||trial.capViolations.length||trial.obligations.some((x,i)=>x.gap>best.obligations[i].gap)||trial.reserveDailyDeficit>best.reserveDailyDeficit||trial.ending+trial.accrued<best.ending+best.accrued){rejected++;return false;}
  merged+=ids.length-1;savedLegs+=count(selected)-combined.legs.length;best=trial;return true;
 }
 for(let ids of candidates){notify({stage:'Consolidating compatible deposit contracts',percent:92,processed:processed++,total:candidates.length,unit:'contract groups',runway:best.runway});if(trials>=limit)break;if(attempt(ids))continue;
  // When a combined maximum, increment, or rounding boundary prevents a full merge, try smaller groups.
  for(let i=0;i<ids.length-1&&trials<limit;i++){if(!best.actions.some(a=>a.id===ids[i]))continue;for(let j=i+1;j<ids.length&&trials<limit;j++){if(best.actions.some(a=>a.id===ids[j]))attempt([ids[i],ids[j]]);}}
 }
 return {...search,best,diagnostics:{...search.diagnostics,consolidationTrials:trials,consolidatedChains:merged,placementsAvoided:savedLegs,consolidationRejected:rejected}};
}
// Consolidate actual weekly contracts across first AND subsequent legs.
// A merged leg releases its full proceeds once; downstream contracts and
// payout routes are reconstructed from that release and independently replayed.
function CONSOLIDATE_BATCH(c,cal,init,baseline,search,notify=()=>{},finalPass=false){
 let best=search.best,trials=0,merged=0,rejected=0,seq=0,roundingAdjusted=0,roundingMerges=0;
 const limit=finalPass?24:Math.max(160,Math.min(600,c.searchBudget*3)),reasons={},failed=new Set(),attemptCounts=new Map();let budgetStopped=false;
 const targets=a=>a.targets||[{id:a.target,date:a.targetDate,principal:a.amount}];
 const key=(a,i)=>{let l=a.legs[i],from=l.from||a.from;return JSON.stringify([weekId(l.date),from,l.product.id,l.rate,...(finalPass?[l.date,l.arrival,l.start,l.maturity,l.local,l.releaseArrival,l.payout]:[])]);};
 function groups(){let g=new Map();for(let a of best.actions)if(a.kind==='chain')for(let i=0;i<a.legs.length;i++){let k=key(a,i);if(!g.has(k))g.set(k,[]);g.get(k).push({a,i});}return [...g.entries()].filter(([k,v])=>v.length>1).sort((a,b)=>a[0].localeCompare(b[0]));}
 const sig=entries=>entries.map(({a,i})=>a.id+':'+i).sort().join('|');
 const reject=why=>{rejected++;reasons[why]=(reasons[why]||0)+1;return false;};
 function attempt(entries){if(entries.length<2||trials>=limit||failed.has(sig(entries)))return false;let mark=sig(entries);if(finalPass&&(attemptCounts.get(mark)||0)>=2)return false;attemptCounts.set(mark,(attemptCounts.get(mark)||0)+1);trials++;failed.add(mark);let allowance=Math.max(1,entries.length-1);
  let ids=new Set(entries.map(e=>e.a.id));if(ids.size!==entries.length)return reject('overlapping chain');
  let {a:first,i:idx}=entries[0],l=first.legs[idx],from=l.from||first.from,dest=l.releaseAccount||l.bank+'-cash',date=Math.max(...entries.map(e=>e.a.legs[e.i].date)),id='weekly-contract-'+(++seq);while(best.actions.some(a=>a.id===id||a.id.startsWith(id+'-')))id='weekly-contract-'+(++seq);
  let allTargets=entries.flatMap(e=>targets(e.a)).sort((a,b)=>a.date-b.date||a.id.localeCompare(b.id)),target=allTargets[0];
  // If every constituent is a terminal leg with the same destination, preserve
  // the single automatic contractual payout rather than manufacturing transfers.
  let terminal=entries.every(({a,i})=>i===a.legs.length-1&&a.dest===first.dest),payoutDest=terminal?first.dest:dest;
  let path=chainRoute(c,from,[l.product],date,payoutDest,true),combined=path&&makeChain(path,entries.reduce((n,{a,i})=>n+a.legs[i].principal,0),id,target);
  if(!combined)return reject('product limits or availability');combined.targets=allTargets;
  // One cent per pooled funding target, not one cent per eliminated contract.
  // For intermediate legs or unknown funding shares, preserve posted proceeds
  // rather than guessing which cents were surplus. Never reduce gross needs.
  const knownTarget=terminal&&entries.every(({a,i})=>i===a.legs.length-1&&Number.isSafeInteger(a.fundingPayoutTarget));
  const pooledTarget=knownTarget?entries.reduce((n,{a})=>n+a.fundingPayoutTarget,0):null;
  const originalPayout=entries.reduce((n,{a,i})=>n+a.legs[i].final,0);
  const requiredPayout=knownTarget?pooledTarget+1:originalPayout;
  if(combined.final<requiredPayout){
   let inc=l.product.increment?C(l.product.increment):1;
   let principal=Math.ceil(minimumPostedPrincipal(path,requiredPayout,CHAIN_GROWTH(path))/inc)*inc;
   if(principal-combined.amount>allowance+1)return reject('payout buffer');
   let enlarged=makeChain(path,Math.max(combined.amount,principal),id,target);
   if(!enlarged||enlarged.final<requiredPayout)return reject('payout buffer or product limit');
   enlarged.targets=allTargets;combined=enlarged;
  }
  if(knownTarget)combined.fundingPayoutTarget=pooledTarget;
  // Construct all routes again for each candidate principal, so mixed terminal
  // and onward-investment legs get the same cent-buffer repair as terminal legs.
  function reconstruct(merged,donor=null,delta=0){
   let next=best.actions.filter(a=>!ids.has(a.id)).map(a=>{
    if(!donor||a.id!==donor.id)return a;
    let dp=chainRoute(c,a.from,a.legs.map(l=>l.product),a.date,a.dest,true),d=dp&&makeChain(dp,a.amount-delta,a.id,{id:a.target,date:a.targetDate});if(d)d.targets=a.targets;return d;
   });if(next.some(a=>!a))return null;next.push(merged);
   for(let {a,i} of entries)if(i){let prefix=a.legs.slice(0,i),bank=prefix.at(-1).releaseAccount||prefix.at(-1).bank+'-cash',p=chainRoute(c,a.from,prefix.map(x=>x.product),a.date,bank,true),f=p&&makeChain(p,a.amount,id+'-prefix-'+next.length,{id:a.target,date:a.targetDate});if(!f||f.final!==a.legs[i].principal||f.arrival>date)return null;f.targets=a.targets;next.push(f);}
   if(!terminal){let remaining=merged.final,local=merged.legs[0].releaseArrival??merged.legs[0].local;
    for(let {a,i} of entries.filter(e=>e.i<e.a.legs.length-1)){
     let wanted=a.legs[i].final,amount=Math.min(wanted,remaining),p=chainRoute(c,dest,a.legs.slice(i+1).map(x=>x.product),local,a.dest),f=p&&makeChain(p,amount,id+'-suffix-'+next.length,{id:a.target,date:a.targetDate});
     if(wanted-amount>allowance||!f||gate(c,f.from,f.date)>c.end)return null;remaining-=amount;f.targets=a.targets;next.push(f);
    }
    for(let {a,i} of entries.filter(e=>e.i===e.a.legs.length-1)){
     let amount=Math.min(remaining,a.legs[i].final);remaining-=amount;if(amount&&dest!==a.dest&&local<=c.end)next.push({kind:'direct',id:id+'-payout-'+next.length,from:dest,to:a.dest,date:local,amount,target:a.target,targetDate:a.targetDate,transferDays:a.legs[i].product.transferDays??null});
    }
   }
   return next;
  }
  let before=best,next=reconstruct(combined),trial=null,adjusted=0;
  const beforeNeeds=new Map(before.obligations.filter(x=>!x.reserve).map(x=>[x.id,x.gap]));
  const beforeChecks=new Map(before.fundingChecks.map(x=>[x.id,x.gap]));
  const fundingPreserved=t=>t.obligations.every(x=>x.reserve||x.gap<=(beforeNeeds.get(x.id)??0)||(!finalPass&&(beforeNeeds.get(x.id)??0)>0&&x.gap-(beforeNeeds.get(x.id)??0)<=allowance))&&t.fundingChecks.every(x=>x.gap<=(beforeChecks.get(x.id)??0)||(!finalPass&&(beforeChecks.get(x.id)??0)>0&&x.gap-(beforeChecks.get(x.id)??0)<=allowance));
  const valid=t=>t&&!t.errors.length&&!t.capViolations.length&&fundingPreserved(t)&&mergePreserves(c,before,t,finalPass?0:allowance)&&t.ending+t.accrued>=before.ending+before.accrued-entries.length;
  if(next){if(finalPass)trial=REPLAY(c,cal,init,next,baseline);else{let q=replayMerge(c,cal,init,next,baseline,allowance);trial=q.trial;adjusted=q.adjusted;}}
  // A replay repair may have reduced the merged principal. Check the actual
  // accepted action, not the originally proposed amount.
  const preservesPayout=t=>t?.actions.some(a=>a.id===combined.id&&a.final>=requiredPayout);
  // Repair aggregate payout rounding even when some merged legs feed later
  // contracts. Try spare cash, then shift cents from a later maturity funded
  // from the same source and instruction date. Never change mandatory needs.
  let lost=originalPayout-combined.final;
  if(finalPass&&!valid(trial)&&lost>0&&lost<=allowance){
   // A local pooled buffer can still leave a later obligation a cent short.
   // Try one minimal top-up to preserve the original posted proceeds. Do not
   // reduce or replan any unrelated placement; if unavailable, keep the group.
   let inc=l.product.increment?C(l.product.increment):1;
   let amount=Math.ceil(minimumPostedPrincipal(path,Math.max(requiredPayout,originalPayout),CHAIN_GROWTH(path))/inc)*inc;
   if(amount>combined.amount&&amount-combined.amount<=allowance+1){
    let enlarged=makeChain(path,amount,combined.id,target);
    if(enlarged){enlarged.targets=allTargets;if(knownTarget)enlarged.fundingPayoutTarget=pooledTarget;
     let test=reconstruct(enlarged);if(test){let candidate=REPLAY(c,cal,init,test,baseline);if(valid(candidate)){adjusted=amount-combined.amount;trial=candidate;combined=enlarged;}}
    }
   }
  }
  if(!finalPass&&!valid(trial)&&lost>0&&lost<=allowance){
   let donors=best.actions.filter(a=>a.kind==='chain'&&!ids.has(a.id)&&a.from===from&&a.date===date&&a.legs[0].releaseArrival>combined.legs[0].releaseArrival).sort((a,b)=>a.legs[0].releaseArrival-b.legs[0].releaseArrival||a.id.localeCompare(b.id));
   repair:for(let n=lost;n<=allowance&&n<=lost+2;n++){
    let enlarged=makeChain(path,combined.amount+n,combined.id,target);if(!enlarged)continue;enlarged.targets=combined.targets;if(knownTarget)enlarged.fundingPayoutTarget=pooledTarget;
    for(let donor of [null,...donors.slice(0,12)]){let test=reconstruct(enlarged,donor,n);if(!test)continue;let q=replayMerge(c,cal,init,test,baseline,allowance);if(valid(q.trial)){trial=q.trial;adjusted=q.adjusted+n;break repair;}}
   }
  }
  if(!trial)return reject('prefix or downstream settlement');
  if(!preservesPayout(trial))return reject('payout buffer');
  if(trial.errors.length)return reject('cash or ledger verification');if(trial.capViolations.length)return reject('bank/group cap');
  if(!fundingPreserved(trial)||!mergePreserves(c,before,trial,finalPass?0:allowance))return reject('withdrawal or reserve');
  // A combined payout may differ by cents from individually rounded payouts.
  if(trial.ending+trial.accrued<before.ending+before.accrued-entries.length)return reject('ending value');
  if(adjusted||trial.obligations.some((x,i)=>x.gap>before.obligations[i].gap)||trial.ending+trial.accrued<before.ending+before.accrued)roundingMerges++;roundingAdjusted+=adjusted;best=trial;merged+=entries.length-1;failed.clear();return true;
 }
 // Always try full groups before smaller subsets. Refresh the actual leg graph
 // after every successful merge so newly exposed second legs can merge too.
 try{while(trials<limit){let candidates=groups();if(!candidates.length)break;let changed=false;
  for(let [k,entries] of candidates){if(trials>=limit)break;notify({stage:'Consolidating all weekly placement legs',percent:92,processed:trials,total:limit,unit:'consolidation trials',runway:best.runway});if(attempt(entries)){changed=true;break;}}
  if(changed)continue;
  // Smaller groups may fit a maximum placement or a cent-rounding boundary.
  for(let [k,entries] of candidates){if(trials>=limit||changed)break;for(let i=0;i<entries.length-1&&!changed&&trials<limit;i++)for(let j=i+1;j<entries.length&&!changed&&trials<limit;j++)if(attempt([entries[i],entries[j]]))changed=true;}
  if(!changed)break;
 }}catch(e){if(e!==BUDGET_STOP)throw e;budgetStopped=true;c.work.stops.push(finalPass?'final contract consolidation cutoff':'weekly contract consolidation cutoff');}
 let remaining=groups().map(([k,entries])=>({week:weekId(entries[0].a.legs[entries[0].i].date),month:ISO(entries[0].a.legs[entries[0].i].date).slice(0,7),from:JSON.parse(k)[1],product:entries[0].a.legs[entries[0].i].product.id,contracts:entries.length,principal:entries.reduce((n,{a,i})=>n+a.legs[i].principal,0)}));
 let previous=search.diagnostics||{},combinedReasons={...previous.monthlyMergeRejectionReasons};for(let [why,n] of Object.entries(reasons))combinedReasons[why]=(combinedReasons[why]||0)+n;
 return {...search,best,diagnostics:{...previous,monthlyMergeTrials:(previous.monthlyMergeTrials||0)+trials,monthlyMergeRoundingAccepted:(previous.monthlyMergeRoundingAccepted||0)+roundingMerges,monthlyMergeCashAdjustmentCents:(previous.monthlyMergeCashAdjustmentCents||0)+roundingAdjusted,monthlyMergeRejected:(previous.monthlyMergeRejected||0)+rejected,monthlyMergeRejectionReasons:combinedReasons,monthlyMergeRemaining:remaining,monthlyMergeLimitReached:!!previous.monthlyMergeLimitReached||trials>=limit||budgetStopped,monthlyPlacementsMerged:(previous.monthlyPlacementsMerged||0)+merged,placementsAvoided:(previous.placementsAvoided||0)+merged}};
}
// Presentation-only projection of the independently replayed ledger. Amounts in currency units.
function FINAL_SAVINGS_CLOSURES(c,r){let out=[];for(let id of Object.keys(c.savingsMap)){
 const w=r.savingsWithdrawals.filter(x=>x.account===id).at(-1);if(!w||w.remaining!==0||r.cash[id]!==0||Math.round(r.savingsState[id].accrued)>0)continue;
 if(r.bucketHistory.some(b=>b.account===id&&b.date>w.date&&b.initial>0))continue;
 if(r.actions.some(a=>a.from===id&&gate(c,id,a.date)>w.date))continue;
 out.push(w);
 }return out;}
function PLANNED_ACTIONS(c,r){
 if(r.errors.length||r.capViolations.length)return [];
 const names=new Map(c.banks.map(b=>[b.id,b.name]));
 const label=id=>{let b=c.accounts[id]?.bankId||id,n=names.get(b);if(n==null)return null;let bank=c.banks.filter(x=>x.name===n).length>1?n+' ['+b+']':n;return c.savingsMap[id]?bank+' — '+c.savingsMap[id].name:bank;};
 const rows=[], transferKeys=new Map();
 const add=(date,kind,from,to,amount,rate,lockedTotal,sourceId=null,destinationId=null)=>{
  const row=[date,kind,from,to,M(amount),rate,M(lockedTotal)];
  if(kind==='transfer'&&sourceId&&destinationId)transferKeys.set(rows.length,{key:JSON.stringify([weekId(D(date)),sourceId,destinationId]),cents:amount});
  rows.push(row);
 };
 // Pair only explicitly linked funding transfers with completed openings.
 // Do not infer identity from coincidentally equal amounts or bank labels.
 const openings=new Map(r.ledger.filter(e=>e.type==='placements'||e.type==='reinvest').map(e=>[e.id,e]));
 const mergedFunding=new Set();
 for(const e of r.ledger){
  if(e.type!=='transfer departure'||e.maturityPayout||!e.fundingPlacementId)continue;
  const p=openings.get(e.fundingPlacementId);
  if(p&&p.from===e.from&&p.to===e.to&&p.amount===e.amount&&e.date<=p.date&&e.arrival<=p.date&&!mergedFunding.has(p.id))mergedFunding.add(p.id);
 }
 const suppressed=new Set(),closures=FINAL_SAVINGS_CLOSURES(c,r),closureIds=new Set(closures.map(w=>w.id));
 for(const e of r.ledger){
  if(e.type==='local maturity available'){{let src=c.accounts[e.from]?e.from:e.from+'-cash',to=c.accounts[e.to]?e.to:e.to+'-cash',via=c.accounts[src]&&c.accounts[to]?bankPath(c,src,to).slice(1,-1):[];add(e.date,'maturity',label(e.from),(label(e.to)||label(e.from))+(via.length?' (via '+via.map(id=>names.get(id)).join(' → ')+')':''),e.amount,null,e.lockedTotal)};}
  else if(e.type==='transfer departure'&&!e.maturityPayout){
   const p=openings.get(e.fundingPlacementId);
   if(p&&mergedFunding.has(p.id)&&!suppressed.has(p.id)&&p.from===e.from&&p.to===e.to&&p.amount===e.amount&&e.date<=p.date&&e.arrival<=p.date){suppressed.add(p.id);continue;}
   let kind=closureIds.has(e.directActionId)&&r.actions.some(a=>a.id===e.directActionId&&a.accountClosure)?'closure':c.savingsMap[e.to]?'top up funds':c.savingsMap[e.from]?'withdrawal':'transfer';let via=e.via?.length?' (via '+e.via.map(id=>names.get(id)).join(' → ')+')':'';add(e.date,kind,label(e.from),label(e.to)+via,e.amount,null,e.lockedTotal,e.from,e.to);
  }
  else if(e.type==='placements'||e.type==='reinvest'){let term=e.termMonths??c.products.find(p=>p.id===e.productId)?.termMonths;add(e.placementDate||e.date,'placement',label(e.from),label(e.to)+(term!=null?' — '+term+' '+(term===1?'month':'months'):'')+(bankPath(c,e.from,e.to).length>2?' (via '+bankPath(c,e.from,e.to).slice(1,-1).map(id=>names.get(id)).join(' → ')+')':''),e.amount,e.rate,e.lockedTotal);}
 }
 for(let w of closures)if(!r.actions.some(a=>a.id===w.id&&a.accountClosure))add(ISO(w.date),'closure',label(w.account),null,0,null,r.ledger.filter(e=>e.date<=ISO(w.date)).at(-1)?.lockedTotal??r.locked);const balances=new Map(Object.entries(r.cash));
 for(const [bank,amount] of [...balances].sort((a,b)=>label(a[0]).localeCompare(label(b[0]))||a[0].localeCompare(b[0])))if(amount>0)add(ISO(c.end),'remains',label(bank),null,amount,null,r.locked);
 // Final reporting-only pass: sum remaining transfer rows by ISO week and
 // ordered physical account IDs, after removing placement funding and maturity payouts.
 // Only ordinary transfers are aggregated here. Savings movements, maturities,
 // renewals and closures remain individual events. Verified contract merges
 // already have their own instruction date in the ledger.
 // Retain the latest dated constituent's row and locked principal; ties use
 // the later ledger position. Never sum balances.
 const groups=new Map();
 for(const [i,t] of transferKeys){
  const previous=groups.get(t.key);
  if(!previous){groups.set(t.key,{index:i,cents:t.cents});continue;}
  const cents=previous.cents+t.cents;
  if(rows[i][0]>=rows[previous.index][0]){rows[previous.index]=null;rows[i][4]=M(cents);groups.set(t.key,{index:i,cents});}
  else{rows[i]=null;rows[previous.index][4]=M(cents);groups.set(t.key,{index:previous.index,cents});}
 }
 return rows.filter(Boolean).sort((a,b)=>a[0].localeCompare(b[0]));
}
// Final verified cleanup of discretionary cash funding (not automatic maturities or placement funding).
function MINIMUM_TRANSFERS(c,cal,init,incumbent,baseline,notify=()=>{}){
 let best=incumbent,trials=0,combined=0,retainedInBucket=0,roundedUp=0,replaced=0,removedAmount=0,addedAmount=0;
 const minimum=c.minTransfer,limit=160;
 const small=a=>a.kind==='direct'&&!a.accountClosure&&!a.capRelief&&c.accounts[a.to]?.bankId==='bank0'&&a.from!==a.to&&a.amount>0&&a.amount<minimum;
 const month=a=>weekId(gate(c,a.from,a.date));
 const acceptable=(trial,before)=>{
  if(trial.errors.length||trial.capViolations.length||trial.runway<before.runway||!checkpointPreserves(before,trial))return false;
  const old=new Map(before.obligations.map(x=>[x.id,x.gap]));
  // Allow a new small deficit only inside the user's explicit tolerance.
  // Never worsen an already-outside-tolerance obligation or daily reserve deficit.
  const worse=(old,gap,tol)=>gap>Math.max(old,tol);
  if(trial.obligations.some(x=>x.reserve?worse(old.get(x.id)??0,x.gap,c.reserveTol):x.gap>(old.get(x.id)??0)))return false;
  if(trial.reserveDailyGaps&&before.reserveDailyGaps)for(let i=0;i<trial.reserveDailyGaps.length;i++)if(worse(before.reserveDailyGaps[i],trial.reserveDailyGaps[i],c.reserveTol))return false;
  return true;
 };
 const test=actions=>{if(trials>=limit)return null;trials++;let r=REPLAY(c,cal,init,actions,baseline);return acceptable(r,best)?r:null;};
 if(minimum>0){
  let ids=best.actions.filter(small).sort((a,b)=>a.date-b.date||a.id.localeCompare(b.id)).map(a=>a.id);
  for(let [i,id] of ids.entries()){
   if(trials>=limit)break;let a=best.actions.find(x=>x.id===id);if(!a||!small(a))continue;
   notify({stage:'Checking minimum discretionary transfers',percent:97,processed:i,total:ids.length,unit:'small transfers',runway:best.runway});
   let without=best.actions.filter(x=>x.id!==id),r=null;
   // First try to combine with another actual transfer of the same route in the same week.
   let partners=without.filter(b=>b.kind==='direct'&&b.from===a.from&&b.to===a.to&&month(b)===month(a)&&(b.transferDays??null)===(a.transferDays??null)&&b.amount+a.amount>=minimum).sort((b,d)=>Math.abs(b.date-a.date)-Math.abs(d.date-a.date));
   for(let b of partners.slice(0,5)){
    // Try both constituent dates; neither creates funds before actual settlement.
    for(let date of [...new Set([b.date,a.date])]){
     r=test(without.map(x=>x.id===b.id?{...b,date,amount:b.amount+a.amount}:x));if(r)break;
    }if(r)break;
   }
   if(!r){
    // A residual may simply join the next already scheduled transfer from its source.
    // Only defer (never accelerate across months) and replay all intervening debits.
    let later=without.filter(b=>b.kind==='direct'&&b.from===a.from&&b.to===a.to&&b.date>a.date&&month(b)!==month(a)&&(b.transferDays??null)===(a.transferDays??null)&&b.amount+a.amount>=minimum).sort((b,d)=>b.date-d.date);
    for(let b of later.slice(0,5)){r=test(without.map(x=>x.id===b.id?{...b,amount:b.amount+a.amount}:x));if(r)break;}
   }
   if(r){best=r;combined++;continue;}
   // If it is unnecessary under configured tolerances, leave the cents at their source.
   r=test(without);if(r){best=r;retainedInBucket++;removedAmount+=a.amount;continue;}
   // Otherwise try sending the minimum, using only real settled capital. Later cash
   // requirements remain protected; any excess stays as actual Bank0 carry-forward.
   r=c.savingsMap[a.from]?null:test(best.actions.map(x=>x.id===id?{...a,amount:minimum}:x));
   if(r){best=r;roundedUp++;addedAmount+=minimum-a.amount;continue;}
   // A previous transfer may carry this requirement instead. Try the same
   // source first, then other accounts with an existing sufficiently large
   // transfer to the same physical destination. No premature future sweep.
   const arrival=route(c,a.from,a.to,a.date,a.transferDays??null);
   let earlier=without.filter(b=>b.kind==='direct'&&b.to===a.to&&b.amount>=minimum&&b.date>=a.date-62&&route(c,b.from,b.to,b.date,b.transferDays??null)<=arrival).sort((b,d)=>Number(b.from!==a.from)-Number(d.from!==a.from)||d.date-b.date);
   for(let b of earlier.slice(0,8)){r=test(without.map(x=>x.id===b.id?{...b,amount:b.amount+a.amount}:x));if(r)break;}
   if(r){best=r;replaced++;continue;}
   // If the original account contains only a tiny interest remainder, use a
   // different genuinely available source for a minimum-sized transfer.
   // Match the original latest settlement (not just the target month).
   let alternatives=[];
   for(let from of Object.keys(c.accounts)){
    if(from===a.from||from===a.to)continue;
    let date=latestDispatch(c,from,a.to,arrival+(c.sameDayBeforeCutoff?0:1));
    if(date==null||date<c.snap)continue;
    let debit=gate(c,from,date),avail=best.snapshots[from]?.[debit-c.snap]||0;
    if(avail<minimum)continue;
    alternatives.push({from,date,avail});
   }
   alternatives.sort((b,d)=>Number(c.reserveAccounts.includes(b.from))-Number(c.reserveAccounts.includes(d.from))||Number(!c.savingsMap[b.from])-Number(!c.savingsMap[d.from])||d.date-b.date||d.avail-b.avail);
   for(let b of alternatives.slice(0,8)){
    let substitute={...a,from:b.from,date:b.date,amount:minimum,transferDays:null};
    r=test([...without,substitute]);if(r)break;
   }
   if(r){best=r;replaced++;addedAmount+=minimum-a.amount;continue;}
   if(c.savingsMap[a.from]){r=test(best.actions.map(x=>x.id===id?{...a,amount:minimum}:x));if(r){best=r;roundedUp++;addedAmount+=minimum-a.amount;}}

  }
 }
 const exceptions=minimum>0?best.actions.filter(small).map(a=>({id:a.id,date:ISO(gate(c,a.from,a.date)),from:a.from,to:a.to,amount:a.amount,targetDate:ISO(a.targetDate),reason:trials>=limit?'Cleanup limit reached or no verified alternative found':'No verified combination, omission or minimum-sized transfer found'})):[];
 return {best,diagnostics:{minimum,combined,retainedInBucket,roundedUp,replaced,removedAmount,addedAmount,trials,exceptions}};
}
// Park cash reserved for later requirements in a real accessible savings account.
// A top-up and the corresponding withdrawal are both explicit verified transfers.
// Keep the reserve in instant-access Bank0 savings where possible; actual cash-outs still use Bank0 cash.
function PARK_BANK0_RESERVE(c,cal,init,baseline,search,notify=()=>{}){let best=search.best,accepted=0,trials=0;if(!c.reserve||!c.reserveSavings.length)return search;let to=c.reserveDestination;if(!(c.savingsMap[to].ratePercent>0))return search;let dates=[c.start];for(let d=batchDate(c.start);d<=c.end;d=nextBatch(d))if(d>=c.start&&!dates.includes(d))dates.push(d);for(let d of dates){if(trials>=Math.min(80,Math.max(12,c.searchBudget)))break;let poolSavings=c.reserveSavings.reduce((n,id)=>n+(best.snapshots[id][d-c.snap]||0),0),avail=best.snapshots['bank0-cash'][d-c.snap]||0,amount=Math.min(avail,Math.max(0,c.reserve-poolSavings));if(amount<Math.max(100,c.minTransfer))continue;let a={kind:'direct',id:'bank0-reserve-park-'+d,from:'bank0-cash',to,date:d,amount,target:'bank0-reserve-park',targetDate:d};let next=[...best.actions,a];trials++;let r=REPLAY(c,cal,init,next,baseline);if(r.errors.length||r.capViolations.length||!checkpointPreserves(best,r)||r.runway<best.runway||r.reserveDailyDeficit>best.reserveDailyDeficit||r.obligations.some((x,i)=>x.gap>best.obligations[i].gap))continue;if(COMPARE_PLANS(r,best)>0){best=r;accepted++;}notify({stage:'Checking Bank0 savings reserve',percent:92,processed:trials,total:Math.min(80,Math.max(12,c.searchBudget)),unit:'reserve trials',runway:best.runway});}return {...search,best,diagnostics:{...search.diagnostics,bank0ReserveParked:accepted,bank0ReserveParkingTrials:trials}};}
function PARK_SAVINGS(c,cal,init,baseline,search,notify=()=>{}){let best=search.best,trials=0,accepted=0,seq=0;let options=Object.values(c.savingsMap).filter(o=>o.ratePercent>0).sort((a,b)=>b.ratePercent-a.ratePercent||a.id.localeCompare(b.id));if(!options.length||!c.searchBudget)return search;let limit=Math.min(100,c.searchBudget),ids=best.actions.filter(a=>a.kind==='direct'&&a.to==='bank0-cash'&&a.from!=='bank0-cash'&&!c.savingsMap[a.from]).map(a=>a.id);
 for(let id of ids){if(trials>=limit)break;let a=best.actions.find(x=>x.id===id);if(!a)continue;let lots=best.bucketUses[id]||[],early=batchDate(Math.max(c.start,...lots.map(b=>b.date)));if(early>=a.date)continue;for(let o of options){if(trials>=limit)break;let out=latestDispatch(c,o.id,a.to,a.targetDate),arr=route(c,a.from,o.id,early);if(out==null||arr>=gate(c,o.id,out)||out<c.start||a.amount<Math.max(100,c.minTransfer))continue;let top={...a,id:'savings-top-'+(++seq),to:o.id,date:early},withdraw={...a,id:'savings-out-'+seq,from:o.id,date:out};let next=[...best.actions.filter(x=>x.id!==id),top,withdraw];trials++;notify({stage:'Testing accessible savings top-ups',percent:92,processed:trials,total:limit,unit:'savings trials',runway:best.runway});let r=REPLAY(c,cal,init,next,baseline);if(!r.errors.length&&!r.capViolations.length&&checkpointPreserves(best,r)&&r.runway>=best.runway&&r.reserveDailyDeficit<=best.reserveDailyDeficit&&r.obligations.every((x,i)=>x.gap<=best.obligations[i].gap)&&COMPARE_PLANS(r,best)>0){best=r;accepted++;break;}}}return {...search,best,diagnostics:{...search.diagnostics,savingsTrials:trials,savingsTopUpsAccepted:accepted}};}
// Keep residuals in active accounts; terminal closing payouts settle at the immediate reference account.
function CLOSE_SMALL_SAVINGS(c,cal,init,baseline,incumbent){let best=incumbent,closed=0,attempts=0;
 const acceptable=r=>!r.errors.length&&!r.capViolations.length&&checkpointPreserves(best,r)&&r.runway>=best.runway&&r.reserveDailyDeficit<=best.reserveDailyDeficit&&r.obligations.every((x,i)=>x.gap<=best.obligations[i].gap);
 for(let [id,o] of Object.entries(c.savingsMap)){
  let w=best.savingsWithdrawals.filter(x=>x.account===id).at(-1),opening=c.accounts[id].opening;
  if(w?w.remaining>=100:!(opening>0&&opening<100))continue;
  let since=w?.date??c.start;
  const inflows=best.bucketHistory.filter(b=>b.account===id&&b.date>=since&&b.initial>0&&b.origin!=='Opening cash');
  if(inflows.some(b=>b.origin!=='Savings interest credit'))continue;
  if(best.actions.some(a=>a.from===id&&gate(c,id,a.date)>since))continue;
  if(!best.cash[id])continue;
  let dest=(c.bankMap[o.bankId].referenceBankId||o.bankId)+'-cash';
  let date=Math.max(c.start,since+(w?1:0),...inflows.map(b=>b.date));
  for(let offset of [0,1]){
   if(attempts>=60)break;let dispatch=date+offset,day=gate(c,id,dispatch);if(day>c.end||route(c,id,dest,dispatch)>c.end)continue;
   let amount=best.snapshots[id][day-c.snap]||0;if(amount<=0)continue;
   let a={kind:'direct',id:'savings-closure-'+id,from:id,to:dest,date:dispatch,amount,target:'closure-'+id,targetDate:day,accountClosure:true};
   attempts++;let r=REPLAY(c,cal,init,[...best.actions,a],baseline);
   if(acceptable(r)&&FINAL_SAVINGS_CLOSURES(c,r).some(x=>x.id===a.id)){best=r;closed++;break;}
  }
 }
 return {best,closed};}
// Secondary objective: invest idle settled cash even when no withdrawal needs repair.
function INVEST_IDLE_CASH(c,cal,init,baseline,search,notify=()=>{}){
 let best=search.best,trials=0,accepted=0,seq=0,gain=0;
 const allowance=Math.max(0,Math.floor((c.work.phaseLimit-c.work.days)/(c.end-c.snap+1))-1),limit=Math.min(c.searchBudget,allowance),defs=CAP_DEFS(c),products=c.products.filter(p=>hasPositiveRate(c,p)),sources=Object.keys(c.accounts);
 const value=r=>r.ending+r.accrued+r.spent;
 const stats=()=>({...search,best,diagnostics:{...search.diagnostics,idleInvestmentTrials:trials,idleInvestmentsAccepted:accepted,idleInvestmentGain:gain,idleInvestmentBudget:limit,idleInvestmentLimited:limit>0&&trials>=limit}});
 if(!limit||!products.length)return stats();
 best=REPLAY(c,cal,init,best.actions,baseline,false,null,null,true);
 if(best.errors.length||best.capViolations.length)return search;
 const safe=(r,old)=>!r.errors.length&&!r.capViolations.length&&mergePreserves(c,old,r,0)&&(r.runway>old.runway||r.beforeFirst<old.beforeFirst||value(r)-value(old)>=c.work.quantum)&&COMPARE_PLANS(r,old)>0;
 function candidate(from,p,date){
  if(!c.rateCalendar&&c.savingsMap[from]&&p.ratePercent<=c.savingsMap[from].ratePercent)return null;
  let path=chainRoute(c,from,[p],date,from,true);if(!path||path.arrival>c.end||unknownBlocked(c,init,path))return null;
  // When the horizon is not funded, optional investment may never strand
  // otherwise accessible capital after the first missed withdrawal.
  if(best.firstGap){let cutoff=fundingDeadline(c,best.firstGap);if(route(c,from,best.firstGap.account,path.arrival)>cutoff)return null;}
  let l=path.legs[0];if(c.rateCalendar){p=l.product;if(p.ratePercent<=0||c.savingsMap[from]&&p.ratePercent<=scheduledRate(c,c.savingsMap[from],date))return null;}let src=c.accounts[from].bankId,lo=Math.max(1,C(p.minDeposit??0)),inc=p.increment?C(p.increment):1;
  let cut=receiptCutoff(date);if(cut<c.snap)return null;let high=Math.min(p.maxDeposit==null?Infinity:C(p.maxDeposit),best.closingCash[from][cut-c.snap]||0);
  for(let d=date;d<path.arrival&&high>=lo;d++){
   let i=d-c.snap;high=Math.min(high,best.closingCash[from][i]);
   if(c.reserveAccounts.includes(from))high=Math.min(high,c.reserveAccounts.reduce((n,a)=>n+best.closingCash[a][i],0)-c.reserve);
  }
  for(let k of defs.filter(k=>k.id!=='bank0'&&k.members.includes(p.bankId))){let same=k.members.includes(src);
   for(let d=l.arrival;d<=l.local&&high>=lo;d++){
    let t=d<l.open?0:monthsElapsed(l.open,Math.min(d,l.maturity));
    let factor=UNIT_GROWTH(p.ratePercent,p.payout||'AT_END',t);
    if(p.payout==='ANNUAL')factor=1+p.ratePercent/100*t/12;
    let delta=factor-(same?1:0);if(delta<=1e-12)continue;
    let room=Math.max(0,k.cap-best.exposure[k.id][d-c.snap]);high=Math.min(high,Math.floor(room/delta));
   }
  }
  let x=Math.floor(high/inc)*inc;if(!Number.isFinite(x)||x<lo)return null;
  let a=makeChain(path,x,'idle-preview',{id:'idle-interest',date:path.arrival});if(!a)return null;
  let profit=a.final-x+a.legs[0].annual.reduce((n,f)=>n+f.amount,0);
  return profit>=c.work.quantum?{from,p,path,x,lo,inc,profit}:null;
 }
 for(let date=batchDate(c.start);date<=c.end&&trials<limit;date=nextBatch(date)){
  const tried=new Set();
  for(let round=0;round<2&&trials<limit;round++){
   let choices=[];for(let from of sources)for(let p of products){let key=from+'|'+p.id;if(tried.has(key))continue;let q=candidate(from,p,date);if(q)choices.push({...q,key});}
   choices.sort((a,b)=>b.profit-a.profit||b.p.ratePercent-a.p.ratePercent||a.path.arrival-b.path.arrival||a.key.localeCompare(b.key));
   if(!choices.length)break;let q=choices[0];tried.add(q.key);
   let amounts=[q.x,Math.floor(q.x/2/q.inc)*q.inc,Math.floor(q.x/4/q.inc)*q.inc,Math.ceil(q.lo/q.inc)*q.inc];
   for(let x of new Set(amounts)){if(trials>=limit)break;if(x<q.lo||x>q.x)continue;
    let a=makeChain(q.path,x,'idle-investment-'+(++seq),{id:'idle-interest',date:q.path.arrival});if(!a)continue;
    trials++;notify({stage:'Optimizing interest on idle cash',percent:92,processed:trials,total:limit,unit:'surplus trials',target:ISO(date),runway:best.runway});
    let r=REPLAY(c,cal,init,[...best.actions,a],best,false,null,null,true);
    if(safe(r,best)){gain+=value(r)-value(best);best=r;accepted++;break;}
   }
  }
 }
 return stats();
}

// Revisit the first missed withdrawal after interest-generating allocations.
// Credited savings interest and freed principal are real FIFO cash, not idle terminal assets.
function RECOVER_RUNWAY(c,cal,init,baseline,search,notify=()=>{}){
 let best=search.best,trials=0,accepted=0,amount=0,initial=best.runway,limit=160;
 if(best.runway<c.horizonMonths){
  best=REPLAY(c,cal,init,best.actions,baseline,false,null,null,true);
  while(best.firstGap&&trials<limit&&!best.errors.length&&!best.capViolations.length){
   let target=best.firstGap, old=best, choices=[];
   for(let {a:from,protect} of FUNDING_ORDER(c,target)){
    let date=latestDispatch(c,from,target.account,target.date);if(date==null)continue;
    let debit=gate(c,from,date),avail=best.closingCash[from][debit-c.snap]||0;
    if(protect){let pool=c.reserveAccounts.reduce((n,id)=>n+(best.closingCash[id][debit-c.snap]||0),0);avail=Math.min(avail,Math.max(0,pool-c.reserve));}
    if(avail<=0)continue;
    choices.push({from,date,avail});
   }
   // FUNDING_ORDER already ranks settled cash, then lowest-yield accessible savings, then protected reserves.
   for(let q of choices){
    let need=Math.min(target.gap,q.avail),preferred=Math.min(q.avail,Math.max(need,c.minTransfer));
    for(let n of new Set([preferred,need,Math.floor(need/2),Math.floor(need/4)])){
     if(n<=0||trials>=limit)continue;
     let a={kind:'direct',id:'runway-recovery-'+target.id+'-'+trials,from:q.from,to:target.account,date:q.date,amount:n,target:target.id,targetDate:target.date};
     trials++;let r=REPLAY(c,cal,init,[...best.actions,a],baseline,false,null,null,true);
     let earlier=new Map(best.obligations.filter(x=>!x.reserve&&x.date<=target.date&&x.id!==target.id).map(x=>[x.id,x.gap]));
     if(!r.errors.length&&!r.capViolations.length&&r.obligations.every(x=>!earlier.has(x.id)||x.gap<=earlier.get(x.id))&&(r.runway>best.runway||r.runway===best.runway&&r.beforeFirst<best.beforeFirst)){
      best=r;accepted++;amount+=n;break;
     }
    }
    if(best!==old)break;
   }
   notify({stage:'Recovering runway from newly available cash',percent:92,processed:trials,total:limit,unit:'funding trials',target:ISO(target.date),runway:best.runway});
   if(best===old)break;
  }
 }
 return {...search,best,diagnostics:{...search.diagnostics,runwayRecovery:{initial,final:best.runway,trials,accepted,amount,limited:trials>=limit}}};
}
// An actual withdrawal is always the primary constraint. Repair early funding
// independently, without creating a fictitious debit on the third Thursday.
function RECOVER_CHECKPOINTS(c,cal,init,incumbent,notify=()=>{}){
 let best=incumbent,trials=0,accepted=0,limit=Math.max(80,c.horizonMonths*8),seq=0;
 if(!best.fundingGap)return {best,trials,accepted,limited:false};
 best=REPLAY(c,cal,init,best.actions,best,false,null,null,true);
 for(let t of cal.req.filter(x=>x.fundingDate!=null)){
  let gap=()=>best.fundingChecks.find(x=>x.id===t.id)?.gap||0;
  if(!gap()||trials>=limit)continue;
  const deadline=t.fundingDate;
  function test(actions){if(trials>=limit)return false;trials++;let r=REPLAY(c,cal,init,actions,best,false,null,null,true);if(r.errors.length||r.capViolations.length||!mergePreserves(c,best,r,0)||(r.fundingChecks.find(x=>x.id===t.id)?.gap??Infinity)>=gap())return false;best=r;accepted++;return true;}
  // Move an already scheduled transfer rather than withdrawing the same cash twice.
  for(let id of best.actions.filter(a=>a.kind==='direct'&&!a.capRelief&&!a.accountClosure&&a.to===t.account&&a.target===t.id&&route(c,a.from,a.to,a.date,a.transferDays??null)>deadline).map(a=>a.id)){
   if(!gap())break;let a=best.actions.find(x=>x.id===id);if(!a)continue;for(let date of new Set([latestWeeklyDispatch(c,a.from,a.to,deadline),exactDispatchBy(c,a.from,a.to,deadline)])){if(date==null||date>=a.date)continue;if(test(best.actions.map(x=>x.id===id?{...a,date,checkpointFunding:true}:x)))break;}
  }
  if(!gap())continue;
  for(let {a:from,protect} of FUNDING_ORDER(c,t)){
   if(!gap()||trials>=limit)break;for(let date of new Set([latestWeeklyDispatch(c,from,t.account,deadline),exactDispatchBy(c,from,t.account,deadline)])){
    if(date==null||!gap())continue;let i=gate(c,from,date)-c.snap,avail=best.closingCash[from][i]||0;if(protect){let pool=c.reserveAccounts.reduce((n,id)=>n+(best.closingCash[id][i]||0),0);avail=Math.min(avail,Math.max(0,pool-c.reserve));}
    let n=Math.min(avail,gap());if(n<=0)continue;for(let amount of new Set([n,Math.floor(n/2)])){if(amount<=0)continue;let a={kind:'direct',id:'checkpoint-recovery-'+t.id+'-'+(++seq),from,to:t.account,date,amount,target:t.id,targetDate:t.date,checkpointFunding:true};if(test([...best.actions,a]))break;}
   }
  }
  if(accepted&&accepted%10===0)notify({stage:'Verifying week-three funding checkpoints',percent:92,processed:trials,total:limit,unit:'checkpoint trials',target:ISO(t.date)});
 }
 return {best,trials,accepted,limited:trials>=limit};
}
function BUILD_OUTPUT(c,cal,init,baseline,search,notify=()=>{}){let verify=(done,total,date)=>notify({stage:'Final independent verification',percent:92+5*done/total,processed:done,total,unit:'ledger days',target:date,runway:search.best.runway,attempts:search.attempts});let r=REPLAY(c,cal,init,search.best.actions,baseline,true,verify);if(r.errors.length||r.capViolations.length||COMPARE_PLANS(r,baseline)<0)r=REPLAY(c,cal,init,baseline.actions,null,true,verify);let cleanup={best:r,diagnostics:{deferred:true,reason:"v35.3 bounded search; small discretionary transfers remain visible"}};if(cleanup.best!==r){let verified=REPLAY(c,cal,init,cleanup.best.actions,baseline,true);if(!verified.errors.length&&!verified.capViolations.length&&checkpointPreserves(r,verified))r=verified;else cleanup.diagnostics={...cleanup.diagnostics,verificationFailed:true};}let closing={best:r,closed:0};if(closing.best!==r){let verified=REPLAY(c,cal,init,closing.best.actions,baseline,true);if(!verified.errors.length&&!verified.capViolations.length&&checkpointPreserves(r,verified))r=verified;else closing.closed=0;}r=REPLAY(c,cal,init,r.actions,baseline,true,null,null,true);cleanup.diagnostics.exceptions=r.actions.filter(a=>c.minTransfer>0&&a.kind==='direct'&&!a.accountClosure&&!a.capRelief&&c.accounts[a.to]?.bankId==='bank0'&&a.from!==a.to&&a.amount>0&&a.amount<c.minTransfer).map(a=>({id:a.id,date:ISO(gate(c,a.from,a.date)),from:a.from,to:a.to,amount:a.amount,targetDate:ISO(a.targetDate),reason:'No verified minimum-sized alternative found within cleanup limits'}));search.diagnostics={...search.diagnostics,savingsClosures:FINAL_SAVINGS_CLOSURES(c,r).length,unallocatedRoutingWarnings:r.bucketHistory.filter(b=>b.remaining>0&&b.account!=='bank0-cash'&&!c.savingsMap[b.account]).map(b=>({account:b.account,date:ISO(b.date),amount:b.remaining,reason:'Settled capital remaining at horizon; retained in its physical account.'}))};notify({stage:'Preparing projection tables',percent:98,runway:r.runway,attempts:search.attempts});let monthly=r.monthly.map(x=>{let k=ISO(x.date).slice(0,7),end=r.monthEnd.get(k),later=r.ledger.filter(e=>e.date.slice(0,7)===k&&e.date>ISO(x.date)&&e.to==='bank0-cash'&&['receipt','external income','from_overnight','to_bank0','interest_paid_out'].includes(e.type)).reduce((s,e)=>s+e.amount,0);let previous=x.month>0?r.monthly[x.month-1]:null,carried=previous?.after||0;return {...x,date:ISO(x.date),nominalFundingDate:ISO(x.nominalFundingDate),fundingDate:x.fundingDate==null?null:ISO(x.fundingDate),laterReceipts:later,end,carriedCash:carried,netNeedAfterCarry:Math.max(0,x.amount-carried),reserveAfterDebitGap:Math.max(0,c.reserve-x.bank0ReserveAfter),reserveMonthEndGap:Math.max(0,c.reserve-end.bank0ReserveBalance),fundingNeedIncludingReserve:Math.max(0,x.amount+c.reserve-(previous?.bank0ReserveAfter??c.reserveAccounts.reduce((n,id)=>n+(r.cashAtPlanning?.[id]||0),0)))}});let actions=r.actions.map(a=>a.kind==='direct'?{...a,date:ISO(a.date),targetDate:ISO(a.targetDate),arrival:ISO(route(c,a.from,a.to,a.date,a.transferDays??null))}:{...a,date:ISO(a.date),arrival:ISO(a.arrival),targetDate:ISO(a.targetDate),targets:a.targets?.map(t=>({...t,date:ISO(t.date)})),legs:a.legs.map(l=>({...l,date:ISO(l.date),arrival:ISO(l.arrival),start:ISO(l.start),open:ISO(l.open),maturity:ISO(l.maturity),local:ISO(l.local),releaseArrival:ISO(l.releaseArrival??l.local),annual:l.annual.map(f=>({...f,date:ISO(f.date)}))}))});return {specVersion:35.3,algorithm:'FIFORev',timing:{mode:'WEEKLY',weekStarts:'MONDAY',receiptCutoff:'WEDNESDAY',instructionDay:'THURSDAY',nextMonthFunding:'THIRD_THURSDAY',lateMonthFundsPolicy:'NEXT_WEEK'},weeklySlots:weeklySlots(c,r.actions),weeklyInstructions:weeklyInstructions(c,r.actions),fundingChecks:r.fundingChecks.map(x=>({...x,date:ISO(x.date),withdrawalDate:ISO(x.withdrawalDate)})),fundingCheckpointSummary:{applicable:r.fundingChecks.length,covered:r.fundingChecks.filter(x=>x.gap===0).length,missed:r.fundingChecks.filter(x=>x.gap>0).length,notApplicable:r.monthly.filter(x=>x.fundingDate==null).map(x=>({withdrawalDate:ISO(x.date),nominalCheckpoint:ISO(x.nominalFundingDate),reason:'Checkpoint precedes planning start'})),totalGap:r.fundingGap},placementPayoutBufferCents:1,needRounding:c.needRounding,unit:'integer cents',plannedActionsUnit:'currency units; rate in annual percent',plannedActionsColumns:['date','action','fromBank','toBank','amount','rate','lockedTotal'],plannedActionsDateConvention:'ISO YYYY-MM-DD. Transfers: departure date, or latest constituent departure date if weekly aggregated. Placements: verified instruction date (latest constituent instruction when contracts are merged). Maturities: local release date. Other savings movements: individual departure date. Remains: projection end date.',plannedActionsLockedTotal:'All banks: locked principal (modeled carrying value for known-payout-only deposits) after this action, including maturity processing until local release; excludes accrued interest, pending openings and transit.',plannedActionsTransferAggregation:'Ordinary transfer departures only, summed by ISO week and ordered source/destination account IDs. Date and lockedTotal are from the latest constituent transfer (ledger order breaks ties). Savings withdrawals, top-ups and closures are not grouped. Exact individual dates and amounts remain in ledger; weekly transfer aggregation is reporting only.',plannedActions:PLANNED_ACTIONS(c,r),currency:c.currency,firstWithdrawalDate:ISO(c.first),planningStartDate:ISO(c.start),endDate:ISO(c.end),horizon:c.horizonMonths,runway:r.runway,baselineRunway:baseline.runway,firstGap:r.firstGap?{...r.firstGap,date:ISO(r.firstGap.date)}:null,gaps:r.gaps.map(x=>({...x,date:ISO(x.date)})),totalGap:r.totalGap,bank0Reserve:c.reserve,bank0ReserveAccounts:c.reserveAccounts,bank0ReservePreferredAccount:c.reserveDestination,openingBank0Reserve:c.reserveAccounts.reduce((n,id)=>n+c.accounts[id].opening,0),endingBank0Reserve:c.reserveAccounts.reduce((n,id)=>n+r.cash[id],0),bank0ReserveTolerance:c.reserveTol,minBank0Transfer:c.minTransfer,minimumTransferCleanup:cleanup.diagnostics,reserveChecks:r.reserveChecks.map(x=>({...x,date:ISO(x.date)})),reserveGapTotal:r.reserveTotal,reserveOutsideTolerance:r.reserveOutside.length,reserveDaysBelow:r.reserveDaysBelow,reserveDaysOutsideTolerance:r.reserveDaysOutsideTolerance,reserveWorstDeficit:r.reserveWorstDeficit,opening:r.opening,openingSnapshot:r.openingSnapshot,cashAtPlanning:r.cashAtPlanning,openingBank0Cash:c.accounts['bank0-cash'].opening,openingOvernightCash:Object.keys(c.savingsMap).reduce((n,id)=>n+c.accounts[id].opening,0),overnightEnabled:Object.keys(c.savingsMap).length>0,overnightName:'Accessible savings accounts',savingsAccounts:Object.values(c.savingsMap).map(o=>({id:o.id,name:o.name,bank:c.bankMap[o.bankId].name,opening:c.accounts[o.id].opening,ending:r.cash[o.id],accrued:Math.round(r.savingsState[o.id].accrued),credited:r.savingsState[o.id].credited,belowClosureThreshold:r.cash[o.id]>0&&r.cash[o.id]<100})),placementDay:c.placementDay,snapshotDate:ISO(c.snap),overnightToBank0:r.ledger.filter(e=>e.type==='transfer settlement'&&c.savingsMap[e.from]&&e.to==='bank0-cash').reduce((n,e)=>n+e.amount,0),ending:r.ending,interest:r.interest,external:r.external,spent:r.spent,reconciliation:r.reconciliation,cash:r.cash,locked:r.locked,lockedValue:r.lockedValue,pending:r.pending,inTransit:r.inTransit,accrued:r.accrued,overnightCredited:r.lastCredit,capFlags:r.capFlags,baselineCapFlags:baseline.capFlags,capRelief:{transfers:r.actions.filter(a=>a.capRelief).map(a=>({from:a.from,to:a.to,amount:a.amount,date:ISO(a.date),arrival:ISO(route(c,a.from,a.to,a.date))})),closingBreaches:CAP_SUMMARY(c,r),originalFlags:search.diagnostics.originalCapFlags||[],attempts:search.diagnostics.capRelief?.attempts||0,limited:!!search.diagnostics.capRelief?.limited},reserveDaysAfterRunway:r.firstGap&&r.reserveDailyGaps?Array.from(r.reserveDailyGaps.slice(r.firstGap.date-c.snap)).filter(x=>x>c.reserveTol).length:0,unknownExposure:init.unknown,errors:r.errors,monthly,ledger:r.ledger,actions,bucketAudit:r.bucketHistory.map(b=>({...b,date:ISO(b.date),eligibleInstructionDate:ISO(batchDate(Math.max(c.start,b.date))),eligibleWeek:weekId(batchDate(Math.max(c.start,b.date)))})),bucketAllocations:Object.entries(r.bucketUses).map(([actionId,lots])=>({actionId,lots:lots.map(b=>({...b,date:ISO(b.date)}))})),smallBuckets:SWEEP_SMALL_BUCKETS(c,r),overnightBucket:PROMOTE_OVERNIGHT(c,r),search:{diagnostics:search.diagnostics,attempts:search.attempts,accepted:search.accepted,budget:c.searchBudget,limited:search.limited,status:r.errors.length?'Verification failed':search.limited?'Primary safety limit reached; search incomplete; best verified plan':search.diagnostics.primaryFallback?'Primary ladder did not beat cash benchmark; benchmark retained':r.runway===c.horizonMonths&&r.gaps.length===0?'Withdrawal horizon covered'+(r.fundingChecks.some(x=>x.gap>0)?'; early funding checkpoint exceptions remain':'')+(search.diagnostics.idleInvestmentsAccepted?'; surplus interest search completed':'')+(search.diagnostics.idleInvestmentLimited?'; surplus search budget exhausted':'')+(r.reserveOutside.length||r.reserveDaysOutsideTolerance?'; reserve exceptions remain':'')+(CAP_SUMMARY(c,r).length?'; bank/group cap exceptions remain':r.capFlags.length?'; historical or intraday cap warnings retained':''):search.limited?'Primary safety limit reached; search incomplete; best verified plan':'Best verified plan; chronological bucket heuristic, not proven optimal'},assumptions:['After savings and fixed-deposit allocation, a bounded recovery pass revisits the first missed withdrawal using actual settled cash, including newly credited savings interest. It uses latest feasible dispatch dates and verifies earlier withdrawals, caps and cash conservation; reserve may be consumed to extend runway.','After primary allocation, an independent optional reinvestment pass tests cash not needed during a proposed contract. When a funding gap exists, candidate proceeds must settle in time to help the first gap; it may extend runway in single fixed-term contracts returning to their source via reference accounts. Every candidate must preserve withdrawals, reserve and cap exposure; contracts must settle within the horizon. This is not a global maximum-interest guarantee.','Cap relief attempts to redistribute settled cash from over-limit banks or groups to explicitly capped destinations with headroom; it preserves verified withdrawals and reserve, including settlement delays. Historical exposure flags remain visible even after corrective transfers. Unresolved cap excess is not a funded-horizon success. Transfers are bounded and not a proof of maximum feasible redistribution.','Minimum discretionary transfer into Bank0: '+M(c.minTransfer)+' '+c.currency+'. The final verified cleanup combines compatible transfers, retains unnecessary small amounts in their source buckets within configured tolerances, raises necessary transfers to the minimum where feasible, or substitutes funding from another account with sufficient settled capital. Applies to current and savings accounts at Bank0, including accessible savings withdrawals and reference-bank routes. Exceptions remain visible. Contractual maturities and placement funding are not subject to this preference.','Settled ordinary cash buckets are used first for funding gaps; accessible savings are next in ascending interest-rate order, subject to actual notice/access/settlement routes. Eligible protected Bank0 reserve is used last. Savings drawdowns reserved for mandatory requirements are not replaced with fixed placements. Verified cash transfers remain dated; unallocated surplus stays in its source bucket until allocated. Within the preferred slack band (maxSlackMonths × 30.5 days), fixed chains are ranked by principal saved before slack; outside it, shorter slack is preferred. The band is a preference, not a hard exclusion.','Bank0 reserve includes settled current-account cash and same-bank at-call savings with zero notice and zero outgoing delay. Other banks, weekly-access accounts, delayed-access savings, in-transit funds and uncredited interest do not count. The preferred reserve destination is the highest-rate eligible savings account, or Bank0 cash if none qualifies. It is a standing minimum, not a withdrawal. The search aims for the full reserve; tolerance only classifies reserve deficits. Withdrawal coverage has priority. Reserve funding is evaluated at planning start, after mandatory Bank0 debits, and at month end; daily end balances also affect plan comparison. Reserve gaps never count as unpaid withdrawals.','Monthly need rounding: '+({CENTS:'Exact cents',NEAREST:'Nearest whole currency unit',CEILING:'Round up to whole currency unit'}[c.needRounding])+'. Applies only to extrapolated later withdrawals, not the initial need or explicit monthly overrides. Deposit principal, payout, balances and other cash flows remain in cents.',c.sameDayBeforeCutoff?'Same-day credits assumed cleared before cutoff (new fixed placements remain after mandatory debits).':'Same-day receipts after mandatory debits; only previously cleared funds pay that date.','Calendar or weekday-only settlement; no bank holiday calendar. Reference-bank routes traverse each configured hop. Intermediate pass-through funds are treated as in transit, not as separate available cash; configured transfer overrides replace one hop, never the entire multi-hop route.','Quoted deposit rates held constant within their availability dates; central bank events are reference only.','Interest rates are nonnegative; fixed payouts use full-month formulas and interpolated partial months. Quarterly compounding uses the nominal annual rate divided by four at each three-month anniversary, with simple prorating for the remaining partial quarter and cent rounding at maturity (not at each quarterly capitalization). Overnight daily accrual starts at snapshot; prior uncredited interest is not inferred.','Known maturity-only rows have unknown principal/exposure unless supplied; realized interest and asset reconciliation use their known payout as opening carrying value.','Settled cash is tracked in FIFO buckets by account and actual receipt date. Surplus remains in the FIFO bucket at its physical source account, available for weekly investment batches or later funding needs. Direct Bank0 transfers are kept at their latest feasible dispatch dates, not advanced to the original cash receipt date. Small delayed residual fragments whose maximum modeled incremental interest is at most the configured dust threshold can be used for a dated Bank0 funding need instead of a separate deposit, subject to replay. Unallocated terminal source cash is reported rather than automatically swept. Cash carried forward reduces the uncovered requirement, never the gross scheduled withdrawal.','Weekly allocation: ISO weeks start Monday. Receipts through Wednesday close qualify for Thursday instructions; later receipts move to the next Thursday without changing ledger arrival dates. The preceding month’s third Thursday is the next withdrawal funding checkpoint (close of day). If it precedes planning start, no retrospective checkpoint is imposed. Actual monthly withdrawals remain on the first. Direct funding prefers weekly instructions; urgent or late-arriving funds may use exact-date transfers to preserve the runway. Exact transfer, opening and maturity dates remain in the verification ledger. Compatible contracts across all chain legs may be consolidated across different future targets only if replay preserves obligations, reserve and caps; a bounded one-cent allowance per eliminated contract permits insignificant payout and already-unfunded obligation differences; no newly missed withdrawal or previously met funding checkpoint, reserve tolerance crossing, overdraft, cap violation or missing cash is permitted. An already missed checkpoint may worsen only by the bounded rounding allowance. Later cent-sized transfers or placements may be resized and independently replayed. No public-holiday calendar is included.','Fixed chains have at most two legs. Multiple accessible savings accounts support explicit top-ups and withdrawals and a bounded parking pass; general mixed access/fixed chain search is not implemented. Small savings residuals carry forward in active accounts. A terminal depleted account may pay its remaining credited balance into its immediate reference cash account; closure requires no later top-up, payable accrued interest or planned withdrawal. Interest credit dates and access rules are retained; actual contractual closure is not assumed.','Search compares bounded candidate replays and a cash-only baseline; no claim of maximum possible runway. No arrears or automatic tax calculations. Held-for tags identify target obligations; FIFO cash-lot depletion is independently reconciled against physical cash. Primary allocation visits every dated target chronologically, uses unallocated cash lots, reverse-calculated principal and prefix replay. The cash-only schedule is an independent benchmark, not an allocation queue. Optional search has a separate budget. For each source-week group up to eight best ranked paths are replayed (and one smaller alternative per path); deferred candidate counts are recorded. Partial placements below 5% of a target are deferred unless they fully cover the remaining target. This affects investment candidates only, never direct mandatory funding. A primary safety-limit stop or benchmark fallback is explicitly diagnosed. No claim of global optimality.']};}
function PLAN(input,notify=()=>{}){
 notify({stage:'Validating inputs and building calendar',percent:1});let c=NORMALIZE(input),cal=BUILD_CALENDAR(c),init=INIT_STATE(c,cal);
 const days=c.end-c.snap+1,opening=Object.values(c.accounts).reduce((n,a)=>n+a.opening,0)+init.known.reduce((n,p)=>n+p.principal,0);
 const limit=days*Math.max(160,Math.min(420,c.horizonMonths*3+60));
 c.work={limit,phaseLimit:limit,days:0,replays:0,stage:'Initial cash benchmark',stages:{},stops:[],quantum:precisionForVolume(opening),verifying:false};
 let raw=REPLAY(c,cal,init,[]);
 // The cash baseline is mandatory, bounded by the same budget, and returned even on an incomplete search.
 setPhase(c,'Cash-only benchmark transfers',notify,days*Math.min(100,Math.max(24,c.horizonMonths)),5);
 let b=DIRECT_CASH_FALLBACK(c,cal,init,raw,Math.min(100,Math.max(24,c.horizonMonths)),(done,total,attempts,date)=>notify({stage:'Cash-only benchmark transfers',percent:5+20*done/Math.max(1,total),processed:done,total,unit:'requirements',target:date,cashAttempts:attempts}));
 if(b.limited)c.work.stops.push('cash-only benchmark limit');
 let baseline=b.plan;
 let capRepair={plan:baseline,attempts:0,accepted:0,amount:0,limited:false};
 // Advance the primary pointer. Reserve at least one full replay to verify the prefix.
 setPhase(c,'Constructing weekly FIFORev deposit ladder',notify,Math.max(days*2,c.work.limit-c.work.days-days*60),30);
 let search=ALLOCATE_BUCKETS(c,cal,init,baseline,notify);
 if(search.limited)c.work.stops.push('primary allocation limit');
 search.diagnostics={...search.diagnostics,originalCapFlags:raw.capFlags};
 const phase=(name,n,p,fn)=>{search=boundedPhase(c,name,notify,days*n,p,search,()=>fn(search));};
 phase('Recovering runway',12,81,x=>RECOVER_RUNWAY(c,cal,init,baseline,x,notify));
 // A single consolidation pass; do not repeatedly restart the same search.
 phase('Consolidating weekly contracts',20,84,x=>CONSOLIDATE_BATCH(c,cal,init,baseline,x,notify));
 if(!search.limited&&c.searchBudget>0){
  // Idle contracts can extend a short runway; reserve more work for that case
  // than for secondary interest optimisation of a fully funded horizon.
  phase('Optimizing interest on idle cash',search.best.runway<c.horizonMonths?80:12,87,x=>INVEST_IDLE_CASH(c,cal,init,baseline,x,notify));
  if(search.diagnostics.idleInvestmentLimited)c.work.stops.push('idle investment cutoff');
  if(search.diagnostics.idleInvestmentsAccepted)phase('Recovering runway from accepted interest',16,89,x=>RECOVER_RUNWAY(c,cal,init,baseline,x,notify));
 }
 phase('Verifying week-three funding checkpoints',12,91,x=>{let k=RECOVER_CHECKPOINTS(c,cal,init,x.best,notify);return {...x,best:k.best,diagnostics:{...x.diagnostics,checkpointRecovery:{trials:k.trials,accepted:k.accepted,limited:k.limited}}};});
 // Redistribute settled surplus only after runway and investment allocation.
 capRepair=boundedPhase(c,'Redistributing excess bank balances',notify,days*18,91,capRepair,()=>CAP_RELIEF(c,cal,init,search.best,notify));
 if(capRepair.accepted)search.best=capRepair.plan;
 search.diagnostics={...search.diagnostics,capRelief:{attempts:capRepair.attempts,accepted:capRepair.accepted,amount:capRepair.amount,limited:!!capRepair.limited}};
 // One final bounded pass after all allocation/repair phases. Use only remaining
 // work from the existing total budget; never discard an accepted final merge.
 phase('Consolidating final contracts',24,92,x=>CONSOLIDATE_BATCH(c,cal,init,baseline,x,notify,true));
 // The cutoff is never a relaxation of feasibility. Preserve a verified incumbent.
 search.limited=search.limited||c.work.stops.length>0;
 c.work.verifying=true;c.work.stage='Final independent verification';let searchDays=c.work.days,searchReplays=c.work.replays;
 notify({stage:'Final independent verification',percent:92,runway:search.best.runway,attempts:search.attempts});let result=BUILD_OUTPUT(c,cal,init,baseline,search,notify);
 result.search.diagnostics.computation={version:'35.3',openingCapitalCents:opening,interestRankingQuantumCents:c.work.quantum,ledgerDayBudget:c.work.limit,searchLedgerDays:searchDays,searchReplays,verificationReplays:c.work.replays-searchReplays,stages:c.work.stages,stops:c.work.stops,capReliefLimited:!!capRepair.limited};
 result.assumptions=result.assumptions.filter(x=>!x.startsWith('Minimum discretionary transfer into Bank0:')&&!x.startsWith('After savings and fixed-deposit allocation, a bounded recovery pass'));result.assumptions.push('Final contract consolidation pools explicitly assigned funding targets with a one-cent maturity buffer. For unknown target shares or intermediate legs, preserve original posted payouts. The final merge must not increase funding gaps; the earlier weekly pass may retain the existing bounded allowance only for already-unfunded requirements. No new missed withdrawal or funding checkpoint is permitted. Subject to the shared work budget.','Home Bank individual exposure cap is a non-blocking redistribution target; actual excess is reported. Other bank and group caps retain existing constraint checks. Small-transfer and small-savings cleanup is deferred in v35.3; exception rows remain visible.','v35.3: optional interest improvements use volume-dependent ranking precision (1–100 cents); contractual flows, actual funding, cap checks and reconciliation retain integer-cent precision. One shared ledger-day budget limits candidate replays. Optional searches may stop with unresolved improvements or constraint exceptions.');
 if(c.comparisonAudit){
 // Read-only view metadata from verified result, not a second optimization or simulation.
 result.viewContracts=init.known.map(p=>({id:p.id,kind:'existing',name:p.name,bank:p.bank,principal:p.principal,rate:p.rate,payout:p.payout,opening:ISO(p.start),maturity:ISO(p.maturity),release:ISO(p.local),arrival:ISO(p.arr),final:p.final,annual:p.annual.map(f=>({date:ISO(f.date),amount:f.amount}))}));
 for(const a of result.actions)if(a.kind==='chain')for(const l of a.legs)result.viewContracts.push({id:l.id,kind:'new',name:l.name,bank:l.bank,productId:l.product.id,term:l.product.termMonths,principal:l.principal,rate:l.rate,payout:l.payout,order:l.date,opening:l.start,maturity:l.maturity,release:l.local,arrival:l.releaseArrival,final:l.final,annual:l.annual});
 }if(c.rateCalendar){result.rateCalendarScenario=c.rateCalendar.scenario;result.assumptions=result.assumptions.map(x=>x.startsWith('Quoted deposit rates held constant')?'LiquiPlan monthly rate calendar: new fixed contracts lock the projected rate in their opening month; savings accrue daily at the applicable monthly rate. Existing contractual rates and payouts do not change. Before the first modeled month use the quoted rate; after the last use the final projected rate. Candidate funding/parking ordering remains heuristic.':x);}return result;
}
root.LP??={};
root.LP.fifoRev = Object.freeze({ version: 35.3, plan: PLAN, normalize: NORMALIZE, precisionForVolume });
})(typeof self !== 'undefined' ? self : globalThis);
