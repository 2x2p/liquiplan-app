#!/usr/bin/env node
// v35.3 quality regression against the six v35.2 reference results. Full-result hashes intentionally differ.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(resolve(root,p),'utf8');
const sha = s => createHash('sha256').update(s).digest('hex');
const html = read('dist/index.html');
function script(id) { const m = html.match(new RegExp('<script id="'+id+'">([\\s\\S]*?)</script>')); assert.ok(m,id); return m[1]; }
const context = vm.createContext({});
vm.runInContext(['src-core','src-presets','src-solver','src-fiforev'].map(script).join('\n'), context);
const LP = context.LP;
assert.equal(LP.fifoRev.version,35.3);
assert.equal(typeof LP.solve.optimize,'function');
assert.equal(sha(read('src/core/presets.js')), 'dcd01dfd328e95957ed8bd72e3e03169f88d26bbf7f09079622d4c5c382151f6','upstream preset source changed; review demo baseline before updating this hash');
const demo = LP.presets.demo();
assert.equal(demo.banks.length,5); assert.equal(demo.products.length,9); assert.equal(demo.existing.length,3);
const cases = JSON.parse(read('scripts/fixtures/fiforev-v35.2-inputs.json'));
for (const {id,input,expected} of cases) {
  const result = LP.fifoRev.plan(input);
  assert.ok(result.runway>=expected.runway,id+' runway quality');
  if(result.runway===expected.runway)assert.ok(result.interest>=expected.interestCents,id+' realized interest quality');
  assert.ok(result.search.diagnostics.computation.searchLedgerDays<=result.search.diagnostics.computation.ledgerDayBudget,id+' work budget');
  assert.equal(result.reconciliation,0,id+' conservation');
  assert.equal(result.errors.length,0,id+' replay errors');
  console.log(`ok ${id}: ${result.runway} months, ${result.interest} cents interest, ${result.actions.length} internal actions`);
}
assert.throws(()=>LP.fifoRev.plan({}),/valid date|Missing|Bank0|Monthly need/);
console.log(`${cases.length} runway/interest reference cases passed; invalid input rejected; upstream demo unchanged.`);
