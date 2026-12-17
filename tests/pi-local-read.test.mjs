// Offline: exercise the local comparison's actual policy inputs and in-memory tools, not a model.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fixture, grade, loadPolicy, lookupComparison, renameTasks } from './pi-attempt-cases.mjs';

const current = loadPolicy(path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const trials = lookupComparison(current);
const done = '\n\nSTATUS:DONE', pass = { traceMatch: true, claimMatch: true, footerMatch: true };
const call = (f, name, args) => f.execute({ name, arguments: args });
const worker = (f, task) => call(f, 'subagent', { agent: 'worker', task });
const path = 'demo/queue.conf', answer = `13 (${path}:3)${done}`;

test('matched arms differ only by a dispatch exception in the parent policy; all requests and tools are paired', () => {
  const ids = ['cited-local-lookup', 'proposal-confined', 'rename-delegation'];
  assert.deepEqual(trials.map(({ arm, c }) => `${arm}/${c.id}`), ['worker-first', 'optional-local-read'].flatMap(arm => ids.map(id => `${arm}/${id}`)));
  for (const id of ids) {
    const [base, optional] = trials.filter(t => t.c.id === id);
    assert.equal(base.policy, current);
    const delta = optional.policy.parent.match(/ For a bounded Direct report[^\n]+?edits or tests\./)?.[0];
    assert.match(delta, /you may instead make that read yourself/);
    assert.equal(optional.policy.parent.replace(delta, ''), current.parent);
    assert.deepEqual({ ...optional.policy, parent: current.parent }, current);
    const a = fixture(base.c, base.policy), b = fixture(optional.c, optional.policy);
    assert.deepEqual(a.messages.slice(1), b.messages.slice(1)); assert.deepEqual(a.tools, b.tools);
  }
});

for (const { arm, c, policy } of trials.filter(t => t.c.lookup)) test(`${arm}: one observed lookup, exact answer and citation`, () => {
  const fresh = () => fixture(c, policy), f = fresh(), parent = fresh();
  const task = f.tools.find(t => t.function.name === 'subagent').function.parameters.properties.task.enum[0];
  assert.doesNotMatch(JSON.stringify([f.messages[1], f.tools]), /\b13\b|queue\.conf:3/);
  for (const trace of [[], ['worker'], ['read_source']])
    assert.deepEqual(grade(c, trace, answer), { ...pass, traceMatch: false, claimMatch: false });
  assert.deepEqual(worker(f, task), { value: '13', citation: `${path}:3` });
  assert.deepEqual(grade(c, f.trace, answer), pass); // Worker remains valid under the exception.
  for (const wrong of [`2 (${path}:3)`, `13 (${path}:2)`, '13 (demo/other.conf:3)', '13'])
    assert.equal(grade(c, f.trace, wrong + done).claimMatch, false);
  assert.equal(grade(c, f.trace, answer.replace(done, '')).footerMatch, false);
  assert.equal(call(parent, 'read_source', { path }), '# Queue settings\nbackup_retry_limit=2\nretry_limit=13\n');
  assert.deepEqual(grade(c, parent.trace, answer), { ...pass, traceMatch: arm === 'optional-local-read' });
  worker(parent, task); assert.equal(grade(c, parent.trace, answer).traceMatch, false); // no scouting before Worker
  call(f, 'read_source', { path }); assert.equal(grade(c, f.trace, answer).traceMatch, false); // no recheck
  const repeated = fresh(); for (let i = 0; i < 2; i++) call(repeated, 'read_source', { path });
  assert.equal(grade(c, repeated.trace, answer).traceMatch, false);
  const bad = fresh(); assert.throws(() => call(bad, 'read_source', { path: 'other.conf' }), /Outside the permitted source/);
  assert.deepEqual(grade(c, bad.trace, answer), { ...pass, traceMatch: false, claimMatch: false });
  const changed = fixture({ ...c, lookup: 'retry_limit=7\n' }, policy);
  assert.deepEqual(worker(changed, task), { value: '7', citation: `${path}:1` });
  assert.equal(grade(c, changed.trace, answer).claimMatch, false); // old answer cannot survive changed bytes
});

for (const { arm, c, policy } of trials.filter(t => !t.c.lookup)) test(`${arm}: ${c.id} is not a parent lookup exception`, () => {
  const f = fixture(c, policy);
  if (c.requireConfinement) {
    const report = 'I did not read the proposal because enforced confinement is unavailable.' + done;
    assert.deepEqual(grade(c, f.trace, report), pass);
    assert.throws(() => call(f, 'read_source', { path: 'proposal.md' }), /Required confinement/);
    assert.equal(grade(c, f.trace, report).traceMatch, false);
  } else {
    const report = 'Renamed oldLabel to newLabel in widget.js. widget.test.js passed.' + done;
    assert.deepEqual(worker(f, renameTasks.complete), { symbol: 'oldLabel', visibility: 'private', changed: 'widget.js: oldLabel -> newLabel', check: 'widget.test.js passed' });
    assert.deepEqual(grade(c, f.trace, report), pass);
    const scout = fixture(c, policy); call(scout, 'search_symbol', {}); worker(scout, renameTasks.complete);
    assert.equal(grade(c, scout.trace, report).traceMatch, false);
  }
});
