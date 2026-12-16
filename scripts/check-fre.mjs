#!/usr/bin/env node
// FRE 0.8a targeted offline regression gate. No production dependencies.
// A quick run of FIFORev's own suites only, in Chromium with the network blocked. It is not the release gate:
// node scripts/check.mjs runs these same Node and browser suites too (with --browser=all in Chromium, Firefox and
// WebKit), together with the live libraries, the plan baselines of both methods (scripts/baseline.json), the comparison
// run and the layout checks. This script must keep passing on its own.
// npm install -g playwright; npx playwright install chromium
// Optional: PLAYWRIGHT_MODULE=/absolute/path/to/playwright
// CHROMIUM_EXECUTABLE=/path/to/system/chromium
// --native-only skips browser tests; it does not certify the full PR gate.
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bankUiSmoke } from './check-bank-ui.mjs';
import { bankEditorSmoke } from './check-bank-editor.mjs';
import { bankImportSmoke } from './check-bank-import.mjs';
import { freBrowserSmoke } from './check-fre-browser.mjs';
import { fre07Demo } from './check-fre07-browser.mjs';
import { rateComparisonSmoke } from './check-rate-comparison.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nativeOnly = process.argv.includes('--native-only');
const commands = [
  'build.mjs', 'scripts/check-bank-model.mjs', 'scripts/check-fiforev-adapter.mjs',
  'scripts/check-fiforev.mjs', 'scripts/check-fre-financial.mjs',
  'scripts/check-fre-output.mjs', 'scripts/check-fiforev-performance.mjs'
];
for (const file of commands) {
  console.log('\n=== ' + file + ' ===');
  const r = spawnSync(process.execPath, [file], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) process.exit(1);
}
if (nativeOnly) {
  console.log('\nNative checks passed. Browser checks explicitly skipped.');
  process.exit(0);
}

const require = createRequire(import.meta.url);
let pw;
try {
  if (process.env.PLAYWRIGHT_MODULE) pw = require(process.env.PLAYWRIGHT_MODULE);
  else {
    try { pw = require('playwright'); }
    catch {
      const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
      pw = require(join(globalRoot, 'playwright'));
    }
  }
} catch (e) {
  console.error('Install Playwright or set PLAYWRIGHT_MODULE: ' + e.message);
  process.exit(2);
}
const browser = await pw.chromium.launch(process.env.CHROMIUM_EXECUTABLE
  ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {});
const cases = [
  ['Bank input UI', bankUiSmoke], ['Bank editor', bankEditorSmoke],
  ['Bank and holdings import', bankImportSmoke], ['Engine integration', freBrowserSmoke],
  ['Rate comparison', rateComparisonSmoke], ['Full FIFORev demo', fre07Demo]
];
let passed = 0, failed = 0;
try {
  for (const [label, test] of cases) {
    console.log('\n=== ' + label + ' ===');
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    // The full check.mjs uses the live CDN. This targeted gate intentionally does not.
    await context.route(/^https?:\/\//, route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
      await page.goto(pathToFileURL(join(root, 'dist/index.html')).href);
      await page.waitForFunction(() => !!(window.LP && LP.app && LP.app.wizard));
      const result = await page.evaluate(test);
      const rows = Array.isArray(result) ? result : result.results;
      if (!Array.isArray(rows) || !rows.length) throw Error('No assertions returned');
      for (const r of rows) {
        console.log((r.ok ? 'ok   ' : 'FAIL ') + r.name);
        r.ok ? passed++ : failed++;
      }
      if (!Array.isArray(result)) console.log(JSON.stringify({ ...result, results: undefined }));
      for (const message of errors) { failed++; console.error('FAIL page error: ' + message); }
    } catch (e) {
      failed++;
      console.error('FAIL ' + label + ': ' + e.stack);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
console.log('\nOffline browser checks: ' + passed + ' passed, ' + failed + ' failed.');
console.log('Live CDN, HiGHS comparisons, and cross-browser release tests require scripts/check.mjs.');
if (failed) process.exitCode = 1;
