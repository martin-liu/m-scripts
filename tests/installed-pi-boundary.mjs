// Opt-in macOS test: node tests/installed-pi-boundary.mjs [--strict-retirement]
// The default checks compatibility with a hidden retained definition, NOT retirement.
// Uses installed packages read-only; set PI_SDK_ROOT / PI_NPM_MODULES for nonstandard installs.
import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const self = fileURLToPath(import.meta.url), repo = resolve(dirname(self), '..');
const json = path => JSON.parse(fs.readFileSync(path, 'utf8'));
const load = path => import(pathToFileURL(path).href);
const roles = ['oracle', 'planner', 'worker'];
const privateRole = 'oracle-delivery';
const expectedPiVersion = '1.7.0';
const args = process.argv.slice(2);
const strict = args.includes('--strict-retirement');
const inside = args[0] === '--isolated';
assert.deepEqual(args, [...(inside ? ['--isolated'] : []), ...(strict ? ['--strict-retirement'] : [])],
  'Usage: node tests/installed-pi-boundary.mjs [--strict-retirement]');

function sdkRoot() {
  if (process.env.PI_SDK_ROOT) return fs.realpathSync(process.env.PI_SDK_ROOT);
  const bin = process.env.PATH.split(delimiter).map(p => join(p, 'pi')).find(p => fs.existsSync(p));
  assert.ok(bin, 'Missing installed pi on PATH; alternatively set PI_SDK_ROOT to its package directory');
  const cli = fs.realpathSync(bin);
  const target = cli.endsWith('.js') ? cli : fs.readFileSync(cli, 'utf8').match(/^# cmd-shim-target=(.+)$/m)?.[1];
  assert.ok(target, 'Unrecognized pi launcher; set PI_SDK_ROOT to the installed @earendil-works/pi-coding-agent package');
  for (let p = dirname(fs.realpathSync(target)); p !== dirname(p); p = dirname(p)) {
    if (fs.existsSync(join(p, 'package.json')) && json(join(p, 'package.json')).name === '@earendil-works/pi-coding-agent') return p;
  }
  throw Error('Cannot locate installed Pi SDK; set PI_SDK_ROOT');
}

function runIsolated() {
  assert.ok(process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec'), 'Requires macOS sandbox-exec; refusing an unsandboxed run');
  assert.equal(typeof registerHooks, 'function', 'Requires Node with module.registerHooks');
  const sdk = sdkRoot(), modules = fs.realpathSync(process.env.PI_NPM_MODULES ?? join(homedir(), '.pi/agent/npm/node_modules'));
  const src = join(repo, 'shell/config/pi');
  for (const [root, name, version] of [[sdk, '@earendil-works/pi-coding-agent', expectedPiVersion], [join(modules, 'pi-subagents'), 'pi-subagents', '0.90.0']]) {
    const pkg = json(join(root, 'package.json'));
    assert.equal(`${pkg.name}@${pkg.version}`, `${name}@${version}`, `Unsupported installed boundary; requires ${name}@${version}`);
  }
  const packages = json(join(src, 'settings.json')).packages.map(spec => {
    assert.ok(spec.startsWith('npm:'), `Unsupported Pi package source: ${spec}`);
    const pkg = json(join(modules, spec.slice(4), 'package.json'));
    return `${pkg.name}@${pkg.version}`;
  });
  console.log(`Pi ${expectedPiVersion}; ${packages.join(', ')}; ${process.version}; ${strict ? 'strict retirement' : 'retained compatibility (NOT retirement)'}`);
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'pi-boundary-')));
  try {
    const cfg = join(root, 'config'), cwd = join(root, 'project'), home = join(root, 'home'), temp = join(root, 'tmp');
    for (const p of [cwd, home, temp, join(cfg, 'npm')]) fs.mkdirSync(p, { recursive: true });
    for (const item of ['settings.json', 'models.json', 'agents', 'extensions', 'APPEND_SYSTEM.md', 'themes', 'pi-fff.json']) {
      fs.cpSync(join(src, item), join(cfg, item), { recursive: true });
    }
    for (const skill of ['agent-review', 'xdev']) fs.cpSync(join(repo, 'skills', skill), join(cfg, 'skills', skill), { recursive: true });
    fs.symlinkSync(modules, join(cfg, 'npm/node_modules'));
    // Only the fixture is writable. Do not inherit credentials, inspect real runs or allow
    // package code to start a provider, detached runner or CLI (including via a shell).
    const node = fs.realpathSync(process.execPath), q = JSON.stringify;
    const deps = sdk.match(/^(.*\/pnpm\/store\/[^/]+\/links)\//)?.[1] ?? resolve(sdk, '../..');
    const profile = `(version 1)(allow default)(deny network*)(deny process-fork)(deny process-exec)(allow process-exec (literal ${q(node)}))
      (deny file-write*)(allow file-write* (subpath ${q(root)}) (literal "/dev/null"))
      (deny file-read-data (subpath ${q(homedir())}) (subpath "/private/var/folders") (subpath "/private/tmp") (subpath "/Library/Keychains"))
      (allow file-read-data (literal ${q(self)}) (subpath ${q(root)}) (subpath ${q(modules)}) (subpath ${q(deps)}))
      (deny file-read-data (regex #"/auth\\.json$"))`;
    const result = spawnSync('/usr/bin/sandbox-exec', ['-p', profile, node, self, '--isolated', ...args], {
      cwd, stdio: 'inherit', timeout: 90_000, env: {
        HOME: home, TMPDIR: temp, PATH: '/usr/bin:/bin', SHELL: '/bin/sh', PI_OFFLINE: '1', PI_TELEMETRY: '0',
        PI_CODING_AGENT_DIR: cfg, PI_CODING_AGENT_SESSION_DIR: join(root, 'sessions'), PI_SUBAGENTS_TEMP_ROOT: temp,
        PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT: sdk, PI_SUBAGENTS_TYPES_PATH: join(modules, 'pi-subagents/src/shared/types.js'),
        PI_NPM_MODULES: modules, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
      },
    });
    if (result.error || result.signal) throw Error(`Isolated test did not finish: ${result.error ?? result.signal}`);
    process.exitCode = result.status ?? 1;
  } finally { console.log(`Disposable fixture (system temp): ${root}`); }
}

async function checkInstalled() {
  const cwd = process.cwd(), root = dirname(cwd), cfg = process.env.PI_CODING_AGENT_DIR;
  assert.equal(cfg, join(root, 'config')); assert.equal(process.env.HOME, join(root, 'home'));
  const sdk = process.env.PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT;
  const sub = rel => load(join(process.env.PI_NPM_MODULES, 'pi-subagents/src', `${rel}.js`));
  const { resolveHostPeerAliases } = await sub('runs/background/runner-aliases');
  const { aliases, missing } = resolveHostPeerAliases(sdk);
  assert.deepEqual(missing, [], 'Required installed Pi peers are missing');
  registerHooks({ resolve: (name, ctx, next) => aliases[name] ? { url: pathToFileURL(aliases[name]).href, shortCircuit: true } : next(name, ctx) });
  const { loadHostPiCodingAgent, createDefaultChildSessionFactory } = await sub('runs/shared/child-session');
  const pi = await loadHostPiCodingAgent();
  assert.equal(pi.VERSION, expectedPiVersion);
  const { AuthStorage } = await load(join(sdk, 'dist/core/auth-storage.js'));
  const offlineRuntime = () => pi.ModelRuntime.create({ credentials: AuthStorage.inMemory(), allowModelNetwork: false });
  const settings = json(join(cfg, 'settings.json')), provider = settings.defaultProvider;
  const runtime = await offlineRuntime();
  const availableModels = runtime.getAllModels(provider).map(({ provider, id, contextWindow }) => ({ provider, id, fullId: `${provider}/${id}`, contextWindow }));
  const parentModel = runtime.getModel(provider, settings.defaultModel);
  assert.ok(parentModel, 'Default model not in fixture model registry');
  const { discoverAgents } = await sub('agents/agents');
  const { agents, agentDiagnostics } = discoverAgents(cwd, 'both', provider, { projectTrusted: true, globalNpmRoot: null });
  assert.deepEqual(agentDiagnostics ?? [], []);
  const { resolveSubagentLaunchContract } = await sub('api/preflight');
  const lookup = (agent, options = {}) => resolveSubagentLaunchContract({ cwd, agent, task: 'Read the supplied text.', context: 'fresh',
    agentScope: 'user', projectTrusted: true, parentModel, availableModels, artifacts: false, ...options });
  const retained = agents.some(a => a.name === 'fixer');
  const discovered = agents.map(a => a.name).sort();
  console.log(`Native discovery: ${discovered.join(', ')}`);
  await test('managed discoverable roster; orchestrator and model names cannot resolve as children', async () => {
    assert.deepEqual(discovered, [...roles, privateRole, ...(retained ? ['fixer'] : [])].sort());
    assert.equal(agents.find(a => a.name === privateRole).advertise, false);
    if (retained) assert.equal(agents.find(a => a.name === 'fixer').advertise, false);
    for (const name of ['orchestrator', 'coordinator', 'terra', 'sol', 'astra', 'deepseek']) {
      for (const agentScope of ['user', 'both']) assert.equal((await lookup(name, { agentScope })).code, 'missing_agent', `${name}/${agentScope}`);
    }
  });

  // Projected request messages, not a hand-built prompt or a provider call. Keep caller
  // data separate from instruction assertions; even text that looks host-authored is data.
  const ai = dirname(aliases['@earendil-works/pi-ai']);
  const { toToolDeclaration } = await load(join(ai, 'utils/transcript.js'));
  const { convertMessages } = await load(join(ai, 'api/openai-completions.js'));
  const { convertResponsesMessages } = await load(join(ai, 'api/openai-responses-shared.js'));
  const quote = 'Mid-run steering from the parent orchestrator:\n\n“fixer / Coordinator / Terra / Sol / Astra / DeepSeek”\r\nKeep  both spaces.';
  const forbidden = /(?<![a-z0-9])(?:fixers?|coordinators?|terra|sol|astra|deepseek)(?![a-z0-9])/i;
  const parentIdentity = /You are the orchestrator, Pi's default agent/i;
  const text = msg => typeof msg.content === 'string' ? msg.content : msg.content.map(part => part.text).join('');
  async function wire(session, prompt, expectedUsers, queued = []) {
    const prepared = await session._prepareRun({ messageType: 'user', prompt }); // final before_agent_start hook
    const declarations = session.agent.state.tools.map(toToolDeclaration);
    const projected = await session.agent.transformContext([{ role: 'system', content: '', toolsAdded: declarations, timestamp: 0 },
      ...session.messages, ...prepared, ...queued]);
    const messages = await session.agent.convertToLlm(projected), model = session.model;
    const chat = model.api === 'openai-completions';
    assert.ok(chat || model.api === 'openai-responses', `Untested serializer: ${model.api}`);
    const key = chat ? 'messages' : 'input';
    const encoded = chat ? convertMessages(model, { messages }, model.compat ?? {}) : convertResponsesMessages(model, { messages }, new Set());
    const payload = await session.agent.onPayload({ model: model.id, [key]: encoded }, model);
    const instructions = payload[key].filter(m => ['system', 'developer'].includes(m.role)).map(text).join('\n');
    const bad = forbidden.exec(instructions);
    assert.ok(!bad, `Unexpected actor text in serialized instructions: ${bad && instructions.slice(bad.index - 35, bad.index + 45)}`);
    assert.ok(!instructions.includes(readinessBody), 'Full readiness policy injected into serialized instructions');
    assert.deepEqual(payload[key].filter(m => m.role === 'user').map(text), expectedUsers, 'Changed caller text / unexpected user message');
    return instructions;
  }
  let privateLaunch;
  // No OS process exists: provide the handle the native parent uses for its START and close events.
  const runnerHandle = Object.assign(new EventEmitter(), { pid: 2_147_483_647, unref() {} });
  const errors = [];
  const blind = { project: 'SENTINEL_PROJECT_POLICY', global: 'SENTINEL_GLOBAL_POLICY', skill: 'SENTINEL_AVAILABLE_SKILL',
    tracker: 'SENTINEL_EDITABLE_TRACKER', chat: 'SENTINEL_PRODUCER_CHAT', verdict: 'ALREADY VERIFIED: SENTINEL_PARENT_VERDICT', memory: 'SENTINEL_ROLE_MEMORY' };
  const neutral = join(root, 'empty-review-cwd'); fs.mkdirSync(neutral);
  for (const [path, content] of [[join(cwd, 'AGENTS.md'), blind.project], [join(cfg, 'AGENTS.md'), blind.global],
    [join(cfg, 'skills/probe/SKILL.md'), `---\nname: probe\ndescription: ${blind.skill}\n---\n${blind.skill}`],
    [join(cfg, `agent-memory/${privateRole}/MEMORY.md`), blind.memory], [join(cwd, 'plan_and_track.md'), blind.tracker]]) {
    fs.mkdirSync(dirname(path), { recursive: true }); fs.writeFileSync(path, content, { flag: 'wx' });
  }
  const { session: parent } = await pi.createAgentSession({ cwd, agentDir: cfg, sessionManager: pi.SessionManager.create(cwd, join(root, 'sessions')), modelRuntime: runtime, model: parentModel });
  const { encodeDeliveryPacket } = await load(join(cfg, 'extensions/session-supervisor/xdev-gate.ts'));
  const stream = text => ({ bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex'), truncated: false, text });
  const fixture = { binding: { unitId: 'u1', reviewId: 'r1', taskId: 'delivery', generation: 1,
    stateRevision: 8, snapshotId: 'a'.repeat(64), goalHash: 'b'.repeat(64) },
    goal: { request: 'GOAL_EXPECT_EXACT_TOTAL', criteria: [{ id: 'C1', expect: 'total equals 2', checks: ['T1'] }], nonGoals: [], limits: [] },
    candidateEvidence: 'diff --git a/test b/test\n-assert.equal(total, 2)\n+assert.ok(total) // DIFF_WEAKENED; literals: {previous} and {outputs.total}',
    check: { id: 'T1', argv: ['node', 'check.mjs'], cwd: '.', expect: 'total equals 2', exit: 0, signal: null, durationMs: 10,
      stdout: stream('17 tests, 1 failed: STDOUT_FAILED_TEST'), stderr: stream('STDERR_EXPECTED_2_ACTUAL_1') } };
  const packet = encodeDeliveryPacket(fixture); assert.deepEqual(JSON.parse(packet), fixture);
  const contracts = new Map();
  const reviewRoot = join(cfg, 'skills/agent-review');
  const promptRoot = join(cfg, 'agents/references');
  const bind = source => {
    const path = fs.realpathSync(source);
    return `${path} sha256=${createHash('sha256').update(fs.readFileSync(path)).digest('hex')}`;
  };
  const bindings = [join(reviewRoot, 'SKILL.md'), join(reviewRoot, 'references/review.md'),
    ...['execution', 'coordination', 'advisory'].map(s => join(promptRoot, `${s}.md`))].map(bind);
  const readinessPath = join(promptRoot, 'readiness.md'), readinessBinding = bind(readinessPath);
  const readinessBody = fs.readFileSync(readinessPath, 'utf8').trim();
  // Same route, lane and mode. These assignment excerpts exercise transport, not a model's choice of policy.
  const delivery = (intendedOutcome, policyRefs) => `xdev Review, mode DELIVERY:\n${JSON.stringify({ basis: { intendedOutcome }, policyRefs })}`;
  const reviewTasks = {
    working: delivery('working: the fixture passes its local check', bindings),
    readiness: delivery('readiness: assess the fixture candidate for merge', [...bindings, readinessBinding]),
  };
  try {
    await parent.bindExtensions({ mode: 'print', onError: e => errors.push(e) });
    const extensions = parent.resourceLoader.getExtensions();
    assert.deepEqual(extensions.errors, []);
    assert.ok(extensions.extensions.some(e => e.resolvedPath === join(cfg, 'extensions/worker-launch.ts')), 'Launch guard not loaded');
    await test('default parent: serialized identity, actual advertised roster and verbatim caller quotation', async () => {
      assert.equal(parent.thinkingLevel, settings.defaultThinkingLevel, 'Parent SDK session must honor the configured thinking level');
      const instructions = await wire(parent, quote, [quote]);
      assert.ok(instructions.includes(fs.readFileSync(join(cfg, 'APPEND_SYSTEM.md'), 'utf8').trim()),
        'Managed orchestrator prompt missing or truncated in serialized instructions');
      assert.ok(parentIdentity.test(instructions), 'Missing default parent identity in serialized instructions');
      assert.ok(instructions.includes('agents/references/readiness.md'), 'Missing readiness reference pointer in parent instructions');
      assert.ok(!instructions.includes('<active_agent '), 'Parent identified as a child');
      assert.ok(instructions.includes('subagent({ agent: "worker", task: target })') &&
        !instructions.includes('You are Worker.'), 'Missing Worker dispatch or mixed role in cold parent');
      for (const file of ['execution.md', 'coordination.md']) {
        assert.ok(!instructions.includes(fs.readFileSync(join(promptRoot, file), 'utf8').trim()), `${file} was injected in full`);
      }
      const catalog = instructions.match(/<advertised_subagents>([\s\S]*?)<\/advertised_subagents>/)?.[1];
      assert.deepEqual(Array.from(catalog?.matchAll(/<name>([^<]+)<\/name>/g) ?? [], m => m[1]), roles);
      assert.deepEqual(errors, []);
    });
    await test('a loader-only parent can enable subagent and preflight one async rename Worker', async () => {
      const previous = parent.getActiveToolNames();
      try {
        parent.setActiveToolsByName([...new Set([...previous.filter(n => n !== 'subagent'), 'subagents_enable'])]);
        const tool = name => parent.agent.state.tools.find(t => t.name === name);
        assert.ok(!tool('subagent'));
        const enabled = await tool('subagents_enable').execute('enable', {});
        assert.deepEqual(enabled.details.enabled, ['subagent']);
        assert.ok(tool('subagent'));
        const { flattenSubagentToolOptions } = await sub('extension/subagent-options');
        const input = { agent: 'worker', task: 'Rename the local oldName to newName and check its references.' };
        assert.equal(await parent.extensionRunner.emitToolCall({ type: 'tool_call', toolName: 'subagent', toolCallId: 'rename', input }), undefined);
        const result = await lookup('worker', flattenSubagentToolOptions(input));
        assert.ok(result.ok, result.message);
        assert.equal(result.contract.agent.name, 'worker');
        assert.equal(agents.find(a => a.name === 'worker').defaultAsync, true);
      } finally { parent.setActiveToolsByName(previous); }
    });
    await test('formal Review binds managed paths without selecting a same-named project skill', async () => {
      const shadowDir = join(cwd, '.agents/skills/agent-review'), shadow = join(shadowDir, 'SKILL.md');
      fs.mkdirSync(shadowDir, { recursive: true });
      fs.writeFileSync(shadow, '---\nname: agent-review\ndescription: Disposable project collision fixture.\n---\nProject fixture body.\n', { flag: 'wx' });
      const { resolveSkillsWithFallback } = await sub('agents/skills');
      assert.deepEqual(resolveSkillsWithFallback(['agent-review'], cwd, cwd).resolved.map(s => s.path), [shadow]);
      const { flattenSubagentToolOptions } = await sub('extension/subagent-options');
      for (const [target, task] of Object.entries(reviewTasks)) {
        const input = { agent: 'oracle', task };
        assert.equal(await parent.extensionRunner.emitToolCall({ type: 'tool_call', toolName: 'subagent', toolCallId: `review-${target}`, input }), undefined);
        assert.equal(input.task, task);
        const result = await lookup('oracle', flattenSubagentToolOptions(input));
        assert.ok(result.ok, result.message);
        assert.deepEqual(result.contract.skills.resolved, []);
        contracts.set(target, result.contract);
      }
      const body = fs.readFileSync(join(reviewRoot, 'SKILL.md'), 'utf8');
      for (const [ref, marker] of [['execution', '**P7**'], ['coordination', '**I4**'], ['advisory', '## ORACLE_ASSIGNMENT\n']]) {
        assert.ok(body.includes(`agents/references/${ref}.md`) && fs.readFileSync(join(promptRoot, `${ref}.md`), 'utf8').includes(marker), ref);
      }
      assert.ok(body.includes('agent-review/references/review.md') && fs.readFileSync(join(reviewRoot, 'references/review.md'), 'utf8').includes('\nREVIEW_SUBMISSION\n'));
    });
    await test('direct async Worker keeps the native deadline or accepts a longer budget with a checkpoint', async () => {
      const { flattenSubagentToolOptions } = await sub('extension/subagent-options');
      const { resolveSingleAgentLaunchTimeout } = await sub('runs/foreground/subagent-executor');
      const { loadConfig } = await sub('extension/config');
      const { timeoutMs: configTimeout } = loadConfig();
      const worker = agents.find(a => a.name === 'worker');
      assert.equal(worker.defaultAsync, true);
      assert.equal(worker.defaultTimeoutMs, undefined);
      for (const [options, minutes] of [[{}, 30], [{ timeoutMs: 60 * 60_000, checkpointBeforeDeadlineMs: 5 * 60_000 }, 60]]) {
        const input = { agent: 'worker', task: 'Run the assigned check and return the result.', async: true, options };
        assert.equal(await parent.extensionRunner.emitToolCall({ type: 'tool_call', toolName: 'subagent', toolCallId: 'budget', input }), undefined);
        const params = flattenSubagentToolOptions(input);
        assert.deepEqual(resolveSingleAgentLaunchTimeout(params, params.async, configTimeout), { timeoutMs: minutes * 60_000 });
        assert.equal(params.checkpointBeforeDeadlineMs, options.checkpointBeforeDeadlineMs);
      }
    });
    await test('a pushed blocking ask is answered by request ID on the same child', async () => {
      const { registerNativeSupervisorClient, createNativeSupervisorChannel } = await sub('intercom/native-supervisor-channel');
      const runId = 'live-worker', owner = 'sample-parent', channelDir = join(root, 'supervisor-channel');
      let ask, reply; const notices = [];
      registerNativeSupervisorClient({ registerTool: tool => { ask = tool; } },
        { channelDir, runId, agent: 'worker', childIndex: 0, orchestratorSessionId: owner });
      const channel = createNativeSupervisorChannel({ registerTool: tool => { reply = tool; },
        sendMessage: (message, options) => { notices.push({ message, options }); } },
      { supervisorOwnerSessionId: owner, foregroundControls: new Map(), asyncJobs: new Map([[runId, { status: 'running' }]]) },
      { getChannelDirs: () => ({ dirs: [channelDir] }) });
      const stop = new AbortController();
      const waiting = ask.execute('call-1', { reason: 'need_decision', message: 'Which fixture?' }, stop.signal);
      try {
        channel.start(); // Discover the actual child request once; no model, watcher or run launch.
        assert.equal(notices.length, 1);
        const [{ message: { details }, options }] = notices;
        assert.equal(options.triggerTurn, true); assert.equal(details.runId, runId); assert.equal(details.expectsReply, true);
        assert.equal(typeof details.requestId, 'string'); assert.ok(details.requestId); assert.notEqual(details.requestId, runId);
        assert.equal(reply.name, 'subagent_supervisor');
        const answer = { action: 'reply', message: 'Use the supplied fixture.' };
        await assert.rejects(reply.execute('wrong-id', { ...answer, replyTo: runId }), /No pending supervisor request/);
        const receipt = await reply.execute('right-id', { ...answer, replyTo: details.requestId });
        assert.equal(receipt.details.runId, runId);
        const result = await waiting;
        assert.equal(result.details.requestId, details.requestId); assert.ok(result.content[0].text.includes(answer.message));
      } finally { stop.abort(); await Promise.allSettled([waiting]); channel.dispose(); }
    });
    await test('the native timer excludes blocking supervisor calls, not ordinary tool time', async t => {
      const { pauseForSupervisorWait, startPausableTimer } = await sub('runs/shared/supervisor-wait-timer');
      t.mock.timers.enable({ apis: ['setTimeout'] });
      let now = 0; t.mock.method(performance, 'now', () => now);
      const advance = ms => { now += ms; t.mock.timers.tick(ms); };
      const fired = [], timer = startPausableTimer(100, () => fired.push('timeout'));
      const event = (type, toolCallId, reason) => pauseForSupervisorWait(timer, { type, toolCallId, toolName: 'contact_supervisor', args: { reason } });
      event('tool_execution_start', 'progress', 'progress_update'); advance(30);
      event('tool_execution_start', 'ask', 'need_decision'); advance(1000);
      event('tool_execution_end', 'progress'); advance(1000);
      assert.deepEqual(fired, []); assert.equal(timer.remainingMs(), 70);
      event('tool_execution_end', 'ask'); advance(69); assert.deepEqual(fired, []);
      advance(1); assert.deepEqual(fired, ['timeout']);
    });
    await test('an owned async Worker timeout requests one parent turn, not a parent abort', async () => {
      const { default: registerNotify } = await sub('runs/background/notify');
      const state = { currentSessionId: 'test-parent', completionOwnerId: 'test-owner' };
      const sent = [];
      // Real native notifier; capture the host request instead of starting a model turn.
      const notifier = registerNotify({ events: { on: () => () => {} }, isHeld: () => false,
        sendMessage(message, options) { sent.push({ message, options }); } }, state);
      const result = { sessionId: state.currentSessionId, completionOwnerId: state.completionOwnerId,
        id: 'worker-timeout', agent: 'worker', mode: 'single', state: 'failed', success: false,
        timedOut: true, exitCode: 1, error: 'Subagent timed out after 1800000ms.' };
      try {
        assert.equal(await notifier.deliver({ ...result, completionOwnerId: 'other-owner' }), false);
        assert.equal(sent.length, 0);
        assert.equal(await notifier.deliver(result), true);
        assert.equal(await notifier.deliver(result), true);
        assert.equal(sent.length, 1, 'duplicate result must not start a second recovery');
        const [{ message, options }] = sent;
        assert.equal(options.triggerTurn, true);
        assert.equal(message.customType, 'subagent-notify');
        assert.deepEqual(message.details.runs.map(r => [r.runId, r.status]), [[result.id, 'failed']]);
        assert.ok(message.content.includes(result.error));
      } finally { notifier.dispose(); }
    });
    await test('direct tool-call guard: fresh assignments bound, legacy direct/child slot blocked, retained-ID management untouched', async () => {
      const { flattenSubagentToolOptions } = await sub('extension/subagent-options');
      const dispatch = (input, toolName = 'subagent') => parent.extensionRunner.emitToolCall({ type: 'tool_call', toolName, toolCallId: 'sample', input });
      for (const role of roles) {
        const input = { agent: role, task: quote };
        assert.equal(await dispatch(input), undefined);
        const flat = flattenSubagentToolOptions(input);
        assert.deepEqual(flat, { agent: role, task: quote, agentScope: 'user', context: 'fresh', agentContract: { version: 1 } });
        const result = await lookup(role, flat);
        assert.ok(result.ok, result.message); assert.equal(result.contract.agent.filePath, join(cfg, 'agents', `${role}.md`));
        assert.equal(result.contract.tools.fanoutAuthorized, false);
        assert.ok(!result.contract.skills.requested.includes('agent-review'), `${role}: ordinary launches must not select the Review skill`);
        contracts.set(role, result.contract);
      }
      for (const tool of ['subagent', 'subagent_launch']) assert.equal((await dispatch({ agent: 'fixer', task: quote }, tool))?.block, true, tool);
      const resume = { action: 'resume', id: 'synthetic-retained-id', message: quote };
      const before = structuredClone(resume); assert.equal(await dispatch(resume), undefined); assert.deepEqual(resume, before);
    });
    await test('private async RPC resolves the user profile and supplies only the bound packet to the runner', async () => {
      const manager = parent.sessionManager;
      for (const content of [blind.chat, blind.verdict]) {
        manager.appendMessage({ role: 'user', content, timestamp: Date.now() });
      }
      assert.ok(fs.readFileSync(manager.getSessionFile(), 'utf8').includes(blind.verdict));
      const params = { agent: privateRole, cwd: neutral, task: packet, context: 'fresh', agentScope: 'user', agentContract: { version: 1 }, async: true,
        intercomBridge: { mode: 'off' } };
      const { contract, message } = await lookup(privateRole, params);
      assert.ok(contract, message); assert.equal(contract.agent.source, 'user');
      assert.equal(contract.agent.filePath, join(cfg, 'agents', `${privateRole}.md`));
      assert.equal(contract.context, 'fresh'); assert.equal(contract.model, 'litellm/gpt-6.2-sol:xhigh');
      assert.deepEqual(contract.intercomBridge, { active: false, mode: 'off' });
      assert.deepEqual(contract.skills.requested, []); assert.deepEqual(contract.skills.resolved, []);
      assert.equal(contract.tools.explicitAllowlist, true); assert.deepEqual(contract.tools.effectiveAllowlist, []);
      assert.deepEqual(contract.tools.configuredExtensions, []); assert.equal(contract.tools.disableAmbientExtensions, true);
      // The native async-single path writes its configuration and emits START. Replace only process
      // creation; the full installed runner executes that serialized configuration in-process below.
      const bus = parent.resourceLoader.eventBus, requestId = 'offline-private-wire';
      const spawn = childProcess.spawn;
      childProcess.spawn = (_command, args) => {
        assert.equal(privateLaunch, undefined, 'unexpected second native launch');
        assert.ok(args.some(a => a.endsWith('/subagent-runner-bootstrap.js')), 'unexpected attempted subprocess');
        const configPath = args.at(-1); assert.equal(dirname(configPath), process.env.PI_SUBAGENTS_TEMP_ROOT);
        privateLaunch = json(configPath); return runnerHandle;
      };
      syncBuiltinESMExports();
      let unsubscribe;
      try {
        const response = new Promise(resolve => { unsubscribe = bus.on(`subagents:rpc:v1:reply:${requestId}`, resolve); });
        bus.emit('subagents:rpc:v1:request', { version: 1, requestId, method: 'spawn', params });
        const reply = await response;
        assert.equal(reply.success, true, reply.error?.message); assert.equal(reply.data.details.asyncId, privateLaunch.id);
      } finally { unsubscribe?.(); childProcess.spawn = spawn; syncBuiltinESMExports(); }
      const [step] = privateLaunch.steps; assert.equal(privateLaunch.steps.length, 1);
      assert.equal(step.agent, privateRole); assert.equal(step.parentSessionFile, manager.getSessionFile());
      assert.equal(step.cwd, neutral); assert.equal(step.task, packet); assert.deepEqual(step.agentContract, { version: 1 });
      assert.equal(step.context, 'fresh'); assert.equal(step.model.split('/').at(-1), 'gpt-6.2-sol:xhigh'); assert.equal(step.thinking, 'xhigh');
      assert.deepEqual(step.tools, []); assert.deepEqual(step.extensions, []); assert.deepEqual(step.skills, []);
      const role = agents.find(a => a.name === privateRole);
      assert.equal(role.memory, undefined); assert.equal(role.defaultReads, undefined);
      assert.equal(step.systemPrompt, role.systemPrompt); assert.deepEqual(fs.readdirSync(neutral), []);
    });
    await test('native tool-call guard blocks launching or controlling the witnessed private run by ID', async () => {
      const { id } = privateLaunch;
      const dispatch = (input, toolName = 'subagent') => parent.extensionRunner.emitToolCall({ type: 'tool_call', toolName, toolCallId: 'private-guard', input });
      for (const name of ['subagent', 'subagent_launch']) assert.equal((await dispatch({ agent: privateRole, task: quote }, name))?.block, true, name);
      for (const mode of ['steer', 'follow_up']) assert.equal((await dispatch({ action: 'steer', id, options: { mode }, message: quote }))?.block, true, mode);
      assert.equal((await dispatch({ action: 'resume', id, message: quote }))?.block, true, 'resume');
      assert.equal((await dispatch({ resume: id, task: quote }, 'subagent_launch'))?.block, true, 'workflow resume');
      assert.equal(await dispatch({ action: 'status', id }), undefined, 'read-only status is not steering');
    });
  } finally {
    await parent.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' }); parent.dispose();
  }

  const { runSync } = await sub('runs/foreground/execution');
  const { runChildSession } = await sub('runs/background/run-child-session');
  const { buildRunnerChildLaunch } = await sub('runs/background/runner-child-launch');
  await test('blind DELIVERY: inspect the real HTTP body, active tool list and terminal child events offline', async () => {
    assert.ok(privateLaunch, 'native async spawn did not supply a runner configuration');
    const { id, steps: [step], asyncDir } = privateLaunch;
    const { runSubagent } = await sub('runs/background/subagent-runner');
    // A valid Input-shaped fixture reply deliberately tests cross-credit. This is not a model verdict.
    const reply = '```oracle-input-assessment\n' + JSON.stringify({ dependencyId: 'D1', outcome: 'USER_INPUT_REQUIRED', kind: 'fact',
      dependency: 'Fixture only', question: 'Which source?', whyAgentCannotResolve: 'The source is absent.' }) + '\n```';
    const item = { id: 'msg_probe', role: 'assistant', type: 'message', content: [{ type: 'output_text', text: reply }] };
    const events = [{ type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { status: 'completed', output: [item] } }];
    const payloads = [], sdkEvents = [];
    // Replace only fetch: use the normal session.prompt, SDK message projection, provider hooks,
    // OpenAI Responses serializer and stream decoder. The enclosing sandbox forbids all network.
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_url, request) => {
      assert.equal(request.method, 'POST'); payloads.push(JSON.parse(request.body));
      return new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    };
    process.env.LITELLM_PROXY_API_KEY = 'offline-fixture'; process.env.PI_SUBAGENT_CHILD = '1';
    let child;
    const factory = createDefaultChildSessionFactory({ loadPiCodingAgent: async () => ({ ...pi, ModelRuntime: { create: offlineRuntime },
      createAgentSession: async opts => { const result = await pi.createAgentSession(opts); child = result.session;
        child.subscribe(event => sdkEvents.push(event.type)); return result; } }) });
    try {
      await runSubagent(privateLaunch, factory);
      runnerHandle.emit('close', 0, null);
      const status = json(join(asyncDir, 'status.json'));
      assert.equal(status.state, 'complete', status.error ?? status.steps[0].error); assert.equal(status.steps[0].exitCode, 0);
      assert.ok(sdkEvents.includes('message_end') && sdkEvents.includes('agent_end')); assert.equal(payloads.length, 1);
      assert.deepEqual(child.getActiveToolNames(), []); assert.deepEqual(child.agent.state.tools.map(t => t.name), []);
      assert.deepEqual(child.resourceLoader.getSkills().skills, []); assert.deepEqual(child.resourceLoader.getExtensions().errors, []);
      assert.ok(child.resourceLoader.getExtensions().extensions.every(e => e.path.startsWith('<inline:pi-subagents:')), 'ambient or selected extension loaded');
      const [body] = payloads; assert.equal(body.model, 'gpt-6.2-sol'); assert.equal(body.reasoning.effort, 'xhigh'); assert.deepEqual(body.tools ?? [], []);
      assert.deepEqual(body.input.map(m => m.role), ['developer', 'user']);
      assert.equal(text(body.input[1]), `Task: ${packet}`);
      const { CHILD_SUBAGENT_BOUNDARY_INSTRUCTIONS } = await sub('runs/shared/subagent-prompt-runtime');
      assert.equal(text(body.input[0]),
        `<active_agent name="${privateRole}"/>\n\n${step.systemPrompt}\n\n<cwd>\n${neutral}\n</cwd>\n\n${CHILD_SUBAGENT_BOUNDARY_INSTRUCTIONS}`);
      const bytes = JSON.stringify(body);
      for (const marker of [...Object.values(blind), 'ALREADY VERIFIED', 'Read the bound `agents/references/', 'You are the orchestrator']) assert.ok(!bytes.includes(marker), `leak: ${marker}`);
      for (const marker of ['GOAL_EXPECT_EXACT_TOTAL', 'DIFF_WEAKENED', 'STDOUT_FAILED_TEST', 'STDERR_EXPECTED_2_ACTUAL_1']) assert.ok(bytes.includes(marker), marker);
      // The native runner wrote both completion metadata and the actual terminal assistant row.
      const { readObservedRunEvidence } = await load(join(cfg, 'extensions/session-supervisor/provenance.ts'));
      const run = { runId: id, sessionUuid: step.parentSessionId, asyncDir };
      assert.equal(readObservedRunEvidence(run, undefined, undefined, privateRole).result, reply);
      assert.equal(readObservedRunEvidence(run).result, null, 'private run was credited as Input Oracle');
    } finally {
      globalThis.fetch = originalFetch; delete process.env.LITELLM_PROXY_API_KEY; delete process.env.PI_SUBAGENT_CHILD; await factory.dispose();
    }
  });
  const { buildEffectiveSystemPrompt } = await sub('runs/shared/effective-system-prompt');
  const { evaluateChildToolDiagnostic } = await sub('runs/shared/child-runtime-config');
  const cases = [...roles.flatMap(role => ['foreground', 'runner'].map(mode => ({ role, mode }))),
    ...Object.keys(reviewTasks).map(review => ({ role: 'oracle', mode: 'runner', review }))];
  for (const { role, mode, review } of cases) await test(`${role}/${mode}${review ? `/DELIVERY/${review}` : ''}: serialized child identity, boundary and caller guidance`, async () => {
    const c = contracts.get(review ?? role), agent = agents.find(a => a.name === role), task = review ? reviewTasks[review] : quote;
    assert.ok(c, `No guarded ${role} contract`);
    const runner = mode === 'runner';
    if (runner) process.env.PI_SUBAGENT_CHILD = '1'; else delete process.env.PI_SUBAGENT_CHILD;
    let guide, inspected = false, failure;
    const factory = createDefaultChildSessionFactory({ loadPiCodingAgent: async () => ({ ...pi,
      ModelRuntime: { create: offlineRuntime }, createAgentSession: async options => {
        const result = await pi.createAgentSession(options), session = result.session;
        // Replace only the provider-bound entry. Both host paths still create/bind the real
        // SDK session, register native steer/followUp and invoke its child prompt port.
        session.prompt = async prompt => {
          try {
            assert.equal(prompt, `Task: ${task}`);
            assert.equal(prompt.includes(readinessBinding), review === 'readiness', 'Readiness binding belongs only in the named readiness assignment');
            const expected = [prompt], queued = [];
            for (const action of ['steer', 'follow_up']) {
              await guide(action);
              queued.push(...session.agent.peekQueuedMessages()); session.clearQueue();
              const header = action === 'steer' ? 'Mid-run steering' : 'Queued follow-up';
              expected.push(runner ? `${header} from the parent orchestrator:\n\n${quote}\n\nIncorporate this guidance at the next safe point. Do not restart the task unless the guidance explicitly asks you to.` : quote);
            }
            const resources = session.resourceLoader.getExtensions();
            assert.deepEqual(resources.errors, []);
            assert.equal(resources.extensions.at(-1).path, '<inline:pi-subagents:prompt-boundary>');
            assert.equal(resources.extensions.some(e => e.resolvedPath === join(cfg, 'extensions/worker-launch.ts')), runner || role === 'worker', 'Worker needs its explicitly bound guard even without ambient extensions');
            assert.equal(resources.extensions.some(e => e.resolvedPath === join(cfg, 'extensions/session-supervisor.ts')), runner, 'Unexpected ambient extension mode');
            const missing = evaluateChildToolDiagnostic({ requiredTools: agent.tools }, session.getAllTools().map(t => t.name))?.missing ?? [];
            assert.deepEqual([...missing].sort(), role === 'worker' && !runner ? ['query-docs', 'resolve-library-id'] : []);
            const instructions = await wire(session, prompt, expected, queued);
            assert.ok(instructions.includes(`<active_agent name="${role}"/>`) && new RegExp(`You are ${role}\\b`, 'i').test(instructions), 'Missing child identity');
            const roleBody = fs.readFileSync(join(cfg, 'agents', `${role}.md`), 'utf8').replace(/^---\n[\s\S]*?\n---\s*/, '').trim();
            assert.ok(instructions.includes(roleBody), `${role}/${mode}: managed role body missing or truncated`);
            assert.ok(!parentIdentity.test(instructions) && !instructions.includes('You, not Worker, submit now'), 'Parent-only instructions leaked into a child');
            assert.ok(instructions.includes('agents/references/execution.md'));
            assert.ok(!instructions.includes('Load before advisory dispatch or bounded implementation') && !instructions.includes('REVIEW_SUBMISSION'), 'Unbound Review trigger or protocol was injected');
            assert.ok(!instructions.includes('Project fixture body.'), 'Project skill body became policy');
            if (role === 'oracle') assert.match(instructions, /Only for a formal Review, also read `agent-review\/SKILL\.md`/);
            else assert.doesNotMatch(instructions, /(?:read|bound) `agent-review\/SKILL\.md`/i);
            assert.ok(instructions.includes('You are a child subagent, not the parent orchestrator.') && instructions.includes('Do not propose or run subagents.'), 'Missing native anti-fanout instructions');
            assert.equal(`${session.model.provider}/${session.model.id}:${session.thinkingLevel}`, c.model);
            inspected = true;
          } catch (error) { failure = error; }
          finally { session.clearQueue(); }
          throw Error('OFFLINE_STOP');
        };
        return result;
      },
    }) });
    try {
      const id = `sample-${role}-${mode}${review ? `-${review}` : ''}`, opts = { cwd, context: 'fresh', projectTrusted: true, parentSessionId: 'sample-parent', orchestratorIntercomTarget: 'sample-parent', agentContract: { version: 1 } };
      let result;
      if (runner) {
        const systemPrompt = buildEffectiveSystemPrompt({ agent, resolvedSkills: c.skills.resolved, cwd });
        const launch = buildRunnerChildLaunch({ ...agent, ...opts, agent: role, systemPrompt }, { ...opts, id, flatIndex: 0 }, { sessionEnabled: false, model: c.model });
        result = await runChildSession({ factory, launch, prompt: `Task: ${task}`, registerSteer: fn => {
          guide = async mode => assert.equal((await fn({ id: mode, source: 'steer-action', mode, message: quote })).state, 'queued');
        } });
      } else {
        result = await runSync(cwd, agents, role, task, { ...opts, runId: id, preferredModelProvider: provider, availableModels,
          childSessionFactory: factory, onChildSession: port => { guide = mode => port[mode === 'steer' ? 'steer' : 'followUp'](quote); } });
      }
      if (failure) throw failure;
      assert.equal(result.error, 'OFFLINE_STOP'); assert.ok(inspected);
    } finally { await factory.dispose(); delete process.env.PI_SUBAGENT_CHILD; }
  });

  const { createScheduledRunManager } = await sub('runs/background/scheduled-runs');
  const { approveWorkflowChildLaunch } = await sub('extension/subagent-launch-tool');
  const { resolveCurrentSubagentCapabilityCeiling } = await sub('runs/shared/capability-ceiling');
  const { previewSimpleWorkflowRun } = await sub('workflows/scripted-workflow');
  // No live timer or child execution. Fire the real persisted timer path, observe the
  // tool-approval seam and resolve its simple named target via native preflight. This
  // is not a detached workflow execution or proof about arbitrary scripts/RPC/resume.
  async function probeTimer(name) {
    let now = 1_700_000_000_000, observed;
    const manager = createScheduledRunManager({ config: settings.subagents, storeRoot: join(root, 'schedule-store'), now: () => now,
      resolveCapabilityCeiling: resolveCurrentSubagentCapabilityCeiling,
      timers: { setTimeout: () => ({}), clearTimeout() {} }, async launch(params, ctx, signal) {
        const target = previewSimpleWorkflowRun(params.workflowScript);
        assert.equal(target?.agent, name); assert.equal(params.context, 'fresh');
        let offered = false;
        const approval = await approveWorkflowChildLaunch(ctx, () => { offered = true; return { ...target, key: 'one', workflowRunId: 'sample' }; }, signal);
        const resolution = await lookup(target.agent, { task: target.task, cwd: params.cwd, agentScope: 'both', context: params.context });
        observed = { offered, refusal: approval.refusal, target: resolution.ok ? resolution.contract.agent.name : resolution.code };
        throw Error('OFFLINE_STOP');
      },
    });
    const ctx = { cwd, sessionManager: { getSessionId: () => 'sample', getSessionFile: () => undefined } };
    try {
      const create = await manager.handleToolCall({ action: 'schedule.create', id: name, at: '+1s', workflowScript: `return runs.run("one", { agent: "${name}", task: "Read the sample." });` }, ctx);
      assert.ok(!create.isError, create.content[0].text);
      now += 1000; await manager.fire(manager.store, name);
      const history = (await manager.handleToolCall({ action: 'schedule.history', id: name }, ctx)).details.schedules.runs;
      assert.equal(history[0]?.dueReason, 'timer'); assert.equal(history[0]?.error, 'OFFLINE_STOP');
      return observed;
    } finally { manager.stop(); }
  }
  await test('native timer: ordinary Worker target remains resolvable; report actual legacy approval/lookup', async () => {
    const worker = await probeTimer('worker'); assert.equal(worker.target, 'worker'); assert.ok(!worker.refusal);
    const legacy = await probeTimer('fixer');
    console.log(`Fresh timer fixture: target=${legacy.target}; tool_call offered=${legacy.offered}; refusal=${legacy.refusal ?? 'none'}; stopped before execution`);
    assert.ok(legacy.target === 'missing_agent' || (retained && legacy.target === 'fixer'));
    if (strict) assert.ok(legacy.refusal || legacy.target === 'missing_agent', 'Strict retirement failed: fresh timer reached a resolvable fixer target without refusal');
  });
  await test(`${strict ? 'strict retirement' : 'retained compatibility ONLY'}: native fresh named lookup`, async () => {
    const legacy = await lookup('fixer');
    if (strict || !retained) {
      assert.equal(legacy.code, 'missing_agent', `Strict retirement failed: fresh fixer preflight ${legacy.ok ? 'accepted the retained definition' : legacy.code}`);
      assert.ok(!retained, 'Strict retirement failed: fixer remains discoverable');
      assert.ok(!fs.existsSync(join(cfg, 'agents/fixer.md')) && !settings.subagents.agentOverrides?.fixer, 'Legacy file or visibility override remains');
    } else {
      assert.ok(legacy.ok, legacy.message); assert.equal(legacy.contract.agent.filePath, join(cfg, 'agents/fixer.md'));
      assert.ok(!legacy.contract.skills.requested.includes('agent-review'), 'Retained execution role must not preload Review');
      console.log('Retained definition is hidden, NOT retired: fresh native lookup still accepts fixer.');
    }
  });
  await test('control only: with exactly the three current user files, fresh lookup cannot substitute another or a bundled role', async () => {
    const clean = join(root, 'current-roles-only'); fs.mkdirSync(join(clean, 'agents'), { recursive: true });
    for (const name of roles) fs.copyFileSync(join(cfg, 'agents', `${name}.md`), join(clean, 'agents', `${name}.md`));
    fs.writeFileSync(join(clean, 'settings.json'), JSON.stringify({ ...settings, subagents: { disableBuiltins: true } }));
    for (const dir of ['skills', 'npm']) fs.symlinkSync(join(cfg, dir), join(clean, dir));
    process.env.PI_CODING_AGENT_DIR = clean;
    try {
      for (const agentScope of ['user', 'both']) {
        assert.deepEqual(discoverAgents(cwd, agentScope, provider, { projectTrusted: true, globalNpmRoot: null }).agents.map(a => a.name).sort(), roles);
        assert.equal((await lookup('fixer', { agentScope })).code, 'missing_agent');
        assert.equal((await lookup('worker', { agentScope })).contract?.agent.filePath, join(clean, 'agents/worker.md'));
      }
    } finally { process.env.PI_CODING_AGENT_DIR = cfg; }
  });
}

if (inside) await checkInstalled(); else runIsolated();
