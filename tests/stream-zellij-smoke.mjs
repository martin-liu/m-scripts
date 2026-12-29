// Opt-in: node tests/stream-zellij-smoke.mjs (Pi 1.10+, Zellij 0.46.1+, Python 3, Node 26).
// A real client is needed to verify focus. Run exclusively in a new private socket directory.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const root = realpathSync(mkdtempSync('/tmp/pi-streams-')); // Canonical paths for --session; keep the socket short on macOS.
const session = `streams-${root.split('-').at(-1)}`;
const work = join(root, 'work'), other = join(root, 'other');
const agent = join(root, 'home/.pi/agent');
const env = { HOME: join(root, 'home'), SHELL: '/bin/sh', PATH: process.env.PATH, TERM: 'xterm-256color',
  LANG: 'en_US.UTF-8', PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1', PI_TELEMETRY: '0', STREAM_SMOKE_ROOT: root,
  XDG_RUNTIME_DIR: join(root, 'run'), XDG_CACHE_HOME: join(root, 'cache'), XDG_DATA_HOME: join(root, 'data'),
  XDG_CONFIG_HOME: join(root, 'config'), ZELLIJ_SOCKET_DIR: join(root, 'socket'),
  ZELLIJ_CONFIG_DIR: join(root, 'config'), ZELLIJ_CONFIG_FILE: join(root, 'config/config.kdl') };
for (const d of [join(agent, 'extensions'), work, other, env.ZELLIJ_SOCKET_DIR, env.XDG_RUNTIME_DIR, env.XDG_CONFIG_HOME]) mkdirSync(d, { recursive: true, mode: 0o700 });
writeFileSync(env.ZELLIJ_CONFIG_FILE, 'show_startup_tips false\nshow_release_notes false\nshow_setup_screen false\nsession_serialization false\nweb_server false\nweb_sharing "disabled"\nhost_notification_protocol "off"\nvisual_bell false\ndefault_shell "/bin/sh"\n');
writeFileSync(join(agent, 'settings.json'), JSON.stringify({ defaultProvider: 'stream-smoke', defaultModel: 'scripted',
  quietStartup: 'header', defaultProjectTrust: 'never', lastChangelogVersion: '1.10.0', enableTerminalProgress: false,
  cacheWarming: 'off', enableAnalytics: false, enableInstallTelemetry: false }));
symlinkSync(join(repo, 'tests/fixtures/stream-provider.ts'), join(agent, 'extensions/fixture.ts'));

// Headless-only Zellij has no real client focus. Attach one with a sized, drained PTY.
const ptyClient = `import fcntl, os, pty, select, struct, sys, termios
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', 64, 200, 0, 0))
    os.execvp('zellij', ['zellij', 'attach', '--create', sys.argv[1], '--', 'pi'])
try:
    while True:
        ready, _, _ = select.select([0, fd], [], [])
        if fd in ready and not os.read(fd, 8192): break
        if 0 in ready:
            keys = os.read(0, 4096)
            if not keys: break
            os.write(fd, keys)
except OSError: pass
os.waitpid(pid, 0)`;
const options = { env, cwd: work, encoding: 'utf8', timeout: 6000, stdio: ['ignore', 'pipe', 'pipe'] };
const run = (bin, args) => execFileSync(bin, args, options);
const z = (...args) => run('zellij', ['-s', session, 'action', ...args]);
const panes = () => JSON.parse(z('list-panes', '-ascj')).filter(p => !p.is_plugin);
const listFocus = () => z('list-clients').trim().split('\n').slice(1).map(s => s.trim().split(/\s+/)[1]);
const screen = id => z('dump-screen', '-p', id);
const type = (id, text) => z('write-chars', '-p', id, text);
const key = (id, ...keys) => z('send-keys', '-p', id, ...keys);
const enter = (id, text) => { type(id, text); key(id, 'Enter'); };
const lines = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s)) : [];
const calls = () => lines(join(root, 'calls.jsonl'));
const status = () => JSON.parse(run(process.execPath, [join(repo, 'bin/pi-stream-status.mjs'), '--json']))[0]?.streams ?? [];
async function wait(label, get, test = Boolean, ms = 16000) {
  const deadline = Date.now() + ms;
  let last;
  do {
    try { last = get(); if (test(last)) return last; } catch (e) { last = e.message; }
    await delay(120);
  } while (Date.now() < deadline);
  throw Error(`Timed out: ${label}\n${JSON.stringify(last).slice(-4500)}`);
}
const see = (id, text) => wait(`${id}: ${text}`, () => screen(id), s => s.includes(text));
const pm = 'terminal_0';
async function menu(id, label) {
  enter(id, '/streams');
  await wait(`menu: ${label}`, () => screen(id), s => s.includes('enter select') && s.includes(label));
  await choose(id, label);
}
async function choose(id, label) {
  // Pi's select control marks exactly one row. Navigate to its actual label, not a fixed index.
  for (let i = 0; i < 18; i++) {
    const view = screen(id);
    const row = view.split('\n').find(l => /^\s*[→❯>]\s+/.test(l));
    if (!row) throw Error(`No selected option on ${id}:\n${view.trim()}`);
    if (row.includes(label)) { key(id, 'Enter'); return; }
    key(id, 'Down');
    await wait('selection moved', () => screen(id), s => !s.split('\n').includes(row), 1500);
  }
  throw Error(`No option: ${label}`);
}
let client, created = false;
try {
  client = spawn('python3', ['-I', '-c', ptyClient, session], { env, cwd: work, stdio: ['pipe', 'ignore', 'ignore'] });
  created = true;
  await wait('one attached client on pm', listFocus, f => f.length === 1 && f[0] === pm);
  await see(pm, 'scripted');
  client.stdin.write('focus probe');
  await see(pm, 'focus probe');
  client.stdin.write('\x15'); // Clear without submitting, through the actual attached PTY.
  await wait('pm draft cleared', () => screen(pm), s => !s.includes('focus probe'));
  assert.equal(existsSync(join(agent, 'streams')), false);
  assert.equal(calls().length, 0);
  await menu(pm, 'Make this session PM');
  await wait('pm bound', status, ts => ts.some(t => t.stream === 'pm' && t.live));
  console.log('PASS: isolated Pi TUI created the group through /streams');
  const live = name => status().find(t => t.stream === name && t.live);
  const index = () => readFileSync(join(work, '.tmp/streams/index.md'), 'utf8');
  enter(pm, 'Compare ideas.');
  await see(pm, 'Open W1 · Idea 1?'); key(pm, 'Enter');
  await see(pm, 'Open W2 · Idea 2?'); assert.match(screen(pm), /Folder: .*other/); // No answer: opens by itself.
  await see(pm, 'Open W3 · Idea 3?'); key(pm, 'Enter');
  await wait('three streams live', () => ['W1', 'W2', 'W3'].map(live), rs => rs.every(Boolean), 40000);
  assert.deepEqual(listFocus(), [pm]);
  const tabs = () => JSON.parse(z('list-tabs', '-j')).map(t => t.name);
  assert.deepEqual([tabs().length, tabs()[1]], [2, 'streams']);
  assert.deepEqual(panes().map(p => p.tab_name === 'streams'), [false, true, true, true]);
  for (const n of ['W1', 'W2', 'W3']) assert.ok(panes().some(p => p.title.includes(n)), `pane title shows ${n}`);
  assert.match(readFileSync(`${root}/classifier`, 'utf8'), /^(?:true)+$/); // Outage recovery needs Pi's own error classifier.
  console.log('PASS: one message opened three stacked panes in a background tab, one without an answer; focus never moved');
  const { session: first } = status().find(t => t.stream === 'W1');
  await wait('two accepted', index, s => /W1 works\./.test(s) && /W2 works\./.test(s));
  const w2 = readdirSync(join(work, '.tmp/streams')).find(f => f.startsWith('W2'));
  assert.match(readFileSync(join(work, '.tmp/streams', w2), 'utf8'), new RegExp(`Updated by W2 in ${other}`));
  await wait('finished panes closed', panes, ps => ps.length === 2); assert(live('W3') && live('pm'));
  console.log('PASS: finished panes closed by themselves; the running stream and the PM stayed');
  writeFileSync(join(root, 'release-W3'), ''); await wait('all accepted', index, s => /W3 works\./.test(s));
  await wait('only the PM is left', panes, ps => ps.length === 1); await wait('streams tab gone', tabs, t => t.length === 1);
  enter(pm, 'More on W1.');
  const again = await wait('W1 reopened', () => live('W1'), Boolean, 40000); assert.equal(again.session, first);
  await wait('second result accepted', () => lines(first).filter(e => e.customType === 'streams:dispatch').length === 2 && panes().length === 1, Boolean, 25000);
  assert.deepEqual(listFocus(), [pm]);
  console.log('PASS: a later request reopened the finished stream with its context, then closed it again');

  // The Claude Code PM: its real plugin server and hooks, with this test in place of the model.
  const project = join(root, 'claude'), plugin = join(repo, 'shell/config/claude-plugins/stream-pm'); mkdirSync(project);
  run('pi', ['-p', 'earlier work']); // Saved in `work`, outside this project.
  const sessions = join(agent, 'sessions'), saved = readdirSync(sessions).flatMap(d => readdirSync(join(sessions, d)).map(f => join(sessions, d, f)))
    .find(f => /"text":"earlier work"/.test(readFileSync(f, 'utf8')) && !status().some(s => s.session === f));
  const old = JSON.parse(readFileSync(saved, 'utf8').split('\n', 1)[0]).id;
  const inside = { ...env, ZELLIJ_SESSION_NAME: session, CLAUDE_PID: String(process.pid), STREAM_PM_SETTLE_MS: '300' };
  const server = spawn(process.execPath, [join(plugin, 'server.ts')], { env: inside, cwd: project, stdio: ['pipe', 'pipe', 'inherit'] });
  const replies = new Map(); let sent = 0;
  createInterface({ input: server.stdout }).on('line', l => { const m = JSON.parse(l); replies.get(m.id)(m.result); });
  const call = async (name, args) => {
    const r = await new Promise(resolve => { replies.set(++sent, resolve); server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: sent, method: 'tools/call', params: { name, arguments: args } })}\n`); });
    assert.ok(!r.isError, `${name}: ${r.content[0].text}`); return r.content[0].text;
  };
  const hook = (mode, input = {}) => new Promise(resolve => {
    const child = spawn(process.execPath, [join(plugin, 'hook.ts'), mode], { env: inside, cwd: project }); let err = '';
    child.stderr.on('data', d => { err += d; }); child.stdin.end(JSON.stringify({ session_id: 'smoke', cwd: project, ...input }));
    const stop = setTimeout(() => child.kill(), 20000); child.once('exit', code => { clearTimeout(stop); resolve({ code, err }); });
  });
  await hook('capture', { command_name: 'stream-pm:start', command_args: 'Compare two ideas.', prompt_id: '1' });
  await call('stream_project', { action: 'start' });
  const open = (title, more) => call('stream', { action: 'open', title, ask: `${title}, please.`, deliverable: 'A result', ...more });
  await open('New idea'); assert.match(await open('Earlier idea', { session: old }), new RegExp(`Folder: ${work}\\n\\nContinues session ${old}`));
  const accept = ['proof'];
  for (const n of ['W1', 'W2']) assert.match(await call('stream_send', { stream: n, action: { type: 'send', prompt: 'Try it.', contract: { goal: 'Compare', deliverable: 'A result', scope: n, accept } } }), /received/);
  const group = () => JSON.parse(run(process.execPath, [join(repo, 'bin/pi-stream-status.mjs'), '--json'])).find(g => g.project === project).streams;
  assert.equal(group().find(s => s.stream === 'W2').session, saved); assert.deepEqual(listFocus(), [pm]);
  const accepted = new Set();
  while (accepted.size < 2) {
    const { code, err } = await hook('wait'); assert.equal(code, 2, `not woken: ${err}`);
    for (const [, n, id] of err.matchAll(/^(W\d) #\d+: result (\d+) ready/gm)) {
      await call('stream_result', { stream: n, result: Number(id) });
      await call('stream_decide', { result: Number(id), action: 'accept', basis: 'Read the proof', conclusion: `${n} works.` }); accepted.add(n);
    }
  }
  assert.match(await call('stream_project', { action: 'close', reason: 'delivered' }), /delivered/);
  assert.match(readFileSync(join(project, '.tmp/streams/index.md'), 'utf8'), /\[W1\].*W1 works\.[\s\S]*\[W2\].*W2 works\./);
  await wait('Claude streams closed', panes, ps => ps.length === 1);
  server.stdin.end();
  console.log('PASS: the Claude Code PM opened a new and an earlier session, was woken, accepted both and they closed');
} catch (error) {
  if (created) {
    for (const p of panes()) console.error(`terminal_${p.id}:\n${screen(`terminal_${p.id}`).split('\n').filter(Boolean).slice(-20).join('\n')}`);
    console.error(JSON.stringify(calls().slice(-6), null, 1));
  }
  throw error;
} finally {
  if (created) { try { run('zellij', ['kill-session', session]); } catch {} }
  client?.kill();
  console.log(`Stopped private session; smoke evidence: ${root}`);
}
