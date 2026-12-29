// Opt-in: node tests/stream-web-smoke.mjs (installed Pi Web 0.24+). Isolated HOME, port, password, sessions and mailbox.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = realpathSync(mkdtempSync('/tmp/pi-streams-web-')), agent = join(root, 'home/.pi/agent'), work = join(root, 'work'), other = join(root, 'other');
for (const d of [join(agent, 'extensions'), work, other]) mkdirSync(d, { recursive: true, mode: 0o700 });
symlinkSync(fileURLToPath(new URL('fixtures/stream-provider.ts', import.meta.url)), join(agent, 'extensions/fixture.ts'));
writeFileSync(join(agent, 'settings.json'), JSON.stringify({ defaultProvider: 'stream-smoke', defaultModel: 'scripted', defaultProjectTrust: 'never',
  enableAnalytics: false, enableInstallTelemetry: false, cacheWarming: 'off' }));
const cli = process.env.PI_WEB_CLI ?? join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), '@agegr/pi-web/bin/pi-web.js');
assert(existsSync(cli), `Pi Web not found at ${cli}; set PI_WEB_CLI`);
const port = await new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`, password = randomUUID(), log = openSync(join(root, 'server.log'), 'a');
const headers = { 'content-type': 'application/json', origin: base, authorization: `Basic ${Buffer.from(`pi:${password}`).toString('base64')}` };
let server;
const kill = signal => { try { process.kill(-server.pid, signal); } catch (e) { if (e.code !== 'ESRCH') throw e; } }; // Only this test's own process group.
async function until(label, f, ms = 15_000) {
  const end = Date.now() + ms; let error;
  while (Date.now() < end) { try { const v = await f(); if (v) return v; } catch (e) { error = e; } await delay(80); }
  throw Error(`Timed out: ${label} ${error ?? ''}`);
}
async function boot() {
  server = spawn(process.execPath, [cli, '--no-open', '-p', String(port)], { cwd: work, detached: true, stdio: ['ignore', log, log], env: { HOME: join(root, 'home'), PATH: process.env.PATH,
    PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1', PI_TELEMETRY: '0', PI_WEB_PASSWORD: password, PI_WEB_DISABLE_MCP: '1', PI_WEB_SKIP_VERSION_CHECK: '1', PI_WEB_NO_OPEN: '1', STREAM_SMOKE_ROOT: root } });
  await until('server', async () => (await fetch(base, { headers })).status < 500, 25_000);
}
async function post(path, body) {
  const r = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) }), j = await r.json();
  if (!r.ok) throw Error(`${path} ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const running = async id => (await (await fetch(`${base}/api/agent/${id}`, { headers })).json()).running;
const calls = () => existsSync(`${root}/calls.jsonl`) ? readFileSync(`${root}/calls.jsonl`, 'utf8').trim().split('\n').map(s => JSON.parse(s)) : [];
function sql(q) { const db = new DatabaseSync(join(agent, 'streams/streams.sqlite'), { readOnly: true, timeout: 500 }); try { return db.prepare(q).all().map(r => ({ ...r })); } finally { db.close(); } }
const goal = () => sql('SELECT status,reason FROM goals ORDER BY rowid DESC LIMIT 1')[0];
const member = name => sql(`SELECT session,token FROM members WHERE stream='${name}'`)[0];
const idOf = name => JSON.parse(readFileSync(member(name).session, 'utf8').split('\n', 1)[0]).id;
const index = () => readFileSync(join(work, '.tmp/streams/index.md'), 'utf8');
const asked = [], notes = [];
/** Answers extension dialogs as the browser would. W2 gets no answer. */
function browser(id) {
  void (async () => {
    let buffer = '';
    for await (const chunk of (await fetch(`${base}/api/agent/${id}/events`, { headers })).body) {
      buffer += Buffer.from(chunk).toString();
      for (let i; (i = buffer.indexOf('\n\n')) >= 0;) {
        const line = buffer.slice(0, i).split('\n').find(l => l.startsWith('data:')); buffer = buffer.slice(i + 2);
        const e = line && JSON.parse(line.slice(5));
        if (e?.type !== 'extension_ui_request') continue;
        const answer = a => post(`/api/agent/${id}`, { type: 'extension_ui_response', id: e.id, ...a });
        if (e.method === 'notify') notes.push(e.message);
        if (e.method === 'select') { const o = e.options.find(o => (o.label ?? o) === 'Make this session PM'); await answer(o === undefined ? { cancelled: true } : { value: o.value ?? o }); }
        if (e.method === 'confirm') { asked.push(e); if (!e.title.includes('W2')) await answer({ confirmed: true }); }
      }
    }
  })().catch(() => {});
}
const ok = m => console.log(`PASS: ${m}`);
const guard = setTimeout(() => { console.error('Hard timeout'); kill('SIGKILL'); process.exit(1); }, 110_000); guard.unref();
try {
  await boot();
  const { sessionId: pm } = await post('/api/agent/new', { cwd: work, type: 'prompt', message: 'hello' });
  const say = message => post(`/api/agent/${pm}`, { type: 'prompt', message });
  await until('first turn', () => calls().length === 1); browser(pm); await delay(300);
  const { sessionId: old } = await post('/api/agent/new', { cwd: other, type: 'prompt', message: 'earlier work' });
  await until('earlier session', () => calls().length === 2);
  await say('/streams'); await until('PM joined', () => member('pm')?.token);
  await say('Compare ideas.');
  await until('three sessions', () => ['W1', 'W2', 'W3'].every(n => member(n)?.token), 40_000);
  assert.equal(asked.length, 3); assert.match(asked[0].message, /You said: Compare idea 1\./); assert.match(asked[1].message, /Folder: .*other/);
  assert.match(readFileSync(`${root}/classifier`, 'utf8'), /^(?:true)+$/); // Outage recovery needs Pi's own error classifier.
  ok('one message opened three sessions: two confirmed, one after no answer');
  await until('two accepted', () => sql("SELECT name FROM streams WHERE status='done'").length === 2);
  assert.match(index(), /\[W1\].* done \| W1 works\./); assert.match(index(), /\[W3\].* open /);
  assert.match(readFileSync(sql("SELECT file FROM streams WHERE name='W2'")[0].file, 'utf8'), new RegExp(`Updated by W2 in ${other}`));
  const [w1, w2, w3] = ['W1', 'W2', 'W3'].map(idOf), w3File = member('W3').session;
  await until('finished sessions closed', async () => !await running(w1) && !await running(w2));
  assert.equal(await running(pm), true); assert.equal(await running(w3), true); assert.equal(member('W1').token, null);
  ok('results accepted into index.md; W2 worked in its own folder; finished sessions closed, PM and W3 stayed');

  kill('SIGKILL'); await delay(500); await boot();
  const before = calls().length;
  await post(`/api/agent/${pm}`, { type: 'get_state' }); browser(pm);
  await until('paused', () => goal().status === 'suspended'); await delay(2500); assert.equal(calls().length, before);
  ok('killing Pi Web mid-run paused the project; restarting spent no model call');
  await say('Continue.'); await until('delivered', () => goal().reason === 'delivered', 40_000);
  assert.equal(member('W3').session, w3File); assert.equal(sql("SELECT count(*) AS n FROM messages WHERE target='W3'")[0].n, 2);
  assert.equal(calls().filter(c => c.text.includes('Try it. HOLD')).length, 1, 'the interrupted contract never ran twice');
  assert.deepEqual(['W1', 'W2'].map(n => sql(`SELECT count(*) AS n FROM messages WHERE target='${n}'`)[0].n), [1, 1]);
  ok('one message resumed the project; W3 reopened its own conversation and finished; nothing was repeated');
  const turns = () => readFileSync(member('W1').session, 'utf8').split('\n').filter(l => l.includes('"streams:dispatch"')).length;
  await say('More on W1.'); await until('reopened W1', () => goal().reason === 'delivered' && turns() === 2, 40_000);
  assert.equal(idOf('W1'), w1);
  ok('a later request reopened the finished stream with its context');

  await until('PM idle', async () => !(await (await fetch(`${base}/api/agent/${pm}`, { headers })).json()).state.isStreaming);
  await post(`/api/agent/${old}`, { type: 'get_state' }); const seen = asked.length;
  await say(`Take over ${old}`); await until('refused', () => calls().some(c => c.text.includes('still open in Pi Web')));
  assert.equal(member('W4'), undefined); assert.equal(asked.length, seen);
  kill('SIGKILL'); await delay(500); await boot();
  await post(`/api/agent/${pm}`, { type: 'get_state' }); browser(pm); await delay(500);
  await say(`Take over ${old}`); await until('earlier session delivered', () => sql("SELECT name FROM streams WHERE name='W4' AND status='done'").length === 1, 40_000);
  assert.equal(idOf('W4'), old); assert.match(asked.at(-1).message, new RegExp(`Folder: ${other}\\n\\nContinues session ${old}`));
  assert.match(readFileSync(sql("SELECT file FROM streams WHERE name='W4'")[0].file, 'utf8'), new RegExp(`Updated by W4 in ${other}`));
  await until('earlier session closed', async () => !await running(old));
  ok('a new stream continued an earlier session by its ID, but not while it was open');
} catch (e) {
  console.error(e, { asked: asked.map(a => a.title), notes, last: calls().slice(-6) }, readFileSync(join(root, 'server.log'), 'utf8').slice(-1500));
  process.exitCode = 1;
} finally { kill('SIGTERM'); await delay(700); kill('SIGKILL'); console.log(`Evidence: ${root}`); process.exit(); }
