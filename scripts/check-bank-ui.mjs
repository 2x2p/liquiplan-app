// A browser-side smoke test, called by check.mjs. Uses only synthetic fixture data.
// Pass the function itself to page.evaluate (no dependencies inside the function).
export function bankUiSmoke() {
  const A=LP.app, $=id=>document.getElementById(id), results=[], orig=JSON.parse(JSON.stringify(A.state)), lang=A.lang, confirm=window.confirm;
  const check=(name,ok)=>{results.push({name,ok:!!ok});};
  const visible=id=>!!($(id)&&$(id).getClientRects().length&&getComputedStyle($(id)).visibility!=='hidden');
  const menu=id=>{if(!$('menuExport').classList.contains('open'))$('btnMenu').click();if(!visible(id))throw new Error('Hidden menu action: '+id);$(id).click();};
  const json=()=>JSON.parse($('modalText').value), close=()=>{$('modalClose').click();};
  const apply=obj=>{$('modalText').value=JSON.stringify(obj);$('modalApply').click();};
  const snapshot=()=>JSON.stringify(A.state);
  try {
    A.wizard.hide(); A.applyState(A.blankState(lang)); $('langEn').click();
    check('Export / Import is visible on the splash page',visible('btnMenu'));
    menu('btnImJson');apply(LP.presets.demo());check('full plan imports from splash',A.state.banks.length===5&&A.state.products.length===9&&A.state.existing.length===3&&!$('modal').classList.contains('open'));
    menu('btnBankExport');const cat=json();check('catalogue excludes balances and holdings',cat.banks.length===5&&cat.products.length===9&&!('giro' in cat)&&!('existing' in cat));close();
    menu('btnBankSingle');const sel=$('modalBankSelect');sel.value='demo-b';sel.dispatchEvent(new Event('change'));const single=json();check('one bank export includes only its products',single.banks.length===1&&single.products.length===3&&single.products.every(p=>p.bankId==='demo-b'));close();
    menu('btnHoldingsExport');const h=json();check('holdings export excludes catalogue and planning parameters',h.existing.length===3&&h.giro===5000&&!('products' in h)&&!('need' in h));close();
    const contracts=JSON.stringify(A.state.existing), origRate=A.state.products.find(p=>p.id===single.products[0].id).rate;
    single.products[0].rate=origRate+0.1;menu('btnBankMerge');window.confirm=()=>true;apply(single);check('merge preserves unrelated banks and contracts',A.state.banks.length===5&&A.state.products.length===9&&A.state.products.find(p=>p.id===single.products[0].id).rate===origRate+0.1&&JSON.stringify(A.state.existing)===contracts);
    menu('btnBankReplace');const before=snapshot();window.confirm=()=>true;apply(single);check('orphaning replace is rejected atomically',snapshot()===before&&$('modal').classList.contains('open'));close();
    menu('btnBankReplace');window.confirm=()=>false;apply(cat);check('cancel replace leaves plan untouched',snapshot()===before&&$('modal').classList.contains('open'));close();
    menu('btnHoldingsImport');window.confirm=()=>true;apply(h);check('holdings reimport preserves catalogue rates',A.state.products.find(p=>p.id===single.products[0].id).rate===origRate+0.1&&JSON.stringify(A.state.existing)===contracts);
    A.wizard.show(3);check('bank editor and JSON menu visible in Setup',visible('wizard-bank-editor')&&visible('btnMenu')&&$('wizSteps').children.length===6);
    const editor=document.querySelector('#wizBody .bim-editor');if(!editor)throw new Error('Missing bank editor');
    check('distinct bank/product operation labels',editor.textContent.includes('Duplicate bank')&&editor.textContent.includes('Duplicate product')&&editor.textContent.includes('Remove bank')&&editor.textContent.includes('Remove product'));
    $('langDe').click();check('German bank operations translated',document.querySelector('#wizBody .bim-editor').textContent.includes('Bank duplizieren')&&document.querySelector('#wizBody .bim-editor').textContent.includes('Produkt duplizieren'));
    A.wizard.hide();check('same bank hierarchy in main drawer',document.querySelectorAll('#side .bim-editor details[data-bim-key^="b:"]:not(.bim-more)').length===5);
  } catch(e) {results.push({name:String(e.message||e),ok:false});}
  finally {window.confirm=confirm; if($('modal').classList.contains('open'))close();A.wizard.hide();A.applyState(orig);A.state.wizDone=orig.wizDone;$(lang==='en'?'langEn':'langDe').click();A.markStale();}
  return results;
}
