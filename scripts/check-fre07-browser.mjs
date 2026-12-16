// Full unchanged demo through the actual FIFORev worker, main UI and existing export menu.
// Network-independent: ECharts test doubles record supplied chart data rather than pixels.
export async function fre07Demo(){
 const A=LP.app,$=A.$,t=A.t,results=[];const check=(name,ok)=>results.push({name,ok:!!ok});
 const clone=x=>JSON.parse(JSON.stringify(x)),opts={};
 window.echarts={init(node){return {setOption(o){if(o.series)opts[node.id]=o;},clear(){delete opts[node.id];},resize(){}};}};
 const source=clone(LP.presets.demo()),snapshot=JSON.stringify(source);A.wizard.hide();A.applyState(source);$('langEn').click();
 $('freEngine').value='fifo';$('freEngine').dispatchEvent(new Event('change'));A.setCompareRates(false);
 const start=performance.now();await A.run();const ms=performance.now()-start,v=A.view;
 check('full unchanged demo produces FIFORev output',v?.engine==='fifo'&&v.P.H===120&&JSON.stringify(LP.presets.demo())===snapshot);
 if(v?.engine!=='fifo')return {results,ms,error:$('verifyError').textContent};
 const rows=A.buildActions(v),counts=Object.fromEntries(['place','mat','withdrawal','top-up','transfer','closure','remains'].map(k=>[k,rows.filter(r=>r.type===k).length]));
 check('full demo: headline by the app rule (51 months, to March 2031), FIFORev own count 53',v.sim.Tstar===50&&v.sim.nativeRunway===53&&v.sim.shortKind==='floor'&&v.sim.tranches.filter(t=>t.kind==='new').length===37&&Math.abs(v.sim.interestToT-4244.20)<.005);
 check('explicit funding movement rows populated',counts.transfer>0&&counts.withdrawal>0&&counts['top-up']===9);
 check('reported triple is one actual placement in the main UI',rows.filter(a=>a.type==='place'&&a.date==='2027-04-22'&&Math.abs(a.amount-4472.07)<.001).length===1&&!rows.some(a=>a.type==='place'&&a.date==='2027-04-22'&&Math.abs(a.amount-1490.69)<.001));
 const first=rows.find(x=>x.type==='transfer'&&x.role==='placement-funding');
 const placements=rows.filter(x=>first?.placementIds.includes(x.placementId));
 check('first funding instruction combines two savings transfers',first?.amount===21068.62&&first.date==='2027-01-07'&&first.debitDate==='2027-01-08'&&first.settlementDate==='2027-01-08'&&placements.length===2&&Math.abs(placements.reduce((n,x)=>n+x.amount,0)-first.amount)<.005&&placements.every(x=>x.bank===first.product&&x.fundingFromId==='lp-savings'));
 check('action table actually renders all movement types', ['withdrawal','transfer','top-up','closure'].every(k=>$('acts').querySelector('tr.'+k+' .tag')));
 for(const theme of ['light','dark']){
   document.documentElement.dataset.theme=theme;
   const colors=['withdrawal','transfer','top-up','closure'].map(k=>getComputedStyle($('acts').querySelector('tr.'+k+' .tag')).color);
   check(theme+' theme has four distinct action colors',new Set(colors).size===4);
 }
 document.documentElement.dataset.theme='light';
 check('result identity is visible, diagnostic card is collapsed',!$('freResultLine').classList.contains('hide')&&$('freResultIdentity').textContent===t('fre_shown',{e:t('fre_nameFifo')})&&!$('freResults').open&&$('freViewControl').classList.contains('hide'));
 $('freResults').open=true;check('diagnostics still available when expanded',$('frePanels').textContent.includes(t('fre_compat'))&&$('frePanels').textContent.includes('FIFORev 35.3'));
 check('bank over its limit is a visible note above the tiles',!$('freNote').classList.contains('hide')&&$('freNote').textContent.includes(t('fre_notesTitle'))&&$('solverText').textContent.startsWith(t('fre_verifiedNotes').charAt(0).toUpperCase()+t('fre_verifiedNotes').slice(1)));$('freResults').open=false;
 $('freEngine').value='milp';$('freEngine').dispatchEvent(new Event('change'));check('next-run engine selector does not mislabel displayed result',$('freResultIdentity').textContent.includes('FIFORev'));
 $('actShowMat').checked=false;$('actShowMat').dispatchEvent(new Event('change'));check('hiding maturities does not hide transfers',!$('acts').querySelector('tr.mat')&&$('acts').querySelector('tr.transfer'));$('actShowMat').checked=true;$('actShowMat').dispatchEvent(new Event('change'));
 let captured;const save=A.saveFile;A.saveFile=(n,d)=>{captured=JSON.parse(d);};$('btnMenu').click();$('btnDlResultJson').click();A.saveFile=save;
 check('existing import/export menu exports the same explicit funding instructions',!document.getElementById('freDownload')&&captured?.results[0].output.actions.some(x=>x.type==='transfer'&&x.placementIds?.length===2)&&captured.results[0].output.actions.length===rows.length);
 check('withdrawals are external payments only',rows.filter(x=>x.type==='withdrawal').every(x=>x.external&&x.role==='external-payment'&&x.to===null&&x.amount>0)&&Math.abs(rows.filter(x=>x.type==='withdrawal').reduce((n,x)=>n+x.amount,0)-v.sim.paidNeed.reduce((n,x)=>n+x,0)-v.sim.paidOut.reduce((n,x)=>n+x,0))<.005);
 check('dates are concise and no extra action detail lines',$('acts').querySelectorAll('.action-detail').length===0&&[...$('acts').querySelectorAll('.grp-when')].every(x=>/^\d{2}\.\d{2}\.\d{4}$/.test(x.textContent)));
 check('all monthly waterfall values still reconcile',v.sim.s.every((s,i)=>Math.abs(s-((i?v.sim.s[i-1]:v.P.s0)+v.sim.actualIn[i]+v.sim.intTG[i]+v.sim.trCash[i]-v.sim.paidNeed[i]-v.sim.paidOut[i]-v.sim.place[i]+v.sim.transitChange[i]))<.005));
 $('langDe').click();check('German action chips and dates translated',$('acts').querySelector('tr.withdrawal .tag').textContent==='Abhebung'&&$('acts').querySelector('tr.transfer .tag').textContent==='Überweisung'&&$('freResultIdentity').textContent==='Angezeigtes Ergebnis: FIFORev');
 $('langEn').click();$('freEngine').value='fifo';$('freEngine').dispatchEvent(new Event('change'));
 return {results,ms,counts,runway:v.sim.Tstar+1,interest:v.sim.interestToT};
}
