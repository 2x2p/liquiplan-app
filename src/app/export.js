/* ===== export.js: saving files, "HTML herunterladen" and the Excel download ===== */
(function () {
  'use strict';
  var LP = window.LP, A = LP.app, C = LP.core, $ = A.$, el = A.el, t = A.t;

  var TITLE = 'Liquiditätsplaner – Festgeld-Leiter mit Überlebenshorizont';

  // ---------- saving files: Claude's download capability when the page runs as an artifact, a normal download otherwise ----------
  var inArtifact = false, dlCap = Promise.resolve(null);
  try { if (window.claude && typeof window.claude.use === 'function') { inArtifact = true; dlCap = Promise.resolve(window.claude.use('downloads')).catch(function () { return null; }); } } catch (e) { /* not an artifact */ }
  A.saveFile = async function (name, data, mime) {
    if (inArtifact) {
      var cap = await dlCap; // the viewer's save dialog; null when this view cannot offer it
      if (cap) {
        try { await cap.save({ filename: name, data: data }); A.toast(t('savedOk', { f: name })); }
        catch (e) { if (!e || e.code !== 'declined') A.toast(t('saveFail', { e: (e && (e.message || e.code)) || '?' }), true); }
        return;
      }
    }
    try {
      var blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
      var url = URL.createObjectURL(blob), a = el('a', { href: url, download: name, style: 'display:none' });
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      A.toast(t('saved', { f: name }));
    } catch (e2) { A.toast(t('saveFail', { e: String(e2 && e2.message || e2) }), true); }
  };
  function stamp() { var d = new Date(); return d.getFullYear() + C.pad(d.getMonth() + 1) + C.pad(d.getDate()); }

  // ---------- "HTML herunterladen": the page itself with the current state embedded ----------
  A.buildHtml = function () {
    var payload = JSON.stringify({ docId: 'd' + Date.now().toString(36), savedAt: new Date().toISOString(), state: A.state }).replace(/</g, '\\u003c');
    var close = '</' + 'script>', parts = ['src-core', 'src-presets', 'src-solver', 'src-fiforev', 'src-app'].map(function (id) { return '<script id="' + id + '">' + $(id).textContent + close; });
    return '<!DOCTYPE html>\n<html lang="' + A.lang + '">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + TITLE + '</title>\n' +
      '<script id="src-theme">' + $('src-theme').textContent + close + '\n<style id="css">' + $('css').textContent + '</style>\n<script src="' + A.CDN.echarts + '" async onload="window.__echartsReady&&window.__echartsReady()">' + close + '\n</head>\n<body>\n<div id="app">' + A.skeleton + '</div>\n' +
      '<script id="embedded-state" type="application/json">' + payload + close + '\n' + parts.join('\n') + '\n</body>\n</html>\n';
  };

  // ---------- lazy libraries for the Excel export ----------
  var libs = {};
  function loadScript(url) {
    if (!libs[url]) libs[url] = new Promise(function (res, rej) { var s = el('script', { src: url }); s.onload = res; s.onerror = function () { delete libs[url]; rej(new Error(url.split('/').slice(-1)[0])); }; document.head.appendChild(s); });
    return libs[url];
  }
  A.excelJs = async function () { await loadScript(A.CDN.exceljs); if (!window.ExcelJS) throw new Error('ExcelJS'); }; // enough for the ladder spreadsheet
  A.xlsxLibs = async function () { await A.excelJs(); await loadScript(A.CDN.jszip); if (!window.JSZip) throw new Error('JSZip'); }; // the full workbook also needs JSZip
  function xlsxCtx(v, state) {
    var names = {}; ['events'].concat(C.SCENARIOS).forEach(function (sc) { names[sc] = t('sc_' + sc); });
    return { P: v.P, sim: v.sim, res: v.res, base: v.base, scen: v.scen || {}, scenNames: names, state: state, lang: A.lang };
  }
  A.exportXlsx = async function () {
    if (!A.view) { A.toast(t('v_hint'), true); return; }
    var no = A.ladXlsxBlock(); if (no === 'fre_xlsxFifo' || no === 'fre_xlsxPending') { A.toast(t(no), true); return; } // a plan from FIFORev, or contracts the workbook cannot show yet
    A.toast(t('xl_building'));
    try { await A.xlsxLibs(); } catch (e) { A.toast(t('libFail', { l: e.message }), true); return; }
    try {
      var r = await LP.xlsx.build(xlsxCtx(A.view, A.state), window.ExcelJS, window.JSZip);
      await A.saveFile('Liquiditaetsplan_' + stamp() + '.xlsx', new Blob([r.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    } catch (e2) { A.toast(t('saveFail', { e: String(e2 && e2.message || e2) }), true); }
  };

  // ---------- the ladder as a small spreadsheet (the Download button of the ladder card) ----------
  function ladderCtx(v) { return { P: v.P, sim: v.sim, t: t, lang: A.lang, scenName: t('sc_' + v.P.scenario), created: new Date() }; }
  A.exportLadderXlsx = async function () {
    var why = A.ladXlsxBlock(); if (why) { A.toast(t(why)); return; } // ladder.js: no result, a run in progress, or results out of date
    var v = A.view; A.toast(t('lx_building'));
    try { await A.excelJs(); } catch (e) { A.toast(t('libFail', { l: e.message }), true); return; }
    await new Promise(function (res) { setTimeout(res, 30); }); // let the toast appear before the main thread is busy
    why = A.ladXlsxBlock(); if (why || v !== A.view) { A.toast(t(why || 'lx_stale')); return; } // the result changed meanwhile
    try {
      var r = await LP.ladderXlsx.build(ladderCtx(v), window.ExcelJS);
      await A.saveFile(t('lx_file') + '_' + stamp() + '.xlsx', new Blob([r.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    } catch (e2) { A.toast(t('saveFail', { e: String(e2 && e2.message || e2) }), true); }
  };

  A.stamp = stamp; A.xlsxCtx = xlsxCtx; A.ladderCtx = ladderCtx;
})();
