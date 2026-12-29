// Real Pi input, session journal and agent/tool loop; only the model stream is scripted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";

function installedSdk() {
  if (process.env.PI_SDK_ROOT) return realpathSync(process.env.PI_SDK_ROOT);
  const cli = process.env.PATH.split(delimiter).map(dir => join(dir, "pi")).find(existsSync);
  if (!cli) return;
  const shim = realpathSync(cli), target = shim.endsWith(".js") ? shim : readFileSync(shim, "utf8").match(/^# cmd-shim-target=(.+)$/m)?.[1];
  if (!target) throw Error("Unknown Pi shim; set PI_SDK_ROOT");
  for (let dir = dirname(realpathSync(target)); dir !== dirname(dir); dir = dirname(dir)) {
    const pkg = join(dir, "package.json");
    if (existsSync(pkg) && JSON.parse(readFileSync(pkg, "utf8")).name === "@earendil-works/pi-coding-agent") return dir;
  }
}
const sdk = installedSdk();
for (const plain of [false, true]) test(plain
  ? "installed Pi: /xdev outside Git reaches the first model call as ordinary xdev and resumes without enrollment"
  : "installed Pi: one interactive /xdev on a fresh saved TUI binds its exact request and switches the next model turn to the sealed check", {
  skip: !sdk && "Pi SDK not installed", timeout: 30_000,
}, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "xdev-native-input-")));
  const cwd = join(root, "repo"), agentDir = join(root, "config"), sessions = join(root, "sessions"), store = join(root, "sealed");
  for (const dir of [cwd, agentDir, sessions, join(root, "home")]) mkdirSync(dir);
  // This test file runs in its own Node test worker. Isolate even SDK resource discovery.
  const env = { ...process.env };
  const resetEnv = values => { for (const k of Object.keys(process.env)) delete process.env[k]; Object.assign(process.env, values); };
  const priorDir = process.cwd();
  t.after(() => { process.chdir(priorDir); resetEnv(env); });
  resetEnv({ HOME: join(root, "home"), PATH: "/usr/bin:/bin", TMPDIR: root, PI_CODING_AGENT_DIR: agentDir,
    PI_OFFLINE: "1", PI_TELEMETRY: "0", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  process.chdir(cwd);
  t.mock.method(globalThis, "fetch", () => { throw Error("No network permitted in native xdev fixture"); });
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd });
  if (!plain) {
    git("init", "--quiet");
    writeFileSync(join(cwd, "parity.test.mjs"), "import assert from 'node:assert/strict';\nassert.equal((-3 % 2) === 0, false);\n");
    git("add", "parity.test.mjs");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@localhost", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  }
  const pi = await import(join(sdk, "dist/index.js"));
  assert.ok(["1.7.0", "1.8.0", "1.10.0", "1.11.0"].includes(pi.VERSION), `Unsupported Pi input boundary: ${pi.VERSION}`);
  const { AuthStorage } = await import(join(sdk, "dist/core/auth-storage.js"));
  const { registerSessionSupervisor, GATE_ENTRY } = await import("../shell/config/pi/extensions/session-supervisor.ts");
  const runtime = await pi.ModelRuntime.create({ credentials: AuthStorage.inMemory(), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
  runtime.registerProvider("fixture", { api: "openai-responses", baseUrl: "https://fixture.invalid", apiKey: "fixture",
    models: [{ id: "offline", name: "offline", reasoning: false, input: ["text"], contextWindow: 65536, maxTokens: 1024,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const model = runtime.getModel("fixture", "offline"), calls = [], errors = [], notices = [];
  const settingsManager = pi.SettingsManager.inMemory({ defaultProvider: model.provider, defaultModel: model.id,
    retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off", enableAnalytics: false, enableInstallTelemetry: false });
  const bind = async (sm, allowContinuation = false) => {
    const resourceLoader = new pi.DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noContextFiles: true,
      noPromptTemplates: true, noSkills: true, noThemes: true, extensionFactories: [api => registerSessionSupervisor({ ...api, exec: undefined }, {
        tasksDir: join(root, "scheduler"), xdevRoot: store, PI_MAX_CONTINUATIONS: allowContinuation ? undefined : "0" })] });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);
    const { session } = await pi.createAgentSession({ cwd, agentDir, sessionManager: sm, resourceLoader, settingsManager, modelRuntime: runtime, model });
    await session.bindExtensions({ mode: "tui", onError: e => errors.push(e), uiContext: { notify: message => notices.push(message) } });
    return session;
  };
  // Assert against deltas in the actual provider-facing transcript, not pi.getActiveTools().
  const ai = [join(sdk, "node_modules/@earendil-works/pi-ai"), join(dirname(sdk), "pi-ai")].find(existsSync);
  const { getCurrentTools } = await import(join(ai, "dist/utils/transcript.js"));
  let resumeContext;
  runtime.streamSimple = (m, { messages }) => {
    calls.push(getCurrentTools(messages).map(t => t.name));
    const prep = !plain && calls.length === 1;
    const msg = { role: "assistant", model: m.id, provider: m.provider, api: m.api, timestamp: Date.now(),
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } }, stopReason: prep ? "toolUse" : "stop",
      content: prep ? [{ type: "toolCall", id: "fixture-prepare", name: "xdev_prepare", arguments: { route: "sealed",
        criterion: "The odd negative fixture passes.", paths: ["parity.test.mjs"], test: "parity.test.mjs", expect: "No failed assertions" } }]
        : [{ type: "text", text: "Fixture ends before execution or delivery." }] };
    if (calls.length >= 3 || plain) {
      resumeContext = messages;
      // End the resumed run at the stream boundary. No implementation, check, review or nudge.
      Object.assign(msg, { stopReason: "error", errorMessage: "Offline fixture end", content: [] });
    }
    return { result: async () => msg, async *[Symbol.asyncIterator]() {
      yield msg.stopReason === "error" ? { type: "error", reason: "error", error: msg } : { type: "done", reason: msg.stopReason, message: msg };
    } };
  };
  const sm = pi.SessionManager.create(cwd, sessions), file = sm.getSessionFile();
  const session = await bind(sm), close = async s => { await s.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }); s.dispose(); };
  const request = plain ? "Plan this release" : "Keep  the odd negative case.\nPreserve this exact request.", command = `/xdev ${request}`;
  try {
    assert.equal(existsSync(file), false, "no dummy first user turn");
    await session.sendUserMessage(command, { expandPromptTemplates: true });
    await session.prompt(command, { source: "rpc" });
    assert.deepEqual(calls, []); assert.equal(existsSync(join(cwd, ".tmp")), false);
    await session.prompt(command, { source: "interactive" });
    const branch = sm.getBranch();
    if (plain) {
      assert.equal(calls.length, 1); assert.ok(calls[0].includes("write") && calls[0].includes("bash"));
      assert.ok(!calls[0].includes("xdev_prepare") && !calls[0].includes("xdev_check"));
      assert.match(JSON.stringify(resumeContext), /Ordinary xdev/);
      assert.equal(branch.find(e => e.customType === "pi:xdev:intake").data.route, "ordinary");
      assert.ok(!branch.some(e => e.customType === GATE_ENTRY));
      assert.equal(existsSync(join(cwd, ".git")) || existsSync(store), false);
    } else {
      const receipt = branch.find(e => e.message?.role === "toolResult");
      assert.equal(receipt?.message.toolName, "xdev_prepare", JSON.stringify({ errors, notices, calls }));
      assert.equal(receipt.message.isError, false, JSON.stringify(receipt.message.content));
      assert.equal(calls.length, 2); assert.ok(calls[0].includes("xdev_prepare")); assert.ok(!calls[0].includes("xdev_check"));
      assert.ok(calls[0].includes("read") && !calls[0].some(n => ["write", "edit", "bash"].includes(n)), JSON.stringify(calls[0]));
      assert.ok(calls[1].includes("xdev_check") && calls[1].includes("write")); assert.ok(!calls[1].includes("xdev_prepare"));
      const pin = branch.find(e => e.customType === GATE_ENTRY)?.data;
      assert.ok(pin); assert.equal(pin.session, file);
      const goal = JSON.parse(readFileSync(join(store, pin.run, "goal.v1.json"), "utf8"));
      assert.equal(goal.request, request); assert.equal(goal.repo, cwd);
      assert.equal(JSON.parse(readFileSync(join(dirname(goal.plan), "contract.json"), "utf8")).request, request);
    }
    assert.deepEqual(branch.filter(e => e.message?.role === "user").map(e => e.message.content[0].text), [command]);
    assert.deepEqual(errors, []);
  } finally { await close(session); }
  const entryType = plain ? "pi:xdev:intake" : GATE_ENTRY;
  const original = sm.getBranch().find(e => e.customType === entryType).data;
  const recordFile = plain ? join(cwd, ".tmp/xdev/plan-this-release/contract.json") : join(store, original.run, "gate.json");
  const originalRecord = readFileSync(recordFile, "utf8"), turnCount = calls.length;
  const reopened = await bind(pi.SessionManager.open(file), true);
  try {
    assert.equal(reopened.getActiveToolNames().includes("xdev_check"), !plain);
    assert.equal(calls.length, turnCount, "reopen is passive");
    await reopened.prompt(command, { source: "interactive" });
    await reopened.waitForIdle(); // Native sendMessage started a separate custom turn during input preflight.
    assert.equal(calls.length, turnCount + 1, JSON.stringify({ errors, notices }));
    const branch = reopened.sessionManager.getBranch();
    const wakes = branch.filter(e => e.type === "custom_message" && e.customType === "session-supervisor:bound-wake:v1");
    assert.equal(wakes.length, 1); assert.equal(wakes[0].details.request, original.request);
    assert.equal(wakes[0].details.session, file); assert.equal(wakes[0].details.kind, "idle");
    assert.ok(JSON.stringify(resumeContext).includes(wakes[0].details.prompt), "the model receives the resolved bound wake, not just a ticket");
    assert.equal(calls.at(-1).includes("xdev_check"), !plain); assert.ok(!calls.at(-1).includes("xdev_prepare"));
    assert.deepEqual(branch.filter(e => e.message?.role === "user").map(e => e.message.content[0].text), [command]);
    assert.deepEqual(branch.filter(e => e.customType === entryType).map(e => e.data), [original]);
    assert.equal(readFileSync(recordFile, "utf8"), originalRecord, "reuse must not replace the contract or rebaseline");
    assert.deepEqual(errors, []);
  } finally { await close(reopened); }
});
