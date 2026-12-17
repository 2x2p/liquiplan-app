#!/usr/bin/env node
// Checks the app before a pull request: builds it, then drives dist/index.html in a headless browser.
//
//   node scripts/check.mjs                     Chromium, everything
//   node scripts/check.mjs --browser=webkit    or firefox, or all (one after the other)
//   node scripts/check.mjs --quick             without the in-app self-test
//   node scripts/check.mjs --update-baseline   write the plans of this build to scripts/baseline.json
//   node scripts/check.mjs --strict-links      README links that miss their symbol fail the check (otherwise warnings)
//
// What it checks:
//   1. the build (node build.mjs) succeeds;
//   2. in Node: de.js and en.js have the same keys, and no file in src/app/views/ writes words of its own as
//      tr('…', '…') or A.lang === 'de' ? '…' : '…' (a choice of locale such as 'de-DE' : 'en-GB' is fine);
//   3. in Node, side by side, one line each with its count: the bank input model, the FIFORev adapter, FIFORev's
//      reference cases, the financial checks of both methods, FIFORev's output projection and its full 120-month demo;
//   4. in the browser: the page loads from file:// without errors; the bank input, bank editor and import suites;
//   5. FIFORev's three browser suites (engine integration, rate comparison, the full demo through its worker), each in a
//      page of its own with the network blocked, as scripts/check-fre.mjs runs them: they swap the charts for stand-ins
//      and change the page's settings, and were written for the page without HiGHS;
//   6. every handbook chapter in both languages has no unresolved markup ([[key]], {term}, raw TeX), no broken #handbuch
//      link, no MathJax error, and the same section ids in both languages; a few fixed searches find what they should;
//   7. every example (LP.presetIds) is optimised; its plan must pass the app's own verification, and its T* and placements
//      must equal scripts/baseline.json (skipped with a note when HiGHS did not load: the fallback solver may differ).
//      Three examples are optimised a second time with a limit on the number of new deposits (LIMITS): the plan must keep
//      it, must not reach a later month than the plan without the limit, and must equal its own baseline entry. The demo
//      is optimised once more with its first holding maturing on 29 April 2027 with 3 processing days (PROC): verified,
//      equal to its baseline entry, and the payout lands in May;
//   8. the search without a time limit: one run that ends by itself with the plan of the usual budgets, and one that is
//      ended by hand and must keep a verified plan;
//   9. FIFORev (#freEngine "fifo"): every example it accepts is planned with it and must equal its entry under "fifo" in
//      scripts/baseline.json (T*, its own count, new deposits, digest, interest up to T* in cents) with a monthly waterfall
//      that reconciles; an example it refuses yields no result, a refusal box with the reasons in German and English, and
//      a badge that shows no failure;
//  10. the comparison ("both") on the demo: both results arrive, the picker switches without a new calculation, the
//      details panel shows the months of each single run and FIFORev's own count, and both plans equal their single runs;
//  11. runs that end otherwise, in a page of their own: a cancel (button and Escape) for each method, with and without an
//      earlier result, shows no error and puts the badge back; inputs prepare() refuses end every method's run with the
//      holding named in German and English, the earlier result kept, and the next press calculating; an out-of-date
//      FIFORev result fades with its notes; step by step says why it is not available for a FIFORev plan or the method
//      FIFORev, and with "both" runs and opens on the optimiser's result; the retirement example with "both" (FIFORev
//      refuses it) is the optimiser's run with its rate scenarios;
//  12. no sideways overflow at 360, 768 and 1440 px in the analysis, the wizard, the step-by-step view, the handbook, the
//      analysis with a FIFORev result, with FIFORev's refusal box and with the comparison's details panel open (German
//      and English), and in the toolbar while comparing at 1280 px in both languages; the toolbar is one row from 1360
//      to 1920 px, for one method and for two, in both languages; no gap between the handbook's pinned title and search
//      while a chapter scrolls;
//  13. the in-app self-test passes every line;
//  14. README links into the code such as [`name()`](src/app/x.js#L42) point at a line that contains the name;
//  15. CHANGELOG.md and the README's "What's new" are what scripts/changelog.mjs writes from the app's changelog.
//
// --update-baseline rewrites both parts of scripts/baseline.json (the optimiser's "presets" and FIFORev's "fifo"); with
// --browser=all every browser must give the same plans. scripts/check-fre.mjs is a quicker, offline run of the suites of
// 3. and 5. alone, in Chromium.
//
// Needs Playwright with its browsers, installed globally (npm i -g playwright; npx playwright install). The page loads its
// libraries (ECharts, HiGHS, MathJax, ExcelJS) from jsDelivr, so the check needs the network.

import { execSync, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { bankUiSmoke } from './check-bank-ui.mjs';
import { bankEditorSmoke } from './check-bank-editor.mjs';
import { bankImportSmoke } from './check-bank-import.mjs';
import { freBrowserSmoke } from './check-fre-browser.mjs';
import { fre07Demo } from './check-fre07-browser.mjs';
import { rateComparisonSmoke } from './check-rate-comparison.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist', 'index.html');
const BASELINE = join(ROOT, 'scripts', 'baseline.json');
const args = process.argv.slice(2);
const flag = (name) => args.includes('--' + name);
const opt = (name, dflt) => { const a = args.find((x) => x.startsWith('--' + name + '=')); return a ? a.split('=')[1] : dflt; };
const BROWSERS = opt('browser', 'chromium') === 'all' ? ['chromium', 'firefox', 'webkit'] : [opt('browser', 'chromium')];
const WIDTHS = [360, 768, 1440];
const LIMITS = { g: 4, demo: 6, ruhestand: 6 }; // examples that are also optimised with a limit on the number of new deposits
// an example optimised once more with its first holding moved and given processing days: the payout's month index
const PROC = { demo: { maturity: '2027-04-29', procDays: 3, start: '2027-01', due: 4 } };
const OFFLINE_SUITES = [['FIFORev engine integration', freBrowserSmoke], ['Rate comparison', rateComparisonSmoke], ['FIFORev full demo', fre07Demo]];

// ---------- reporting ----------
const failures = [], warnings = [], notes = [];
let passed = 0;
function section(title) { console.log('\n' + title); }
function check(ok, what, detail) {
  if (ok) { passed++; console.log('  ok    ' + what); } else { failures.push(what + (detail ? ': ' + detail : '')); console.log('  FAIL  ' + what + (detail ? ': ' + detail : '')); }
  return ok;
}
function note(text) { notes.push(text); console.log('  note  ' + text); }

// ---------- 1. build ----------
section('Build');
const build = spawnSync(process.execPath, [join(ROOT, 'build.mjs')], { cwd: ROOT, encoding: 'utf8' });
if (!check(build.status === 0, 'node build.mjs', (build.stderr || build.stdout).trim())) finish();
console.log('        ' + build.stdout.trim());

// ---------- 2. translations and the words of the views ----------
section('Translations');
{
  const sandbox = {}; sandbox.self = sandbox; vm.createContext(sandbox);
  for (const f of ['de', 'en']) vm.runInContext(readFileSync(join(ROOT, 'src/app/i18n', f + '.js'), 'utf8'), sandbox, { filename: f + '.js' });
  const { de, en } = sandbox.LP.i18n, dk = Object.keys(de), ek = Object.keys(en);
  const onlyDe = dk.filter((k) => !(k in en)), onlyEn = ek.filter((k) => !(k in de));
  check(!onlyDe.length && !onlyEn.length, `de.js and en.js have the same ${dk.length} keys`, [onlyDe.length && 'only in de: ' + onlyDe.join(', '), onlyEn.length && 'only in en: ' + onlyEn.join(', ')].filter(Boolean).join('; '));
  const views = readdirSync(join(ROOT, 'src/app/views')).filter((f) => f.endsWith('.js')).sort(), found = [];
  for (const f of views) found.push(...inlineLanguage(readFileSync(join(ROOT, 'src/app/views', f), 'utf8')).map((x) => `${f}:${x.line}: ${x.text}`));
  check(!found.length, `the ${views.length} files in src/app/views/ take their words from the language files (no tr('…','…'), no A.lang === 'de' ? '…' : '…')`, found.slice(0, 5).join('; ') + (found.length > 5 ? ` and ${found.length - 5} more` : ''));
}

// ---------- 3. the Node suites (no browser) ----------
// Run side by side; each is one line with the number of its "ok" lines. A suite that fails shows its last lines.
section('Node suites');
{
  const SUITES = [['bank input model', 'check-bank-model.mjs'], ['FIFORev adapter', 'check-fiforev-adapter.mjs'], ['FIFORev reference cases', 'check-fiforev.mjs'],
    ['financial checks of both methods','check-fre-financial.mjs'], ['FIFORev output projection', 'check-fre-output.mjs'], ['FIFORev full demo and work budgets', 'check-fiforev-performance.mjs']];
  const results = await Promise.all(SUITES.map(([, file]) => runNode(file)));
  SUITES.forEach(([label, file], i) => {
    const r = results[i], lines = r.out.split('\n'), n = lines.filter((l) => /^ok\b/.test(l)).length, skipped = lines.filter((l) => /^skip\b/.test(l)).length;
    const tail = (r.err.trim() || r.out.trim()).split('\n').slice(-4).join(' | ');
    check(r.code === 0 && n > 0, `${label} (${file}): ${n} checks${skipped ? `, ${skipped} skipped` : ''}, ${(r.ms / 1000).toFixed(1)} s`, r.code === 0 ? 'no "ok" line' : `exit ${r.code}: ${tail}`);
    if (skipped) note(`${file}: ${skipped} checks skipped (${(lines.find((l) => /^skip\b/.test(l)) || '').replace(/^skip\s+/, '')})`);
  });
}

// ---------- 4.–13. in the browser ----------
const pw = loadPlaywright();
const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : null;
// "fifo" comes before "presets" so that adding it left every line of the optimiser's entries as it was
const fresh = { note: 'T* and a digest (FNV-1a of JSON.stringify(res.placements)) per example under its default rate scenario, solved with HiGHS; "+maxN" is the same example with at most N new deposits. Rewrite with: node scripts/check.mjs --update-baseline',
  fifo: { note: 'FIFORev (#freEngine "fifo") per example under its default rate scenario: T* by the app\'s rule (view.sim.Tstar), FIFORev\'s own count of months (nativeRunway), new deposits, the digest of res.placements as above and the realised interest up to T* in cents; "refused" lists the blocking issues of an example FIFORev does not plan. The same in every browser.', presets: {} },
  presets: {} };
for (const name of BROWSERS) await inBrowser(name);
if (flag('update-baseline')) {
  if (Object.keys(fresh.presets).length && Object.keys(fresh.fifo.presets).length) { writeFileSync(BASELINE, JSON.stringify(fresh, null, 2) + '\n'); note('wrote ' + BASELINE.slice(ROOT.length + 1)); }
  else check(false, 'update the baseline', `${Object.keys(fresh.presets).length} plans solved with HiGHS, ${Object.keys(fresh.fifo.presets).length} FIFORev results: nothing written`);
}

// ---------- 14. README links ----------
section('README links into the code' + (flag('strict-links') ? '' : ' (warnings only; --strict-links makes them fail)'));
readmeLinks();

// ---------- 15. the changelog on GitHub ----------
section('Changelog in CHANGELOG.md and the README');
{
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'changelog.mjs'), '--check'], { cwd: ROOT, encoding: 'utf8' });
  check(r.status === 0, (r.stdout.trim() || 'CHANGELOG.md and README.md match src/app/i18n/changelog.js'), r.stderr.trim());
}
finish();

// ==================================================================================================================

function loadPlaywright() {
  let root = '';
  try { root = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* npm missing */ }
  try { return createRequire(import.meta.url)(join(root, 'playwright')); } catch {
    console.error('\nPlaywright was not found in the global node_modules (' + (root || 'npm root -g failed') + ').\n' +
      'Install it once with:  npm install -g playwright && npx playwright install chromium firefox webkit');
    process.exit(2);
  }
}

async function inBrowser(name) {
  const tag = (s) => `${s} [${name}]`;
  let browser;
  try { browser = await pw[name].launch(); } catch (e) { section(tag('Browser')); check(false, 'launch ' + name, e.message.split('\n')[0]); return; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  const url = pathToFileURL(DIST).href;
  const settle = (ms = 150) => page.waitForTimeout(ms);
  const typeset = () => page.waitForFunction(() => { const b = document.querySelector('#hbBody .th-body'); return !b || !b.classList.contains('th-wait'); }, null, { timeout: 30000 }).catch(() => {});
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const widths = async (what, prepare) => {
    const over = [];
    for (const w of WIDTHS) { await page.setViewportSize({ width: w, height: 900 }); await settle(250); if (prepare) await prepare(w); const o = await overflow(); if (o > 0) over.push(`${w}px: ${o}px too wide`); }
    await page.setViewportSize({ width: 1280, height: 900 }); await settle(200);
    check(!over.length, tag(`no sideways overflow in ${what} at ${WIDTHS.join(', ')} px`), over.join(', '));
  };

  try {
    section(tag('Page'));
    await page.goto(url); await settle(600);
    check(await page.evaluate(() => !!(window.LP && LP.app && LP.app.handbook)), tag('dist/index.html starts from file://'));

    section(tag('Bank input model UI'));
    for (const r of await page.evaluate(bankUiSmoke)) check(r.ok, tag(r.name));
    section(tag('Bank editor'));
    for (const r of await page.evaluate(bankEditorSmoke)) check(r.ok, tag(r.name));
    section(tag('Bank and holdings import'));
    for (const r of await page.evaluate(bankImportSmoke)) check(r.ok, tag(r.name));

    // ----- FIFORev's browser suites: each in a page of its own, offline -----
    // They replace window.echarts with stand-ins that record the chart options, stop and restart the solver's worker,
    // patch A.solveState and leave the page in English with other settings changed: in the page of this check that
    // would break every chart and step after them. They were written against the page without network (no HiGHS: the
    // optimiser is the embedded solver), so they run as scripts/check-fre.mjs runs them: a fresh context, network blocked.
    for (const [label, suite] of OFFLINE_SUITES) {
      section(tag(label + ' (offline)'));
      const c = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await c.route(/^https?:\/\//, (route) => route.abort());
      const p = await c.newPage(), errs = [];
      p.on('pageerror', (e) => errs.push(e.message));
      try {
        await p.goto(url); await p.waitForFunction(() => !!(window.LP && LP.app && LP.app.wizard), null, { timeout: 30000 });
        const out = await p.evaluate(suite), rows = Array.isArray(out) ? out : out.results;
        if (!check(Array.isArray(rows) && rows.length > 0, tag(`${label}: assertions returned`), 'none')) continue;
        for (const r of rows) check(r.ok, tag(`${label}: ${r.name.split('\n')[0]}`), r.ok ? '' : r.name.split('\n').slice(1, 3).join(' | '));
        check(!errs.length, tag(`${label}: no page errors`), errs.slice(0, 3).join(' | '));
      } catch (e) { check(false, tag(label), e.message.split('\n')[0]); } finally { await c.close(); }
    }

    // ----- handbook: every chapter, both languages -----
    section(tag('Handbook'));
    await page.evaluate(() => { location.hash = '#handbuch'; }); await settle(300);
    const ids = {};
    for (const lang of ['de', 'en']) {
      await page.evaluate((l) => document.getElementById(l === 'de' ? 'langDe' : 'langEn').click(), lang); await settle(200);
      const chapters = await page.evaluate(() => LP.app.handbook.chapters().map((c) => ({ id: c.id, kind: c.kind, sections: c.sections.map((s) => s.id) })));
      const known = new Map(chapters.map((c) => [c.id, new Set(c.sections)]));
      const problems = [];
      ids[lang] = chapters.map((c) => c.id + ': ' + c.sections.slice().sort().join(' ')).join('\n'); // sorted: the glossary is alphabetical per language
      for (const c of chapters) {
        await page.evaluate((id) => { location.hash = '#handbuch/' + id; }, c.id); await settle(60);
        if (c.kind === 'extra') await typeset();
        const r = await page.evaluate(() => {
          const body = document.getElementById('hbBody'), copy = body.cloneNode(true);
          copy.querySelectorAll('mjx-container, .th-eq, .th-m, code, kbd, .th-fig').forEach((n) => n.remove());
          const raw = copy.textContent.match(/\[\[[^\]]*\]\]|\{\w+(\|[^{}]*)?\}|\$[^$\s][^$]*\$|\\\(|\\\[/g) || [];
          const links = Array.from(document.querySelectorAll('#handbook a[href^="#handbuch"]')).map((a) => a.getAttribute('href'));
          const terms = Array.from(body.querySelectorAll('.term')).filter((n) => !LP.i18n.gloss[n.getAttribute('data-term')]).map((n) => n.getAttribute('data-term'));
          return { raw: raw.slice(0, 3), links, terms, mjErr: body.querySelectorAll('mjx-merror, [data-mjx-error]').length, mjFail: !!body.querySelector('.th-raw'), title: document.getElementById('hbChTitle').textContent };
        });
        if (r.raw.length) problems.push(`${c.id}: unresolved markup ${r.raw.join(' ')}`);
        if (r.terms.length) problems.push(`${c.id}: glossary terms without an entry ${r.terms.join(' ')}`);
        if (r.mjErr) problems.push(`${c.id}: ${r.mjErr} MathJax error(s)`);
        if (r.mjFail) problems.push(`${c.id}: MathJax did not load (no network?), the TeX stayed`);
        for (const href of new Set(r.links)) {
          const m = /^#handbuch(?:\/([a-z0-9-]+))?(?:\/([a-z0-9-]+))?\/?$/.exec(href);
          const a = m && m[1], b = m && m[2], inChapter = (id) => [...known.values()].some((s) => s.has(id));
          const fine = m && (!a || (known.has(a) ? (!b || known.get(a).has(b)) : (!b && inChapter(a))));
          if (!fine) problems.push(`${c.id}: broken link ${href}`);
        }
      }
      check(!problems.length, tag(`${chapters.length} chapters in ${lang === 'de' ? 'German' : 'English'}: markup, links, terms, formulas`), problems.join('; '));
    }
    check(ids.de === ids.en, tag('the same chapter and section ids in both languages'), diffLines(ids.de, ids.en));

    // ----- searches -----
    const SEARCHES = [['de', 'Download', 'howto/howto-ladder'], ['de', 'Simplex', 'th-lp/'], ['de', 'ueberlebenshorizont', 'glossary/gl-tstar'], ['de', 'Sockel', 'glossary/gl-sockel'], ['de', 'xqzvw', null],
      ['en', 'spreadsheet', 'howto/howto-ladder'], ['en', 'buffer', 'glossary/gl-sockel'], ['en', 'Simplex', 'th-lp/'], ['en', 'zzqqx', null]];
    const missed = [];
    for (const [lang, q, want] of SEARCHES) {
      await page.evaluate((l) => document.getElementById(l === 'de' ? 'langDe' : 'langEn').click(), lang); await settle(60);
      await page.fill('#hbQ', q); await settle(120);
      const r = await page.evaluate(() => { const h = LP.app.handbook.search(document.getElementById('hbQ').value.trim()); return { top: h[0] ? h[0].e.c.id + '/' + (h[0].e.s ? h[0].e.s.id : '') : null, empty: !document.getElementById('hbNone').classList.contains('hide') }; });
      if (want ? !(r.top && r.top.startsWith(want)) : !(r.top === null && r.empty)) missed.push(`${lang} "${q}" gave ${r.top || 'nothing'}, expected ${want || 'the empty state'}`);
    }
    await page.fill('#hbQ', ''); await page.evaluate(() => document.getElementById('langDe').click()); await settle(100);
    check(!missed.length, tag(`${SEARCHES.length} fixed searches`), missed.join('; '));
    await widths('the handbook (a theory chapter with its chart)', async () => { await page.evaluate(() => { location.hash = '#handbuch/th-lp'; }); await typeset(); });
    // the pinned blocks must meet or overlap: a gap of a fraction of a pixel lets the scrolling chapter show through
    const slits = [];
    for (const w of [768, 1440]) {
      await page.setViewportSize({ width: w, height: 900 }); await settle(250);
      await page.evaluate(() => { location.hash = '#handbuch/th-lp'; }); await typeset(); await page.evaluate(() => window.scrollTo(0, 700)); await settle(150);
      const g = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect(), top = r('.top'), head = r('.hb-head'), bar = r('.hb-bar');
        return { bar: bar.top - head.bottom, head: getComputedStyle(document.querySelector('.top')).position === 'sticky' ? head.top - top.bottom : 0 };
      });
      if (g.bar > 0.01) slits.push(`${w}px: ${g.bar.toFixed(2)}px between the title and the search`);
      if (g.head > 0.01) slits.push(`${w}px: ${g.head.toFixed(2)}px between the toolbar and the title`);
    }
    await page.evaluate(() => window.scrollTo(0, 0)); await page.setViewportSize({ width: 1280, height: 900 }); await settle(200);
    check(!slits.length, tag('no gap between the pinned blocks of the handbook while a chapter scrolls'), slits.join(', '));
    await page.click('#btnHandbook'); await settle(300); // "Analyse": back to the analysis

    // ----- the examples: optimise, verify, compare with the baseline -----
    section(tag('Plans'));
    const presets = await page.evaluate(() => ['g'].concat(LP.presetIds));
    const loadLegacyG = async () => { await page.evaluate(() => LP.app.applyState(LP.presets.g())); await settle(200); };
    await page.click('#emptyExample'); await settle(300);
    // optimises what is loaded and checks the plan; `limit`: the highest number of new deposits it may hold
    const plan = async (id, key, limit) => {
      await page.click('#btnOptimize');
      const done = await page.waitForFunction(() => LP.app.view && !LP.app.busy && !LP.app.stale, null, { timeout: 300000 }).then(() => true, () => false);
      if (!check(done, tag(`${key}: optimised`), 'no result within 5 minutes')) return;
      const r = await page.evaluate(() => {
        const v = LP.app.view, s = JSON.stringify(v.res.placements); let h = 2166136261;
        for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
        return { scenario: LP.app.state.rateScenario, solver: v.res.solver, Tstar: v.sim.Tstar, T: v.res.T, placements: v.res.placements.length, digest: h.toString(16).padStart(8, '0'), verified: LP.sim.verify(v.P, v.res).ok, free: v.res.free || null };
      });
      check(r.verified, tag(`${key} (${r.scenario}): the plan passes the verification, T* ${r.Tstar}, ${r.placements} placements, ${r.solver}`));
      if (limit != null) check(r.placements <= limit && (!r.free || r.Tstar <= r.free.T), tag(`${key}: at most ${limit} new deposits, and no later month than the plan without the limit` + (r.free ? ` (${r.free.n} deposits, T* ${r.free.T})` : '')), `${r.placements} deposits, T* ${r.Tstar}`);
      if (r.solver !== 'HiGHS') { note(tag(`${key}: solved by ${r.solver}, not HiGHS; baseline comparison skipped`)); return; }
      const entry = { rateScenario: r.scenario, Tstar: r.Tstar, T: r.T, placements: r.placements, digest: r.digest }, prev = fresh.presets[key];
      if (prev && JSON.stringify(prev) !== JSON.stringify(entry)) check(false, tag(`${key}: the same plan in every browser of this run`), `before ${JSON.stringify(prev)}, now ${JSON.stringify(entry)}`);
      fresh.presets[key] = entry;
      if (flag('update-baseline')) return;
      const b = baseline && baseline.presets[key];
      if (!b) { check(false, tag(`${key}: baseline`), 'no entry in scripts/baseline.json (run with --update-baseline)'); return; }
      check(b.rateScenario === r.scenario && b.Tstar === r.Tstar && b.digest === r.digest, tag(`${key}: same plan as the baseline`),
        `baseline T* ${b.Tstar} digest ${b.digest} (${b.rateScenario}), now T* ${r.Tstar} digest ${r.digest} (${r.scenario})`);
    };
    for (const id of presets) {
      if(id === 'g') await loadLegacyG(); else { await page.selectOption('#selPreset', id); await settle(200); }
      await plan(id, id, null);
      if (LIMITS[id]) { // the same example with a limit on the number of new deposits
        await page.evaluate((n) => LP.app.touch((st) => { st.trancheCap = { on: true, max: n }; }, true), LIMITS[id]); await settle(200);
        await plan(id, `${id}+max${LIMITS[id]}`, LIMITS[id]);
      }
      const pd = PROC[id];
      if (pd) { // the example again, its first holding maturing on pd.maturity with pd.procDays processing days
        const key = `${id}+proc${pd.procDays}`;
        await page.evaluate((x) => { LP.app.applyState(LP.presets[x.id]()); LP.app.touch((st) => { st.existing[0].maturity = x.maturity; st.existing[0].procDays = x.procDays; }, true); }, { id, ...pd }); await settle(200);
        await plan(id, key, null);
        const d = await page.evaluate(() => {
          const v = LP.app.view, x = LP.app.state.existing[0], tr = v && v.sim.tranches.find((t) => t.kind === 'existing' && t.id === x.id), e = v && v.P.existing.find((h) => h.id === x.id);
          return { start: LP.app.state.startDate, maturity: x.maturity, procDays: x.procDays, due: tr ? tr.due : null, contractT: e ? e.contractT : null, release: e && e.releaseDate ? LP.core.iso(e.releaseDate.y, e.releaseDate.m, e.releaseDate.d) : null };
        });
        check(d.start.startsWith(pd.start) && d.maturity === pd.maturity && d.procDays === pd.procDays && d.due === pd.due && d.contractT === pd.due - 1,
          tag(`${key}: the holding maturing on ${pd.maturity} pays out in month ${pd.due} of a plan from ${pd.start} (released ${d.release}), not in the month it matures`),
          `start ${d.start}, maturity ${d.maturity}, ${d.procDays} processing days, payout in month ${d.due}, contract month ${d.contractT}`);
      }
    }

    // ----- the search without a time limit: one that ends by itself, one that is ended by hand -----
    section(tag('Search without a time limit'));
    const result = () => page.waitForFunction(() => LP.app.view && !LP.app.busy && !LP.app.stale, null, { timeout: 300000 }).then(() => true, () => false);
    const state = () => page.evaluate(() => {
      const v = LP.app.view, s = JSON.stringify(v.res.placements); let h = 2166136261;
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
      return { solver: v.res.solver, Tstar: v.sim.Tstar, digest: h.toString(16).padStart(8, '0'), verified: LP.sim.verify(v.P, v.res).ok, ended: (v.res.stages || {}).unlimited || null, steps: v.res.trace ? v.res.trace.steps.length : 0 };
    });
    await loadLegacyG();
    await page.evaluate((n) => LP.app.touch((st) => { st.trancheCap = { on: true, max: n }; st.unlimited = true; }, true), LIMITS.g); await settle(200);
    await page.click('#btnOptimize');
    if (check(await result(), tag(`g+max${LIMITS.g}, without a time limit: ended by itself`), 'no result within 5 minutes')) {
      const r = await state(), b = baseline && baseline.presets[`g+max${LIMITS.g}`];
      check(r.verified && r.ended === 'complete' && (r.solver !== 'HiGHS' || flag('update-baseline') || !b || b.digest === r.digest), tag('the search was completed and the plan is the one of the usual budgets (it was proven best there already)'), `ended: ${r.ended}, digest ${r.digest}`);
    }
    await page.evaluate(() => LP.app.touch((st) => { st.trancheCap.on = false; }, true)); await settle(200);
    await page.click('#btnOptimize');
    const keep = await page.waitForFunction(() => !document.getElementById('runKeep').classList.contains('hide'), null, { timeout: 180000 }).then(() => true, () => false);
    if (check(keep, tag('g, without a time limit: the plan of the usual budgets is offered while the search goes on'), 'the button to keep the plan did not appear')) {
      await settle(2500); await page.click('#runKeep');
      if (check(await result(), tag('g: ended by hand'), 'no result within 5 minutes')) {
        const r = await state(), b = baseline && baseline.presets.g;
        check(r.verified && r.ended === 'stopped' && r.steps > 0 && (!b || r.Tstar >= b.Tstar), tag(`the best plan was kept: verified, T* ${r.Tstar}, with its step-by-step record`), `ended: ${r.ended}, verified ${r.verified}, T* ${r.Tstar}`);
      }
    }

    // ----- layout of the analysis, the wizard and the step-by-step view (with a result on screen) -----
    section(tag('Layout'));
    await widths('the analysis');
    await page.click('#btnWizard'); await settle(300);
    await widths('the wizard');
    await page.click('#btnWizard'); await settle(400);
    await page.click('#btnReplay'); await settle(500);
    await widths('the step-by-step view');
    await page.keyboard.press('Escape'); await settle(300);

    // ----- FIFORev: every example it accepts, compared with its own baseline; the ones it refuses -----
    section(tag('FIFORev plans'));
    const lang = (l) => page.evaluate((x) => document.getElementById(x === 'de' ? 'langDe' : 'langEn').click(), l).then(() => settle(150));
    const engine = async (kind) => { await page.selectOption('#freEngine', kind); await settle(100); };
    const load = async (id) => { if (id === 'g') await loadLegacyG(); else { await page.selectOption('#selPreset', id); await settle(200); } };
    const runAll = async () => { // starts a run and waits until it has finished (FIFORev, a comparison or a refusal)
      await page.click('#btnOptimize');
      return page.waitForFunction(() => !LP.app.busy, null, { timeout: 300000 }).then(() => true, () => false);
    };
    const single = {}; // this browser's FIFORev plans, for the comparison
    // records the entry for --update-baseline (the same in every browser of the run), else compares it with the baseline
    const baselineFifo = (id, entry) => {
      const prev = fresh.fifo.presets[id];
      if (prev && JSON.stringify(prev) !== JSON.stringify(entry)) check(false, tag(`${id}: FIFORev gives the same plan in every browser of this run`), `before ${JSON.stringify(prev)}, now ${JSON.stringify(entry)}`);
      fresh.fifo.presets[id] = entry;
      if (flag('update-baseline')) return;
      const b = baseline && baseline.fifo && baseline.fifo.presets[id];
      if (!b) { check(false, tag(`${id}: FIFORev baseline`), 'no entry under "fifo" in scripts/baseline.json (run with --update-baseline)'); return; }
      const diff = [...new Set([...Object.keys(b), ...Object.keys(entry)])].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(entry[k])).map((k) => `${k}: baseline ${JSON.stringify(b[k])}, now ${JSON.stringify(entry[k])}`);
      check(!diff.length, tag(`${id}: FIFORev's result is the baseline's` + (entry.refused ? ` (refused: ${entry.refused.join(', ')})` : ` (T* ${entry.Tstar}, own count ${entry.nativeRunway}, ${entry.placements} deposits, digest ${entry.digest})`)), diff.join('; '));
    };
    await engine('fifo');
    for (const id of presets) {
      await load(id);
      const blocked = await page.evaluate(() => { try { return LP.fifoRevAdapter.adapt(LP.app.state, { deferEngineValidation: true }).report.issues.filter((i) => i.severity === 'blocking').map((i) => i.code); } catch (e) { return ['unreadable: ' + e.message]; } });
      if (blocked.length) { // refused: nothing runs, the box above the tiles says why in the page's language, the badge is no failure
        await page.evaluate(() => { window.__before = LP.app.view; });
        await runAll(); await settle(200);
        const seen = [];
        for (const l of ['de', 'en']) {
          await lang(l);
          seen.push(await page.evaluate((l) => {
            const A = LP.app, box = document.getElementById('freRefusal'), badge = document.getElementById('solverBadge'), text = box.textContent;
            const issues = LP.fifoRevAdapter.adapt(A.state, { deferEngineValidation: true }).report.issues.filter((i) => i.severity === 'blocking');
            const other = LP.i18n[l === 'de' ? 'en' : 'de'];
            return { l, shown: !box.classList.contains('hide') && text.includes(A.t('fre_refuseTitle')) && issues.every((i) => text.includes(LP.views.freIssueText(i))),
              tax: !issues.some((i) => i.code === 'tax') || text.includes(A.t('fre_bl_tax', { g: A.t('f_taxOn') })), foreign: text.includes(other.fre_refuseTitle),
              noResult: A.view === window.__before && (!A.view || A.stale) && document.getElementById('runSheet').classList.contains('hide'),
              badge: !badge.classList.contains('err') && document.getElementById('solverText').textContent !== A.t('s_failed') && document.getElementById('verifyError').classList.contains('hide'), text: text.slice(0, 160) };
          }, l));
        }
        await lang('de');
        const bad = seen.filter((s) => !(s.shown && s.tax && !s.foreign && s.noResult && s.badge));
        check(!bad.length, tag(`${id}: refused by FIFORev (${blocked.join(', ')}); no result, the reasons in German and in English, the badge shows no failure`),
          bad.map((s) => `${s.l}: box ${s.shown}, tax reason ${s.tax}, other language ${s.foreign}, no result ${s.noResult}, badge ${s.badge}: "${s.text}"`).join('; '));
        baselineFifo(id, { refused: blocked });
        continue;
      }
      const ok = await runAll() && await page.waitForFunction(() => LP.app.view && LP.app.view.engine === 'fifo' && !LP.app.stale, null, { timeout: 5000 }).then(() => true, () => false);
      if (!check(ok, tag(`${id}: planned with FIFORev`), await page.evaluate(() => (document.getElementById('verifyError').textContent || 'no FIFORev result').slice(0, 200)))) continue;
      const r = await readPlan(page);
      single[id] = r;
      check(r.reconciles, tag(`${id} (${r.scenario}): FIFORev's monthly waterfall reconciles; ${r.Tstar + 1} months by the app's rule, ${r.nativeRunway} by its own count, ${r.placements} new deposits, interest ${(r.interestCents / 100).toFixed(2)}`));
      baselineFifo(id, { rateScenario: r.scenario, Tstar: r.Tstar, nativeRunway: r.nativeRunway, placements: r.placements, digest: r.digest, interestCents: r.interestCents });
    }
    // with a FIFORev result on screen; then with the refusal box (the example FIFORev refuses, loaded and run again)
    if (!await page.evaluate(() => !!(LP.app.view && LP.app.view.engine === 'fifo' && !LP.app.stale))) { await load(presets.find((id) => single[id]) || 'demo'); await runAll(); await settle(300); }
    await widths('the analysis with a FIFORev result');
    const refused = presets.find((id) => fresh.fifo.presets[id] && fresh.fifo.presets[id].refused);
    if (refused) {
      await load(refused); await runAll(); await settle(200);
      check(await page.evaluate(() => !document.getElementById('freRefusal').classList.contains('hide')), tag(`${refused}: the refusal box is showing`));
      await widths('the analysis with the refusal box');
    }

    // ----- the comparison: both methods in one run -----
    section(tag('Comparison of both methods'));
    await load('demo'); await engine('both');
    const both = await runAll();
    if (check(both && await page.evaluate(() => !LP.app.stale && !!LP.app.view), tag('demo with both methods: the run finished with a result'))) {
      const table = () => page.evaluate(() => {
        const A = LP.app, rows = {}, picker = document.getElementById('freView');
        for (const tr of document.querySelectorAll('#frePanels tbody tr')) rows[tr.querySelector('th').textContent] = Array.from(tr.querySelectorAll('td')).map((td) => td.textContent);
        const col = Array.from(document.querySelectorAll('#frePanels thead th')).slice(1).map((th) => th.textContent);
        return { rows, col, options: Array.from(picker.options).map((o) => o.value), months: rows[A.t('fre_rowMonths')], own: rows[A.t('fre_rowOwn')], status: rows[A.t('fre_rowStatus')],
          names: { milp: A.t('fre_nameMilp'), fifo: A.t('fre_nameFifo') }, done: A.t('fre_st_completed') };
      });
      const t0 = await table();
      check(t0.options.join() === 'milp,fifo' && t0.status && t0.status.every((s) => s === t0.done), tag('both results arrived: the picker offers both, the details panel says completed twice'), `picker ${t0.options.join()}, status ${t0.status}`);
      // the picker switches the result on screen without a new calculation
      const sw = await page.evaluate(() => { window.__milpView = LP.app.view; return { engine: LP.app.view.engine || 'milp', runId: LP.app.runId }; });
      await page.selectOption('#freView', 'fifo'); await settle(300);
      const fifoInCmp = await readPlan(page);
      const sw2 = await page.evaluate(() => ({ engine: LP.app.view.engine, runId: LP.app.runId, busy: LP.app.busy, sheet: !document.getElementById('runSheet').classList.contains('hide') }));
      await page.selectOption('#freView', 'milp'); await settle(300);
      const milpInCmp = await readPlan(page);
      const sw3 = await page.evaluate(() => ({ same: LP.app.view === window.__milpView, runId: LP.app.runId, busy: LP.app.busy }));
      check(sw.engine === 'milp' && sw2.engine === 'fifo' && sw3.same && sw.runId === sw2.runId && sw2.runId === sw3.runId && !sw2.busy && !sw2.sheet && !sw3.busy,
        tag('the picker switches between the two results without a new calculation'), JSON.stringify({ sw, sw2, sw3 }));
      // the details panel: the months of each single run, FIFORev's own count
      await page.evaluate(() => { document.getElementById('freResults').open = true; }); await settle(150);
      const months = await page.evaluate((x) => { const A = LP.app; return { milp: A.t('k_months', { n: x.milp }), fifo: A.t('k_months', { n: x.fifo }), own: A.t('k_months', { n: x.own }) }; },
        { milp: (fresh.presets.demo || (baseline && baseline.presets.demo) || {}).Tstar + 1, fifo: single.demo ? single.demo.Tstar + 1 : -1, own: single.demo ? single.demo.nativeRunway : -1 });
      const t1 = await table();
      check(t1.col.join() === [t1.names.milp, t1.names.fifo].join() && t1.months && t1.months[0] === months.milp && t1.months[1] === months.fifo && t1.own && t1.own[1] === months.own,
        tag(`the details panel shows the months of the single runs (optimiser ${months.milp}, FIFORev ${months.fifo}) and FIFORev's own count (${months.own})`),
        `columns ${t1.col}, months ${t1.months}, own count ${t1.own}`);
      const ref = flag('update-baseline') ? fresh.presets.demo : baseline && baseline.presets.demo, fref = single.demo;
      check(!!ref && milpInCmp.Tstar === ref.Tstar && milpInCmp.digest === ref.digest && milpInCmp.placements === ref.placements,
        tag("the optimiser's plan in the comparison is the demo's baseline plan"), `baseline T* ${ref && ref.Tstar} digest ${ref && ref.digest}, comparison T* ${milpInCmp.Tstar} digest ${milpInCmp.digest}`);
      check(!!fref && fifoInCmp.digest === fref.digest && fifoInCmp.Tstar === fref.Tstar && fifoInCmp.nativeRunway === fref.nativeRunway && fifoInCmp.interestCents === fref.interestCents,
        tag("FIFORev's plan in the comparison is the one of its single run"), `single ${fref && fref.digest}, comparison ${fifoInCmp.digest}`);
      // layout: the details panel open; the toolbar with the fourth select at 1280 px in both languages
      for (const l of ['de', 'en']) {
        await lang(l);
        await widths(`the comparison with its details panel open (${l === 'de' ? 'German' : 'English'})`, async () => { await page.evaluate(() => { document.getElementById('freResults').open = true; }); await settle(100); });
      }
      const bar = [];
      for (const l of ['de', 'en']) {
        await lang(l); await page.setViewportSize({ width: 1280, height: 900 }); await settle(250);
        const o = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, cmp: document.getElementById('app').classList.contains('cmp'),
          out: Array.from(document.querySelectorAll('.top button, .top select, .top label')).filter((n) => n.offsetParent && n.getBoundingClientRect().right > window.innerWidth + 0.5).map((n) => n.id || n.textContent.trim().slice(0, 20)) }));
        if (!o.cmp) bar.push(`${l}: the toolbar is not in comparison mode`);
        if (o.over > 0) bar.push(`${l}: ${o.over}px too wide`);
        if (o.out.length) bar.push(`${l}: past the right edge: ${o.out.join(', ')}`);
      }
      await lang('de');
      check(!bar.length, tag('no sideways overflow of the toolbar while comparing at 1280 px, in German and English'), bar.join('; '));
      await page.evaluate(() => { document.getElementById('freResults').open = false; });
      // where the toolbar is pinned it is one row: from 1360 px up to wide screens (the page is at most 1680 px wide),
      // for one method and while two are compared, in both languages
      const rows = [];
      for (const l of ['de', 'en']) {
        await lang(l);
        for (const e of ['both', 'milp']) {
          await page.selectOption('#freEngine', e); await settle(100);
          for (const w of [1360, 1440, 1599, 1600, 1680, 1920]) {
            await page.setViewportSize({ width: w, height: 900 }); await settle(120);
            const g = await page.evaluate(() => { const ys = Array.from(document.querySelectorAll('.top .ctl > *')).filter((n) => n.offsetParent).map((n) => Math.round(n.getBoundingClientRect().bottom)); return { lines: new Set(ys).size, h: Math.round(document.querySelector('.top').getBoundingClientRect().height) }; });
            if (g.lines > 1) rows.push(`${l}, ${e}, ${w} px: the controls stand on ${g.lines} lines (toolbar ${g.h} px high)`);
          }
        }
      }
      check(!rows.length, tag('the toolbar is one row from 1360 to 1920 px, for one method and for two, in German and English'), rows.join('; '));
      // below that the toolbar wraps; while comparing (one more control) the title gives way and two rows are enough
      const tall = [], barRows = () => page.evaluate(() => ({ lines: new Set(Array.from(document.querySelectorAll('.top .ctl > *')).filter((n) => n.offsetParent).map((n) => Math.round(n.getBoundingClientRect().bottom))).size, brand: !!document.querySelector('.top .brand').offsetParent }));
      for (const l of ['de', 'en']) {
        await lang(l);
        for (const w of [900, 1100, 1280, 1359]) {
          await page.setViewportSize({ width: w, height: 900 });
          await page.selectOption('#freEngine', 'both'); await settle(120); const g = await barRows();
          if (g.lines > 2 || g.brand) tall.push(`${l}, ${w} px: the controls stand on ${g.lines} lines${g.brand ? ', below the title' : ''}`);
        }
      }
      await lang('de'); await page.selectOption('#freEngine', 'both'); await page.setViewportSize({ width: 1280, height: 900 }); await settle(200);
      check(!tall.length, tag('from 900 to 1359 px the toolbar is at most two rows while comparing (the title gives way), in German and English'), tall.join('; '));
    }
    await engine('milp');

    // ----- runs that are cancelled, that fail, and step by step with each method: a page of their own -----
    await runEnds(browser, url, tag);

    // ----- the in-app self-test -----
    if (flag('quick')) note(tag('self-test skipped (--quick)'));
    else {
      section(tag('Self-test'));
      await page.evaluate(() => document.getElementById('btnSelftest').click());
      const done = await page.waitForFunction(() => { const b = document.getElementById('tests'), l = b.lastElementChild; return l && /^\d+\/\d+$/.test((l.querySelector('.pill') || {}).textContent || ''); }, null, { timeout: 400000 }).then(() => true, () => false);
      const r = await page.evaluate(() => { const rows = Array.from(document.getElementById('tests').children); const sum = rows.pop(); return { sum: sum ? sum.textContent : '', bad: rows.filter((n) => !n.querySelector('.pill.ok')).map((n) => n.textContent) }; });
      check(done && !r.bad.length, tag('in-app self-test: ' + (/(\d+\/\d+)/.exec(r.sum) || ['', 'did not finish'])[1]), r.bad.join('; '));
    }
    check(!errors.length, tag('no page errors'), errors.slice(0, 5).join(' | '));
  } catch (e) {
    check(false, tag('the browser run'), e.message.split('\n')[0]);
  } finally {
    await browser.close();
  }
}

/* Runs that end otherwise than with a result, in a page of their own (the demo, 1280 px):
   - cancel (Abbrechen, and Escape for a comparison) for each method, without and with an earlier result: no error box,
     the badge as before the run, the earlier result still on screen;
   - an out-of-date FIFORev result: its notes fade with the tiles;
   - inputs prepare() refuses (a holding whose contract opening lies after its maturity), for each method: the run ends,
     not busy, no dialog, the badge says it failed, the box names the holding in German and in English, the earlier
     result stays; once the inputs are corrected the next press calculates;
   - step by step: with a current FIFORev result and with the method FIFORev it says why and runs nothing; with "both" it
     runs the comparison and opens on the optimiser's result; then, with FIFORev's result picked, it points to the picker;
   - the retirement example with "both" (FIFORev refuses it): the optimiser runs alone and goes on to the rate scenarios;
   - a comparison in which FIFORev fails: the optimiser's plan, and the failed method named above the key figures;
   - a start date that does not fit a plan's balance date: refused at the field. */
async function runEnds(browser, url, tag) {
  section(tag('Runs that are cancelled or fail, and step by step'));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  const settle = (ms = 150) => page.waitForTimeout(ms);
  const idle = (ms = 120000) => page.waitForFunction(() => !LP.app.busy && !LP.views.RS.open, null, { timeout: ms, polling: 100 }).then(() => true, () => false);
  const engine = async (kind, mode) => { await page.selectOption('#freEngine', kind); if (mode) await page.selectOption('#freMode', mode); await settle(100); };
  const look = () => page.evaluate(() => {
    const A = LP.app, b = document.getElementById('solverBadge'), box = document.getElementById('verifyError');
    return { busy: A.busy, open: LP.views.RS.open, sheet: !document.getElementById('runSheet').classList.contains('hide'), badge: document.getElementById('solverText').textContent, badgeClass: b.className,
      box: box.classList.contains('hide') ? '' : box.textContent, same: A.view === window.__view, stale: A.stale, engine: A.view ? A.view.engine : null, noPlan: !!document.querySelector('#kpis .kpi.hero.bad') };
  });
  try {
    await page.goto(url); await page.waitForFunction(() => !!(window.LP && LP.app && LP.app.wizard), null, { timeout: 30000 });
    await page.click('#emptyExample'); await settle(400);

    // cancel, without an earlier result and then with one
    const cancel = async (kind, how) => {
      await engine(kind, kind === 'both' ? 'sequential' : null);
      const before = await page.evaluate(() => { window.__view = LP.app.view; return document.getElementById('solverText').textContent; });
      await page.click('#btnOptimize');
      await page.waitForFunction(() => LP.views.RS.visible, null, { timeout: 10000, polling: 20 }).catch(() => {});
      if (how === 'escape') await page.keyboard.press('Escape'); else await page.evaluate(() => document.getElementById('runAbort').click());
      const ended = await idle(30000); await settle(200);
      const s = await look();
      return { kind, how, ok: ended && !s.busy && !s.sheet && !s.box && s.badge === before && s.same && !s.noPlan, detail: `${kind} (${how}): ended ${ended}, badge "${before}" → "${s.badge}", box "${s.box.slice(0, 120)}", same result ${s.same}, "no plan" tile ${s.noPlan}` };
    };
    const runs = [['milp', 'button'], ['fifo', 'button'], ['both', 'button'], ['both', 'escape']];
    let bad = [];
    for (const [k, h] of runs) { const r = await cancel(k, h); if (!r.ok) bad.push(r.detail); }
    check(!bad.length, tag('a cancelled run without an earlier result (optimiser, FIFORev, both, both by Escape): no error, the badge as before'), bad.join('; '));
    await engine('fifo'); await page.click('#btnOptimize');
    const got = await idle() && await page.evaluate(() => !!(LP.app.view && LP.app.view.engine === 'fifo' && !LP.app.stale));
    if (check(got, tag('demo planned with FIFORev for what follows'))) {
      bad = [];
      for (const [k, h] of runs) { const r = await cancel(k, h); if (!r.ok) bad.push(r.detail); }
      check(!bad.length, tag('a cancelled run with a result on screen (optimiser, FIFORev, both, both by Escape): no error, the badge as before, the result stays'), bad.join('; '));

      // an out-of-date FIFORev result: its notes fade with the tiles
      await page.evaluate(() => LP.app.touch((st) => { st.need += 1; })); await settle(200);
      const fade = await page.evaluate(() => { const o = (id) => { const n = document.getElementById(id); return n.classList.contains('hide') ? null : +getComputedStyle(n).opacity; }; return { note: o('freNote'), line: o('freResultLine'), kpis: +getComputedStyle(document.getElementById('kpis')).opacity }; });
      check(fade.note != null && fade.note < 1 && fade.note === fade.kpis && (fade.line == null || fade.line === fade.kpis), tag('an out-of-date FIFORev result: its notes and the line naming the method fade with the tiles'), JSON.stringify(fade));
      await page.evaluate(() => LP.app.touch((st) => { st.need -= 1; })); await settle(200);

      // inputs that prepare() refuses
      await page.evaluate(() => { window.__view = LP.app.view; LP.app.touch((st) => { st.existing[0].startDate = '2099-01-01'; }); }); await settle(200);
      bad = [];
      for (const kind of ['milp', 'fifo', 'both']) {
        await engine(kind, kind === 'both' ? 'concurrent' : null);
        for (const press of [1, 2]) { // the second press must run again and end the same way
          await page.click('#btnOptimize');
          const ended = await idle(60000); await settle(150);
          const s = await look(), want = await page.evaluate(() => { const A = LP.app, x = A.state.existing[0]; return { title: A.t('err_title'), line: A.t('err_openingMat', { p: A.t('imp_q', { s: x.label || A.t('newExist') }) }), failed: A.t('s_failed') }; });
          if (!(ended && !s.busy && !s.sheet && s.badgeClass.includes('err') && !s.badgeClass.includes('busy') && s.badge === want.failed && s.box.includes(want.title) && s.box.includes(want.line) && s.same && s.stale))
            bad.push(`${kind}, press ${press}: ended ${ended}, busy ${s.busy}, dialog ${s.sheet}, badge "${s.badge}" (${s.badgeClass}), box "${s.box.slice(0, 160)}", earlier result ${s.same}, out of date ${s.stale}`);
        }
      }
      await page.evaluate(() => document.getElementById('langEn').click()); await settle(200);
      const en = await page.evaluate(() => { const A = LP.app, box = document.getElementById('verifyError').textContent; return { box, ok: box.includes(A.t('err_title')) && box.includes(A.t('err_openingMat', { p: A.t('imp_q', { s: A.state.existing[0].label } ) })) && !box.includes(LP.i18n.de.err_title) }; });
      if (!en.ok) bad.push(`English: "${en.box.slice(0, 160)}"`);
      await page.evaluate(() => document.getElementById('langDe').click()); await settle(200);
      check(!bad.length, tag('inputs prepare() refuses, with each method and twice: the run ends with the holding named in German and English, the earlier result stays'), bad.join('; '));
      await page.evaluate(() => LP.app.touch((st) => { delete st.existing[0].startDate; })); await settle(200);
      await engine('fifo'); await page.click('#btnOptimize');
      const again = await idle() && await look();
      check(!!again && again.engine === 'fifo' && !again.stale && !again.box && !again.badgeClass.includes('err'), tag('once the inputs are corrected, the next press calculates'), JSON.stringify(again));
    }

    // step by step and the method of the next run
    const rp = () => page.evaluate(() => { const b = document.getElementById('btnReplay'), m = document.getElementById('btnReplayM'); return { dis: b.getAttribute('aria-disabled'), title: b.title, mDis: m.getAttribute('aria-disabled'), mTitle: m.title, rp: document.getElementById('app').classList.contains('rp'), busy: LP.app.busy, open: LP.views.RS.open }; });
    const press = async () => { const n = await page.evaluate(() => document.querySelectorAll('.toast').length); await page.evaluate(() => document.getElementById('btnReplay').click()); await settle(300); return page.evaluate((n) => Array.from(document.querySelectorAll('.toast')).slice(n).map((x) => x.textContent).join(' | '), n); };
    const why = (key) => page.evaluate((k) => LP.app.t(k, { m: LP.app.t('fre_optMilp'), b: LP.app.t('fre_both'), v: LP.app.t('fre_view') }), key);
    bad = [];
    let s = await rp(), toast = await press(), after = await rp(), w = await why('fre_rpFifo');
    if (!(s.dis === 'true' && s.title === w && s.mDis === 'true' && toast.includes(w) && !after.rp && !after.busy && !after.open)) bad.push(`a FIFORev result on screen: ${JSON.stringify(s)}, toast "${toast}"`);
    await page.evaluate(() => LP.app.touch((st) => { st.need += 1; })); await settle(200);
    s = await rp(); toast = await press(); after = await rp(); w = await why('fre_rpMethod');
    if (!(s.dis === 'true' && s.title === w && toast.includes(w) && !after.rp && !after.busy && !after.open)) bad.push(`method FIFORev without a current result: ${JSON.stringify(s)}, toast "${toast}"`);
    await engine('both', 'concurrent');
    s = await rp(); await page.evaluate(() => document.getElementById('btnReplay').click());
    const opened = await page.waitForFunction(() => document.getElementById('app').classList.contains('rp'), null, { timeout: 120000 }).then(() => true, () => false);
    const shown = await page.evaluate(() => ({ engine: LP.app.view && LP.app.view.engine, picked: document.getElementById('freView').value, both: Array.from(document.getElementById('freView').options).map((o) => o.value).join() }));
    if (!(s.dis === 'false' && opened && shown.engine === 'milp' && shown.picked === 'milp' && shown.both === 'milp,fifo')) bad.push(`method "both" without a current result: before ${JSON.stringify(s)}, opened ${opened}, ${JSON.stringify(shown)}`);
    await page.keyboard.press('Escape'); await settle(300);
    await page.selectOption('#freView', 'fifo'); await settle(300);
    s = await rp(); w = await why('fre_rpSwitch');
    if (!(s.dis === 'true' && s.title === w && s.mTitle === w)) bad.push(`FIFORev's result picked in a comparison: ${JSON.stringify(s)}`);
    check(!bad.length, tag('step by step: not for a FIFORev plan or the method FIFORev (it says why on a tap); with "both" it runs and opens on the optimiser\'s result'), bad.join('; '));

    // the retirement example with "both": FIFORev refuses, the optimiser runs alone, rate scenarios included
    await page.selectOption('#selPreset', 'ruhestand'); await settle(300);
    await page.click('#btnOptimize');
    const scen = await page.waitForFunction(() => { const A = LP.app, RS = LP.views.RS; return A.view && !A.stale && A.view.engine === 'milp' && ((RS.open && RS.phase === 'scen') || (!A.busy && Object.keys(A.view.scen).length > 1)); }, null, { timeout: 300000, polling: 100 }).then(() => true, () => false);
    const m12 = await page.evaluate(() => ({ refusal: !document.getElementById('freRefusal').classList.contains('hide'), engines: !!LP.views.RS.engines, phase: LP.views.RS.phase, rows: Object.keys(LP.app.view ? LP.app.view.scen : {}).length }));
    check(scen && m12.refusal && !m12.engines, tag('ruhestand with "both": FIFORev refuses, the optimiser runs alone and compares the rate scenarios by itself'), JSON.stringify(m12));
    await page.evaluate(() => LP.app.abortRun()); await idle(60000);

    // a comparison in which FIFORev fails and the optimiser gives a plan: the reason stands above the key figures too
    await page.evaluate(() => { const st = LP.presets.demo(); st.products[0].rate = 150; LP.app.applyState(st); }); await settle(300);
    await engine('both', 'concurrent'); await page.click('#btnOptimize'); await settle(300);
    const half = await idle() && await page.evaluate(() => { const A = LP.app, box = document.getElementById('freRefusal'), txt = box.classList.contains('hide') ? '' : box.textContent;
      return { engine: A.view && A.view.engine, box: txt.slice(0, 200), ok: txt.includes(A.t('fre_nameFifo') + ': ' + A.t('fre_st_failed')) && txt.includes(A.t('fre_failShown')), err: !document.getElementById('verifyError').classList.contains('hide') }; });
    check(!!half && half.engine === 'milp' && half.ok && !half.err, tag('a comparison in which FIFORev fails: the optimiser\'s plan is shown and the box above the key figures says which method failed'), JSON.stringify(half));

    // a plan file's balance date (no field in the app): a start date before it, or more than ten years after it, is
    // refused at the field with that reason, and what the editor leaves is a plan the next start reads
    await page.evaluate(() => { const st = LP.presets.demo(); st.balanceAsOfDate = st.startDate; LP.app.applyState(st); }); await settle(300);
    const setStart = (v) => page.evaluate((v) => { const A = LP.app, i = document.getElementById('in-start'); if (!i) return { none: true }; i.value = v; i.dispatchEvent(new Event('change', { bubbles: true }));
      const e = document.getElementById('in-start-err'), want = A.t('fre_badStartBalance', { d: A.dateStr(LP.core.parseISO(A.state.balanceAsOfDate)) });
      let plan = ''; try { LP.core.checkPlan(JSON.parse(JSON.stringify(A.state))); } catch (x) { plan = x.message; }
      return { start: A.state.startDate, field: i.value, invalid: i.getAttribute('aria-invalid') === 'true', said: !!e && e.textContent === want, plan }; }, v);
    const d0 = await page.evaluate(() => LP.app.state.startDate), early = await setStart('2026-11-01'), late = await setStart('2038-01-01'), fine = await setStart('2027-06-01');
    bad = [];
    for (const [name, r] of [['before the balance date', early], ['more than ten years after it', late]]) if (!(r.start === d0 && r.field === d0 && r.invalid && r.said && !r.plan)) bad.push(`${name}: ${JSON.stringify(r)}`);
    if (!(fine.start === '2027-06-01' && !fine.invalid && !fine.plan)) bad.push(`a later start date: ${JSON.stringify(fine)}`);
    check(!bad.length, tag('a start date that does not fit the plan\'s balance date is refused at the field with the reason, and the plan stays readable'), bad.join('; '));
    check(!errors.length, tag('runs that are cancelled or fail: no page errors'), errors.slice(0, 3).join(' | '));
  } catch (e) {
    check(false, tag('runs that are cancelled or fail'), e.message.split('\n')[0]);
  } finally { await ctx.close(); }
}

function readmeLinks() {
  const file = join(ROOT, 'README.md');
  if (!existsSync(file)) { note('README.md not found'); return; }
  const lines = readFileSync(file, 'utf8').split('\n'), cache = {};
  const LINK = /\[([^\]]*)\]\(((?:src|scripts)\/[^)#\s]+)(?:#L(\d+)(?:-L?\d+)?)?\)/g;
  let total = 0;
  lines.forEach((text, i) => {
    for (const m of text.matchAll(LINK)) {
      total++;
      const [whole, label, path, lineNo] = m, where = `README.md:${i + 1}`;
      const abs = join(ROOT, path);
      if (!existsSync(abs)) { warnings.push(`${where}: ${whole}: ${path} does not exist`); continue; }
      if (statSync(abs).isDirectory()) continue;
      const src = cache[path] || (cache[path] = readFileSync(abs, 'utf8').split('\n'));
      const code = /`([^`]+)`/.exec(label);
      if (!lineNo || !code) continue; // only links that name a symbol and a line are checked against each other
      // The name: `A.render(x)` is found as "A.render" or "render", as a whole word and ignoring case. A tag such as
      // `<script id="embedded-state">` is found by its id="…" in an HTML file; a tag linked to line 1, or to a file that is
      // not HTML, points at the first file of its block and names no symbol.
      const tag = /^<\w+\b[^>]*\bid="([^"]+)"/.exec(code[1]);
      if (tag && (lineNo === '1' || !path.endsWith('.html'))) continue;
      const full = tag ? `id="${tag[1]}"` : code[1].replace(/\(.*$/, '').trim(), last = tag ? full : full.split('.').filter(Boolean).pop() || full;
      const matches = (l, needle) => /^[\w$]+$/.test(needle) ? new RegExp('(^|[^\\w$])' + needle.replace(/\$/g, '\\$') + '([^\\w$]|$)', 'i').test(l) : l.toLowerCase().includes(needle.toLowerCase());
      const has = (l) => l != null && (matches(l, full) || matches(l, last));
      if (has(src[+lineNo - 1])) continue;
      const found = src.findIndex(has);
      warnings.push(`${where}: ${whole}: line ${lineNo} of ${path} does not contain "${last}"` + (found >= 0 ? ` (first found at line ${found + 1})` : ' (not found in the file)'));
    }
  });
  if (!warnings.length) console.log(`  ok    ${total} links checked`);
  else {
    console.log(`  ${warnings.length} of ${total} links miss their symbol:`);
    warnings.forEach((w) => console.log('  warn  ' + w));
    if (flag('strict-links')) failures.push(`${warnings.length} README links miss their symbol`);
  }
}

// The result on screen: its T*, the digest of its placements (as the baseline has it) and, for FIFORev, its own count, the
// realised interest up to T* in cents and whether its monthly waterfall reconciles
function readPlan(page) {
  return page.evaluate(() => {
    const v = LP.app.view, m = v.sim, s = JSON.stringify(v.res.placements); let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    const fifo = v.engine === 'fifo';
    const reconciles = fifo ? m.s.every((x, i) => Math.abs(x - ((i ? m.s[i - 1] : v.P.s0) + m.actualIn[i] + m.intTG[i] + m.trCash[i] - m.paidNeed[i] - m.paidOut[i] - m.place[i] + m.transitChange[i])) < 0.005) : null;
    return { engine: v.engine || 'milp', scenario: LP.app.state.rateScenario, Tstar: m.Tstar, nativeRunway: fifo ? m.nativeRunway : null, placements: v.res.placements.length,
      digest: h.toString(16).padStart(8, '0'), interestCents: Math.round(m.interestToT * 100), reconciles };
  });
}

// A Node script in scripts/: its output, exit code and run time
function runNode(file) {
  return new Promise((resolve) => {
    const start = Date.now(), p = spawn(process.execPath, [join(ROOT, 'scripts', file)], { cwd: ROOT });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { err += e.message; });
    p.on('close', (code) => resolve({ code, out, err, ms: Date.now() - start }));
  });
}

// Words a view writes itself instead of taking them from de.js / en.js, in the two forms FIFORev's first version used:
// tr('…', '…') and A.lang === 'de' ? '…' : '…' with string literals. A choice between two locale names for number and
// date formatting (A.lang === 'de' ? 'de-DE' : 'en-GB') is not text and passes.
function inlineLanguage(src) {
  const STR = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|` + '`(?:[^`\\\\$]|\\\\.)*`';
  const TR = new RegExp(String.raw`\btr\s*\(\s*(?:${STR})`, 'g');
  const LANG = new RegExp(String.raw`\blang\s*[!=]==?\s*(?:'[a-z]{2}'|"[a-z]{2}")\s*\?\s*(${STR})\s*:\s*(${STR})`, 'g');
  const locale = (s) => /^.[a-z]{2}-[A-Z]{2}.$/.test(s);
  const hits = [], at = (i) => src.slice(0, i).split('\n').length;
  for (const m of src.matchAll(TR)) hits.push({ line: at(m.index), text: m[0] });
  for (const m of src.matchAll(LANG)) if (!(locale(m[1]) && locale(m[2]))) hits.push({ line: at(m.index), text: m[0] });
  return hits.sort((a, b) => a.line - b.line).map((h) => ({ line: h.line, text: h.text.length > 70 ? h.text.slice(0, 67) + '...' : h.text }));
}

function diffLines(a, b) {
  const x = a.split('\n'), y = b.split('\n');
  return x.map((l, i) => (l !== y[i] ? `de "${l}" / en "${y[i]}"` : null)).filter(Boolean).slice(0, 3).join('; ');
}

function finish() {
  console.log('\nSummary');
  console.log(`  ${passed} passed, ${failures.length} failed` + (warnings.length ? `, ${warnings.length} README link warnings` : '') + (notes.length ? `, ${notes.length} notes` : ''));
  failures.forEach((f) => console.log('  FAIL  ' + f));
  notes.forEach((n) => console.log('  note  ' + n));
  process.exit(failures.length ? 1 : 0);
}
