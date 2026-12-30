// Installed Pi sessions, real extensions, SQLite and on-disk journals. No provider, terminal or pane is started.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

function installedSdk() {
  if (process.env.PI_SDK_ROOT) return realpathSync(process.env.PI_SDK_ROOT);
  const bin = process.env.PATH.split(delimiter).map(dir => join(dir, "pi")).find(existsSync);
  if (!bin) return;
  const cli = realpathSync(bin), target = cli.endsWith(".js") ? cli : readFileSync(cli, "utf8").match(/^# cmd-shim-target=(.+)$/m)?.[1];
  assert.ok(target, "Unrecognized Pi launcher; set PI_SDK_ROOT");
  for (let dir = dirname(realpathSync(target)); dir !== dirname(dir); dir = dirname(dir)) {
    const pkg = join(dir, "package.json");
    if (existsSync(pkg) && JSON.parse(readFileSync(pkg, "utf8")).name === "@earendil-works/pi-coding-agent") return dir;
  }
  throw Error("Cannot locate installed Pi SDK; set PI_SDK_ROOT");
}
const sdk = installedSdk();
const DISPATCH = "streams:dispatch", UPDATES = "streams:updates";
const DEBOUNCE = 160, SCAN = 35, SETTLE = DEBOUNCE + 4 * SCAN;
const done = "The fixture turn is complete.\n\nSTATUS:DONE";
const summary = "Noted the stream updates."; // No marker: the real supervisor must NOT continue a pure pm summary.
const alignment = "What's the goal? What's the gap? What's next?";
const dispatch = (id, stream, action) => ({ type: "toolCall", name: "stream_send", id, arguments: { stream, action } });
const toolCall = (id, stream, prompt, options) => dispatch(id, stream, { type: "send", ...(prompt === undefined ? {} : { prompt }), ...options });
const textOf = content => typeof content === "string" ? content : content.map(part => part.text).join("");
const rows = peer => readFileSync(peer.file, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
const batches = (peer, kind) => rows(peer).filter(e => e.type === "custom_message" && e.customType === kind);
async function until(predicate, label) {
  const end = Date.now() + 5_000;
  while (!predicate()) {
    assert.ok(Date.now() < end, `Timed out waiting for ${label}`);
    await delay(15);
  }
}
function assistant(model, reply) {
  const content = typeof reply === "string" ? [{ type: "text", text: reply }] : Array.isArray(reply) ? reply : [reply];
  return { role: "assistant", model: model.id, provider: model.provider, api: model.api, timestamp: Date.now(), content,
    stopReason: content[0].type === "toolCall" ? "toolUse" : "stop", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
      totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
}

// Each case gets a new group of saved sessions; their independent extension instances only share the mailbox on disk.
const native = { skip: !sdk && "Pi SDK not installed", timeout: 90_000 };
async function fixture(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), "streams-native-")), root = realpathSync(temp.path);
  const agentDir = join(root, "agent"), home = join(root, "home");
  for (const dir of [agentDir, home]) mkdirSync(dir);
  const managed = readFileSync(new URL("../shell/config/pi/APPEND_SYSTEM.md", import.meta.url), "utf8");
  writeFileSync(join(agentDir, "APPEND_SYSTEM.md"), managed);
  const previous = { ...process.env }, previousDir = process.cwd();
  function setEnv(values) { for (const k of Object.keys(process.env)) delete process.env[k]; Object.assign(process.env, values); }
  t.after(() => { process.chdir(previousDir); setEnv(previous); temp.remove(); });
  setEnv({ HOME: home, PATH: "/usr/bin:/bin", TMPDIR: root, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1", PI_TELEMETRY: "0",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  process.chdir(root);
  t.mock.method(globalThis, "fetch", () => { throw Error("No network permitted in the stream fixture"); });
  const notices = [], write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (chunk, ...args) => {
    if (typeof chunk === "string" && chunk.startsWith("\x1b]777;")) { notices.push(chunk); return true; }
    return write(chunk, ...args);
  });
  const pi = await import(join(sdk, "dist/index.js"));
  const { createRequire } = await import("node:module");
  const roots = createRequire(join(sdk, "dist/index.js")).resolve.paths("@earendil-works/pi-ai");
  const ai = roots.map(dir => join(dir, "@earendil-works/pi-ai/dist/index.js")).find(existsSync);
  const { normalizeContext, getCurrentSystemPrompt, getCurrentTools } = await import(ai);
  assert.ok(["1.10.0", "1.11.0"].includes(pi.VERSION), pi.VERSION);
  const { AuthStorage } = await import(join(sdk, "dist/core/auth-storage.js"));
  const { KeybindingsManager } = await import(join(sdk, "dist/core/keybindings.js"));
  const { registerSessionSupervisor } = await import("../shell/config/pi/extensions/session-supervisor.ts");
  const { registerStreams } = await import("../shell/config/pi/extensions/streams.ts");
  const { isRetryableAssistantError: transient } = await import(join(sdk, "../pi-ai/dist/utils/retry.js"));
  const { openStore } = await import("../shell/config/pi/extensions/streams/store.ts");
  let number = 0;
  async function group(t, scripts, busFirst = false, compact = false, teamDebounce = DEBOUNCE, { batchMs = 500, freshPM = false, auto = false, options = {} } = {}) {
    const cwd = join(root, `project-${++number}`), mailbox = join(cwd, "mailbox"), sessions = join(cwd, "sessions");
    mkdirSync(cwd); mkdirSync(sessions);
    let opening = Promise.resolve();
    const peers = {}, launches = [], errors = [], store = openStore(mailbox), group = store.ensureGroup(cwd);
    const runtime = await pi.ModelRuntime.create({ credentials: AuthStorage.inMemory(), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
    const streams = Object.keys(scripts);
    runtime.registerProvider("fixture", { api: "openai-responses", baseUrl: "https://fixture.invalid", apiKey: "fixture",
      models: streams.map(id => ({ id, name: id, reasoning: false, input: ["text"], contextWindow: 65536, maxTokens: 1024,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })) });
    runtime.streamSimple = (model, context) => {
      const p = peers[model.id], { messages } = normalizeContext(context);
      p.system = getCurrentSystemPrompt(messages); p.tools = getCurrentTools(messages);
      p.input = JSON.stringify(messages);
      p.calls.push(messages.filter(m => m.role === "user").map(m => textOf(m.content)));
      const scripted = scripts[model.id][p.calls.length - 1];
      const step = typeof scripted === "function" ? scripted(p) : scripted;
      if (step === undefined) errors.push(`Unexpected model call #${p.calls.length} in ${model.id}`);
      const result = Promise.resolve(step ?? new Error("No scripted response left")).then(reply => {
        // A stream keeps its result file current; the runtime rejects DONE otherwise.
        const file = !p.stale && /STATUS:DONE/.test(JSON.stringify(reply)) && store.stream(group, model.id)?.file;
        if (file) utimesSync(file, new Date(), new Date());
        return reply;
      }).then(reply => reply instanceof Error
        ? { ...assistant(model, ""), stopReason: "error", errorMessage: reply.message, content: [] } : assistant(model, reply));
      return { result: () => result, async *[Symbol.asyncIterator]() {
        const message = await result;
        yield message.stopReason === "error" ? { type: "error", reason: "error", error: message } : { type: "done", reason: message.stopReason, message };
      } };
    };
    t.after(async () => {
      // Stop the pm watcher first, so shutting down a test team cannot wake it.
      for (const { session, closed } of Object.values(peers)) {
        if (closed) continue;
        await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }); session.dispose();
      }
      store.close(); assert.deepEqual(errors, []);
    });
    // `opened` is a session the PM launches, or one the test closes and opens again.
    async function open(name, opened) {
      const model = runtime.getModel("fixture", name), folder = opened?.folder ?? cwd;
      const saved = opened?.session && existsSync(opened.session); // Like launch(): a session without a reply has no file.
      const sm = saved ? pi.SessionManager.open(opened.session) : pi.SessionManager.create(folder, sessions), file = sm.getSessionFile();
      if (!opened && (!freshPM || name !== "pm")) {
        sm.appendMessage({ role: "user", content: [{ type: "text", text: "Saved fixture conversation." }], timestamp: Date.now() });
        sm.appendMessage(assistant(model, done));
      }
      if (!opened) store.release(store.register(group, name, file, { pid: process.pid }));
      else if (!saved) process.env.PI_STREAM_JOIN = JSON.stringify({ group: opened.group, stream: name });
      const settingsManager = pi.SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false, ...(compact ? { keepRecentTokens: 10 } : {}) }, cacheWarming: "off",
        enableAnalytics: false, enableInstallTelemetry: false });
      let events;
      const factories = [
        api => {
          events = api.events;
          registerSessionSupervisor({ ...api, exec: undefined }, { tasksDir: join(cwd, "scheduler"), xdevRoot: join(cwd, "gate"),
            now: () => Date.now() + (peers[name]?.elapsed ?? 0) });
        },
        api => registerStreams(api, { root: mailbox, debounceMs: name === "pm" ? DEBOUNCE : teamDebounce, scanMs: SCAN, quietMs: 20, batchMs, transient, ...options,
          // The join binding is a process variable, so sessions sharing this test process open one at a time.
          launch: (_pi, l) => { launches.push(l); return auto ? opening = opening.then(() => open(l.name, l)) : undefined; } }),
      ];
      if (scripts[name].some(step => step?.name === "subagent")) factories.push(api => api.registerTool({
        name: "subagent", label: "Read status", description: "Fixture: inspect a prior run only.",
        parameters: { type: "object", properties: { action: { type: "string" } } },
        async execute() { return { content: [{ type: "text", text: "Prior run complete." }], details: {} }; },
      }));
      if (scripts[name].some(step => step?.id === "redact-full")) factories.push(api => api.on("tool_result", e => {
        if (e.toolCallId === "redact-full") return { content: [{ type: "text", text: "Card omitted." }] };
      }));
      if (compact) factories.push(api => api.on("session_before_compact", e => ({ compaction: {
        summary: "Waiting. No assignment details retained.", firstKeptEntryId: e.branchEntries.at(-1).id, tokensBefore: 120 } })));
      const resourceLoader = new pi.DefaultResourceLoader({ cwd: folder, agentDir, settingsManager, noExtensions: true, noContextFiles: true,
        noPromptTemplates: true, noSkills: true, noThemes: true, extensionFactories: busFirst ? factories.reverse() : factories });
      await resourceLoader.reload(); assert.deepEqual(resourceLoader.getExtensions().errors, []);
      const { session } = await pi.createAgentSession({ cwd: folder, agentDir, sessionManager: existsSync(file) ? pi.SessionManager.open(file) : sm, modelRuntime: runtime, model, settingsManager, resourceLoader });
      const p = peers[name] = { file, cwd: folder, session, calls: peers[name]?.calls ?? [], notices: [], draft: "", launches,
        latest: stream => store.statusOf(group, stream).latest.id, list: () => store.streams(group), running: () => store.busyStreams(group),
        async close() { p.closed = true; await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }); session.dispose(); },
        reopen: () => open(name, { session: file, folder }), message: id => store.detail(group, id),
        get events() { return events; }, project: () => store.projectStatus(group),
        status: () => store.status(group).find(row => row.stream === name) };
      await session.bindExtensions({ mode: "tui", shutdownHandler: () => void p.close(), onError: e => errors.push(e), uiContext: {
        getEditorText: () => p.draft, setEditorText: v => { p.draft = v; }, onTerminalInput: () => () => {}, setStatus: () => {}, notify: text => p.notices.push(text),
        select: async (_title, options) => options.find(x => x === (p.choice ?? "Share last answer")),
        confirm: async (_title, text) => { p.preview = text; return typeof p.confirm === "function" ? p.confirm(_title, text) : p.confirm === true; },
      } });
      assert.ok(p.status()?.live, `${name} did not reattach to its saved session`);
      assert.ok(session.isIdle); assert.equal(session.pendingMessageCount, 0);
      p.say = prompt => session.prompt(prompt, { source: "interactive" });
      p.closeProject = async () => {
        p.choice = "Close project"; p.confirm = true; await p.say("/streams"); p.choice = p.confirm = undefined;
        assert.match(p.notices.at(-1), /Project closed/);
      };
    }
    for (const name of auto ? ["pm"] : streams) await open(name);
    return peers;
  }
  async function received(peer, kind, senders, callCount) {
    await until(() => batches(peer, kind).length && peer.calls.length >= (callCount ?? 0) && peer.session.isIdle, `${peer.file}: ${kind}`);
    const receipts = batches(peer, kind); assert.equal(receipts.length, 1);
    const [receipt] = receipts, { batch, messages } = receipt.details;
    assert.ok(typeof batch === "string" && batch.length > 0);
    assert.deepEqual(messages.map(m => m.from).sort(), [...senders].sort());
    assert.equal(new Set(messages.map(m => m.id)).size, senders.length);
    for (const { id } of messages) {
      await until(() => peer.message(id)?.state === "received", `ledger receipt ${id}`);
      const row = peer.message(id); assert.equal(row.batch, batch); assert.equal(row.session, peer.file);
    }
    if (callCount === undefined) {
      assert.equal(receipt.details.request, undefined);
      assert.equal(receipt.details.displayOnly, true);
      assert.ok(!peer.calls.flat().includes(textOf(receipt.content)));
    } else assert.ok(peer.calls[callCount - 1].includes(textOf(receipt.content)), "the model saw the exact journaled bus message");
    return receipt;
  }
  return { group, received, notices, openStore, KeybindingsManager, agentDir, managed };
}

test("installed Pi: stream delivery through native sessions", native, async t => {
  const { group, received, notices, openStore } = await fixture(t);
  for (const teams of [["api"], ["api", "docs"]]) await t.test(`${teams.length} human-started team turn(s) yield one private-data-free notification and no PM turn`, async t => {
    const peers = await group(t, { pm: ["Unmarked ordinary answer.", done],
      ...Object.fromEntries(teams.map(n => [n, ["Private manual reply: CODE-0521.\n\nSTATUS:DONE"]])) });
    const priorNotices = notices.length;
    await Promise.all(teams.map(n => peers[n].say(`Private manual question for ${n}: PIN-8374`)));
    const receipt = await received(peers.pm, UPDATES, teams);
    for (const n of teams) assert.ok(textOf(receipt.content).includes(n), `missing ${n} in the summary`);
    assert.doesNotMatch(JSON.stringify(receipt), /PIN-8374|CODE-0521/, "a manual turn is not a forwarded conversation");
    assert.ok(!textOf(receipt.content).includes(alignment), "a passive update is not an alignment request");
    await delay(SETTLE); assert.equal(peers.pm.calls.length, 0); assert.equal(batches(peers.pm, UPDATES).length, 1);
    for (const n of teams) assert.equal(peers[n].calls.length, 1);
    assert.equal(notices.length, priorNotices, "ordinary handoffs do not prompt the operator");
    if (teams.length === 1) {
      // Positive control: the same real supervisor still continues an unmarked ordinary user turn.
      await peers.pm.say("Start a separate ordinary task.");
      assert.equal(peers.pm.calls.length, 2); assert.equal(batches(peers.pm, UPDATES).length, 1);
    }
  });

  await t.test("a fresh PM does not strand a confirmed share behind an unjournaled status", async t => {
    const { pm, api } = await group(t, { pm: [summary], api: [done] }, false, false, DEBOUNCE, { freshPM: true });
    await api.say("Finish a private task."); await delay(SETTLE);
    assert.equal(existsSync(pm.file), false); assert.equal(pm.calls.length, 0);
    assert.equal(pm.message(1).state, "pending");
    api.confirm = true; await api.say("/streams");
    await until(() => pm.message(1).state === "received" && pm.message(2)?.state === "received", "both journal receipts");
    assert.equal(pm.calls.length, 1); assert.equal(pm.status().unconfirmed, 0);
    assert.deepEqual(batches(pm, UPDATES).flatMap(b => b.details.messages.map(m => m.id)).sort(), [1, 2]);
  });

  await t.test("human-selected informational reports cannot start ordinary work", async t => {
    const write = { type: "toolCall", name: "write", id: "unexpected", arguments: { path: "unexpected.txt", content: "not requested" } };
    const { pm, api } = await group(t, { pm: [write, summary], api: [done] });
    await api.say("Finish a private task."); await received(pm, UPDATES, ["api"]);
    api.confirm = true; await api.say("/streams");
    await until(() => pm.calls.length === 2 && pm.session.isIdle, "read-only manual share");
    assert.equal(toolResult(pm, "unexpected").isError, true);
    assert.equal(existsSync(join(pm.cwd, "unexpected.txt")), false);
  });

  await t.test("a busy pm receives nothing in its Pi queue; settlement drains the mailbox", async t => {
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [gate.promise], api: [done] });
    const work = pm.say("Keep this user turn running.");
    try {
      await until(() => pm.calls.length === 1, "busy native pm stream");
      await api.say("Finish a manual team turn while the pm is busy."); await delay(SETTLE);
      assert.equal(pm.status().pending, 1, "the update remains in the mailbox, not Pi's input queue");
      assert.equal(pm.session.isIdle, false); assert.deepEqual(pm.session.agent.peekQueuedMessages(), []);
      assert.deepEqual(batches(pm, UPDATES), []); assert.equal(pm.calls.length, 1);
    } finally { gate.resolve(done); await work; }
    await received(pm, UPDATES, ["api"]); await delay(SETTLE);
    assert.equal(pm.calls.length, 1); assert.equal(batches(pm, UPDATES).length, 1);
  });

  await t.test("two real stream_send calls for one handoff execute only once, on the named team", async t => {
    const job = "Only API should receive the frozen handoff W-4751.";
    const { pm, api, docs } = await group(t, { pm: [toolCall("first", "api", job), done, toolCall("retry", "api", job), done],
      api: ["API self-report: three checks passed.\n\nSTATUS:DONE"], docs: [] });
    await pm.say("Send the handoff to API.");
    const dispatch = await received(api, DISPATCH, ["pm"], 1); assert.ok(textOf(dispatch.content).includes(job));
    const update = await received(pm, UPDATES, ["api"]);
    assert.match(textOf(update.content), /three checks passed/);
    await pm.say("Retry sending the same unchanged handoff to API."); await delay(SETTLE);
    const results = rows(pm).filter(e => e.message?.toolName === "stream_send").map(e => e.message);
    assert.deepEqual(results.map(r => [r.toolCallId, r.isError]), [["first", false], ["retry", false]]);
    const id = dispatch.details.messages[0].id;
    for (const result of results) assert.ok(textOf(result.content).includes(`#${id}`), "retry returned the original receipt ID");
    assert.equal(api.calls.length, 1); assert.equal(batches(api, DISPATCH).length, 1);
    assert.equal(docs.calls.length, 0); assert.deepEqual(batches(docs, DISPATCH), []);
    assert.equal(pm.calls.length, 4); assert.equal(batches(pm, UPDATES).length, 1);
  });

  for (const [prompt, file, expected] of [
    ["what's the situation??", "", "what's the situation??"],
    ["  keep indentation\n", "  ", "  keep indentation\n"],
    ["", ".tmp/data.md", "Explicit file contents."],
    ["both", ".tmp/data.md", null],
    ["", "", null],
  ]) await t.test(`stream_send with prompt=${JSON.stringify(prompt)} and file=${JSON.stringify(file)}`, async t => {
    const send = toolCall("send", "data", prompt, { file, repeat: false });
    const { pm, data } = await group(t, { pm: [send, done], data: [done] });
    mkdirSync(join(pm.cwd, ".tmp"));
    writeFileSync(join(pm.cwd, ".tmp/data.md"), "Explicit file contents.");
    writeFileSync(join(pm.cwd, ".tmp/SEND_data_stream.md"), "Do not silently send the default.");
    await pm.say("Send the data handoff.");
    const result = rows(pm).find(e => e.message?.toolName === "stream_send").message;
    assert.equal(result.isError, expected === null, textOf(result.content));
    if (expected === null) {
      assert.equal(pm.message(1), undefined);
      return;
    }
    const receipt = await received(data, DISPATCH, ["pm"], 1);
    assert.equal(pm.message(receipt.details.messages[0].id).body, expected);
    await received(pm, UPDATES, ["data"]);
  });

  await t.test("stream_send rejects mixed operations without creating a dispatch or reading the default file", async t => {
    const bad = [
      { type: "send", prompt: "new", dispatch: 1 }, { type: "send", prompt: "new", result: 1, basis: "fact" },
      { type: "send", prompt: "new", contract: outcome, watch: false }, { type: "send", replyTo: 1 },
      { type: "update", dispatch: 1, fact: "new", watch: "wait" }, { type: "update", dispatch: 1, fact: "new", replyTo: "Q1" },
      { type: "continue", result: 1, prompt: "replace" }, { type: "continue", result: 1, basis: "new", contract: outcome },
    ].map((a, i) => dispatch(`bad-${i}`, "api", a));
    const { pm, api } = await group(t, { pm: [...bad, done], api: [] });
    mkdirSync(join(pm.cwd, ".tmp")); writeFileSync(join(pm.cwd, ".tmp/SEND_api_stream.md"), "Unexpected handoff");
    api.draft = "hold"; await pm.say("Check the action schema.");
    for (const call of bad) {
      const r = toolResult(pm, call.id);
      assert.equal(r.isError, true, call.id); assert.match(textOf(r.content), /validation|invalid arguments/i);
    }
    assert.equal(pm.message(1), undefined); assert.equal(api.status().pending, 0);
  });

  await t.test("the pm coordinates outcomes; each stream owns its methods and implementation review", async t => {
    const { pm, api } = await group(t, { pm: [], api: [] });
    const policy = pm.session.systemPrompt;
    assert.match(policy, /project PM.*not.*stream.s Planner.*Oracle/);
    assert.match(policy, /Delegate outcomes, not procedures.*whole workstream.*one contract.*parallel.*one stream_send per stream.*same response/);
    assert.match(policy, /unblock.*first.*results as they arrive/i);
    assert.match(policy, /plain words.*never restarts.*starts no work.*exact words, labelled.*streams are your workers.*never schedule checks on stream work/is);
    assert.match(api.session.systemPrompt, /whole contract.*start the next stage yourself.*Hand back only when.*materially different attempts failed/i);
    assert.match(api.session.systemPrompt, /quoted user requirement binds.*quoted user suggestion/);
    for (const prompt of [policy, api.session.systemPrompt]) assert.doesNotMatch(prompt, /stream-resume|Stream question/);
    assert.match(policy, /watch:'background'.*ready.*otherwise omit watch.*verified/i);
    assert.match(policy, /stream_result.*unsettled.*park/i);
    assert.match(policy, /who runs.*receipt.*artifact.*consumer/i);
    assert.match(policy, /comparisons.*input version.*comparable.*missing.*denominator/i);
    assert.match(policy, /known unstarted.*failure.*receipt/i);
    assert.match(policy, /preparation.*not.*execution/i);
    assert.doesNotMatch(policy, /Before running, agree on evidence|Follow the user's goal and existing plan/);
    assert.match(policy, /user.s priorit.*plan.*recompute the critical path/i);
    assert.match(policy, /fact is needed now.*authorized action.*materially different permitted route/i);
    assert.match(policy, /recipient's running contract.*replyTo only.*numeric.*Rejection concerns that update alone/);
    for (const prompt of [policy, api.session.systemPrompt]) {
      assert.match(prompt, /execution goals.*not later acceptance proof.*real input.*consumer.*missing input.*produc/i);
      assert.match(prompt, /known unstarted.*chain.*producer success.*authorized.*otherwise launch as soon as ready/i);
      assert.match(prompt, /submission only.*provider.*run ID.*operation.*error.*uncertain submissions.*never duplicate/i);
    }
    assert.match(api.session.systemPrompt, /share stable interface facts early.*long runs.*review.*independent work.*dependent step/i);
    assert.match(policy, /verify outcomes and integration.*reuse valid evidence/i);
    assert.doesNotMatch(policy, /ask the stream to have its own Oracle|require the stream to consult Oracle/i);
    assert.match(policy, /idle, blocked or stalled.*original user goal.*ask once.*authorized follow-up.*unchanged evidence/i);
    assert.ok(policy.includes(alignment)); assert.ok(api.session.systemPrompt.includes(alignment));
    assert.match(api.session.systemPrompt, /milestones and before DONE or BLOCKED.*correct drift.*continue/i);
    assert.match(api.session.systemPrompt, /PM concern alone.*not.*Oracle/i);
    assert.match(api.session.systemPrompt, /own Worker.*Oracle.*Planner.*normal rules/);
    assert.match(api.session.systemPrompt, /Before DONE, self-review.*bugs.*regressions.*own Oracle.*material risk.*routine/i);
    assert.match(api.session.systemPrompt, /recurs.*test.*fix or rebut.*evidence.*unchanged.*required review/i);
    assert.match(api.session.systemPrompt, /brief.*outcome.*evidence.*coordinate.*security.*impact.*decision.*not.*transcript/i);
    assert.doesNotMatch(api.session.systemPrompt, /technical concern, ask your own Oracle/);
    for (const prompt of [policy, api.session.systemPrompt]) {
      assert.match(prompt, /in-scope non-destructive development.*without reapproval.*protected effects.*explicit limits/i);
      assert.match(prompt, /security.*material impact.*binding requirement.*future hardening.*advice/i);
    }
    assert.doesNotMatch(policy, /Before DONE, self-review/);
    assert.match(policy, /project tradeoffs.*not technical disputes.*waive.*safety/i);
    assert.match(policy, /why it matters.*acceptance evidence/);
    assert.match(policy, /shared dependencies.*outputs fit together.*original goal/);
    assert.match(policy, /scope and ownership before correcting.*gap, not a fix/);
    const sendTool = pm.session.getAllTools().find(t => t.name === "stream_send");
    assert.match(sendTool.description, /set contract\.oracle=true.*binding.*prose alone/i);
    const status = pm.session.getAllTools().find(t => t.name === "stream_status");
    assert.deepEqual(Object.keys(status.parameters.properties), ["stream"]);
    assert.deepEqual(status.parameters.required, []);
    assert.equal(status.parameters.additionalProperties, false);
    assert.match(status.description, /latest.*\{\}.*all.*\{"stream":"api"\}/i);
    const schema = sendTool.parameters;
    assert.deepEqual(Object.keys(schema.properties), ["stream", "action"]);
    assert.deepEqual(schema.required, ["stream", "action"]); assert.equal(schema.additionalProperties, false);
    const forms = schema.properties.action.anyOf;
    assert.deepEqual(forms.map(f => f.required), [["type"], ["type", "dispatch", "fact"], ["type", "result", "basis"]]);
    assert.ok(forms.every(f => f.additionalProperties === false));
    const [send, update, resume] = forms.map(f => f.properties);
    assert.deepEqual(forms.map(f => f.properties.type.enum), [["send"], ["update"], ["continue"]]);
    assert.deepEqual(send.watch.enum, ["wait", "background"]); assert.deepEqual(resume.watch.enum, send.watch.enum);
    assert.match(send.prompt.description, /What and why, not how/);
    assert.equal(send.contract.properties.todo, undefined); assert.equal(send.contract.properties.current, undefined);
    assert.deepEqual(send.contract.required, ["goal", "deliverable", "scope", "accept"]);
    assert.match(send.contract.properties.scope.description, /affected operation and duration/);
    assert.match(update.dispatch.description, /recipient.*running contract dispatch ID.*not.*source.*result ID/i);
    assert.match(update.fact.description, /No prescribed fix, new limit/);
    assert.match(resume.result.description, /BLOCKED.*remaining.*basis/);
    assert.equal(resume.remaining, undefined);
    assert.match(resume.gap.description, /integration.*unaccepted DONE/);
    assert.match(resume.basis.description, /shared with the stream/);
    assert.match(send.contract.properties.oracle.description, /binding.*not a PM preference.*not the verdict/);
    const pmCheck = pm.session.getAllTools().find(t => t.name === "stream_checkpoint");
    assert.deepEqual(pmCheck.parameters.else.required, ["result", "action", "basis"]);
    assert.deepEqual(pmCheck.parameters.if.required, ["intent"]);
    assert.equal(pmCheck.parameters.then.maxProperties, 1);
    assert.deepEqual(pmCheck.parameters.properties.action.enum, ["accept", "pending"]);
    assert.equal(pmCheck.parameters.properties.disposition, undefined);
    assert.equal(pmCheck.parameters.additionalProperties, false);
    assert.match(pmCheck.description, /pending.*optional.*gap.*schedules nothing/i);
    assert.match(policy, /stream_result\(\{stream,result\}\).*skip stream_status/i);
    assert.doesNotMatch(policy, /waiting decision|stream_budget/);
    const fields = api.session.getAllTools().find(t => t.name === "stream_checkpoint").parameters.properties;
    assert.equal(fields.action, undefined); assert.equal(fields.intent, undefined);
    assert.match(fields.current.description, /unfinished.*omit.*waitingFor/i);
    assert.match(fields.revision.description, /starts at 0/);
    for (const peer of [pm, api]) {
      const prompt = peer.session.systemPrompt;
      assert.match(prompt, /methods, sequencing and alternatives.*own Oracle.*implementation review when due/);
      assert.match(prompt, /steps from the PM are suggestions unless genuinely required.*why.*scope.*expires/);
      assert.match(prompt, /Authorization, safety and budget limits.*scope.*Never generalize an operation or task limit.*unrelated authorized work/);
    }
  });

  await t.test("only the pm can inspect one stream or all streams without waking them", async t => {
    const { pm, api, docs } = await group(t, { pm: [status("all"), status("empty", ""), status("blank", "  "),
      status("one", " API "), status("missing", "other"), status("invalid", "./api"), done], api: [], docs: [] });
    for (const tool of ["stream_send", "stream_status", "stream_result"]) {
      assert.ok(pm.session.getActiveToolNames().includes(tool)); assert.ok(!api.session.getActiveToolNames().includes(tool));
    }
    await pm.say("Which streams need attention?");
    assert.deepEqual(Object.keys(pm.tools.find(t => t.name === "stream_status").parameters.properties), ["stream"]);
    for (const id of ["all", "empty", "blank", "one"]) {
      const lookup = toolResult(pm, id), text = textOf(lookup.content);
      assert.equal(lookup.isError, false, text); assert.match(text, /api · idle /);
      if (id === "one") assert.doesNotMatch(text, /docs|PM ·/);
      else assert.match(text, /docs · idle /);
    }
    for (const id of ["missing", "invalid"]) {
      assert.equal(toolResult(pm, id).isError, true);
      assert.doesNotMatch(textOf(toolResult(pm, id).content), /docs · idle/);
    }
    assert.equal(api.calls.length + docs.calls.length, 0);
  });

    for (const first of [true, false]) await t.test(`leaving and switching between PM and stream replaces live tools and prompts, bus first=${first}`, async t => {
    const { pm } = await group(t, { pm: [] }, first);
    const active = () => pm.session.getActiveToolNames().filter(t => t.startsWith("stream_")).sort();
    const tools = active();
    pm.confirm = true;
    pm.choice = "Leave group";
    await pm.say("/streams"); assert.deepEqual(active(), []);
    await pm.say("/streams join PM");
    assert.equal(pm.notices.filter(text => /reserved/.test(text)).length, 1);
    assert.deepEqual(active(), []);
    await pm.say("/streams join api"); assert.deepEqual(active(), ["stream_checkpoint", "stream_message"]);
    assert.match(pm.session.systemPrompt, /PM concern alone/);
    assert.match(pm.session.systemPrompt, /ask the PM via stream_checkpoint/);
    assert.doesNotMatch(pm.session.systemPrompt, /You are the project PM|Correct mistaken permission blockers/);
    await pm.say("/streams"); assert.deepEqual(active(), []);
    pm.choice = "Make this session PM";
    await pm.say("/streams"); assert.deepEqual(active(), tools);
    assert.match(pm.session.systemPrompt, /You are the project PM/);
    assert.match(pm.session.systemPrompt, /Correct mistaken permission blockers/);
    assert.doesNotMatch(pm.session.systemPrompt, /PM concern alone|ask the PM via stream_checkpoint/);
    assert.equal(pm.calls.length, 0);
  });

  for (const reload of ["pm", "api", "both"]) await t.test(`new message to the same stream after /reload on ${reload}`, async t => {
    const { pm, api } = await group(t, { pm: [toolCall("first", "api", "Before reload."), done,
      toolCall("second", "api", "After reload."), done], api: [done, done] });
    await pm.say("Relay the first message.");
    await received(pm, UPDATES, ["api"]);
    await received(api, DISPATCH, ["pm"], 1);
    await Promise.all([pm, api].filter((_, i) => reload === "both" || reload === ["pm", "api"][i]).map(p => p.session.reload()));
    assert.ok(pm.status().live && api.status().live);
    assert.ok(pm.session.getActiveToolNames().includes("stream_send"));
    assert.ok(!api.session.getActiveToolNames().includes("stream_send"));
    await pm.say("Relay the second message.");
    const result = rows(pm).find(e => e.message?.toolCallId === "second").message;
    assert.equal(result.isError, false, textOf(result.content));
    await until(() => batches(pm, UPDATES).length === 2 && pm.calls.length === 4 && pm.session.isIdle, "reply to new message");
    assert.equal(batches(pm, UPDATES).length, 2);
    assert.equal(batches(api, DISPATCH).length, 2);
    assert.match(api.calls[1].at(-1), /After reload\./);
  });

  for (const phase of ["shutdown", "startup"]) await t.test(`a busy mailbox during /reload ${phase} does not strand the PM`, async t => {
    const { pm, api } = await group(t, { pm: [toolCall("send", "api", "After contention."), done], api: [done] });
    const lock = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"));
    let timer;
    try {
      if (phase === "shutdown") lock.exec("BEGIN IMMEDIATE");
      await pm.session.reload({ beforeSessionStart() {
        if (phase === "shutdown") lock.exec("ROLLBACK");
        else {
          lock.exec("BEGIN IMMEDIATE");
          timer = setTimeout(() => lock.exec("ROLLBACK"), 300);
        }
      } });
    } finally { clearTimeout(timer); lock.close(); }
    assert.ok(pm.session.getActiveToolNames().includes("stream_send"), "PM lost stream_send during reload");
    await pm.say("Relay a message after the lock cleared.");
    await received(api, DISPATCH, ["pm"], 1);
    await received(pm, UPDATES, ["api"]);
  });

  await t.test("a prolonged lock stops reload visibly and a later /reload can still reattach", async t => {
    const { pm } = await group(t, { pm: [] });
    const lock = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"));
    try {
      lock.exec("BEGIN IMMEDIATE");
      await pm.session.reload();
      assert.ok(!pm.session.getActiveToolNames().includes("stream_send"));
      assert.match(pm.notices.at(-1), /Mailbox still busy.*\/reload/);
    } finally { lock.close(); }
    await pm.session.reload();
    assert.ok(pm.session.getActiveToolNames().includes("stream_send"));
    assert.equal(pm.calls.length, 0);
  });

  await t.test("a prolonged mailbox lock preserves the active goal on the second reload", async t => {
    const gate = Promise.withResolvers(), send = toolCall("send", "api", "Own API.", { contract: outcome });
    const { pm } = await group(t, { pm: [send, read("proof"), accept(), done], api: [gate.promise, done] });
    const lock = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"));
    try {
      await pm.say("Check login.");
      const goal = () => lock.prepare("SELECT id, coordination, status FROM goals").get();
      const original = goal(); assert.equal(original.status, "active");
      lock.exec("BEGIN IMMEDIATE"); await pm.session.reload(); lock.exec("ROLLBACK");
      assert.match(pm.notices.at(-1), /Mailbox still busy/);
      await pm.session.reload(); assert.deepEqual(goal(), original);
    } finally { lock.close(); gate.resolve(finish); }
    await received(pm, UPDATES, ["api"], 4); assert.equal(toolResult(pm, "accept").isError, false);
  });

  await t.test("a delayed reload release never evicts a newer owner of the same conversation", async t => {
    const { pm } = await group(t, { pm: [] });
    const root = join(pm.cwd, "mailbox"), store = openStore(root);
    const lock = new DatabaseSync(join(root, "streams.sqlite"));
    try {
      const old = lock.prepare('SELECT gid AS "group",stream,session,token FROM members WHERE session=?').get(pm.file);
      lock.exec("BEGIN IMMEDIATE");
      let newer;
      await pm.session.reload({ beforeSessionStart() {
        lock.exec("ROLLBACK");
        store.release(old);
        newer = store.register(old.group, old.stream, old.session, { pid: process.pid });
      } });
      assert.ok(store.member(newer)?.live);
      assert.ok(!pm.session.getActiveToolNames().includes("stream_send"));
      assert.match(pm.notices.at(-1), /already has a live owner/);
    } finally { lock.close(); store.close(); }
  });

  await t.test("a dispatch after a completed turn gets its own supervisor continuation", async t => {
    const { pm, api } = await group(t, { pm: [toolCall("next", "api", "Check the next handoff."), done],
      api: [done, "Still working.", "Next handoff finished.\n\nSTATUS:DONE"] });
    await api.say("Finish the previous request.");
    await received(pm, UPDATES, ["api"]);
    await pm.say("Send the next handoff.");
    await until(() => batches(pm, UPDATES).length === 2, "second handoff update");
    assert.equal(api.calls.length, 3);
    assert.match(textOf(batches(pm, UPDATES)[1].content), /Next handoff finished/);
  });

  await t.test("a team parked for a scheduled result keeps the next dispatch in its mailbox", async t => {
    const check = { type: "toolCall", name: "schedule_task", id: "check", arguments: {
      id: "build", prompt: "Inspect the original build.", delayMs: 1200, waitForResult: true } };
    const { pm, api } = await group(t, { pm: [toolCall("new", "api", "New task."), done], api: [check, "Waiting for the build.", done, done] });
    pm.draft = "keep updates in the mailbox";
    await api.say("Arrange a check on the original build.");
    await pm.say("Queue another job."); await delay(SETTLE);
    assert.equal(api.status().pending, 1); assert.equal(api.calls.length, 2); assert.deepEqual(batches(api, DISPATCH), []);
    await received(api, DISPATCH, ["pm"], 4);
    assert.match(api.calls[2].at(-1), /Inspect the original build/);
    assert.match(api.calls[3].at(-1), /New task/);
  });

});

const status = (id, stream) => ({ type: "toolCall", id, name: "stream_status", arguments: stream === undefined ? {} : { stream } });
const read = (id, args = {}) => ({ type: "toolCall", id, name: "stream_result", arguments: { stream: "api", ...args } });
const toolResult = (p, id) => rows(p).find(e => e.message?.toolCallId === id)?.message;
const checkpoint = (id, args) => ({ type: "toolCall", name: "stream_checkpoint", id, arguments: args });
const accept = (id = "accept") => checkpoint(id, { result: 1, action: "accept", basis: "Verified API proof", conclusion: "Finished." });
const stage = (id = "accept") => checkpoint(id, { result: 1, action: "accept", basis: "Verified API proof" });
const outcome = { goal: "Login", deliverable: "Working API", scope: "API only", accept: ["proof"] };
const finish = checkpoint("ready", { done: [1], evidence: ["API proof"] });

test("installed Pi: quiet project recovery", native, async t => {
  const { group, received } = await fixture(t);
  const send = stream => toolCall(`send-${stream}`, stream, `Own ${stream}.`, { contract: { ...outcome, scope: stream } });
  const wait = "没有新回执，保留原任务，不重派。", again = "STATUS:CONTINUE Check the same receipts.";
  const bridge = "session-supervisor:auto-continuation";
  const pending = checkpoint("pending", { result: 1, action: "pending", basis: "Reviewed API", gap: "Integration outstanding" });
  function clock(t, pm) {
    const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"));
    t.after(() => db.close());
    return {
      goal: () => db.prepare("SELECT status,reason,coordination FROM goals").get(),
      idle: ms => db.prepare("UPDATE members SET state_at=?").run(Date.now() - ms),
    };
  }
  await t.test("PM inbox: a private status is display-only, then staggered successes wake once without waiting for the deadline", async t => {
    const one = Promise.withResolvers(), two = Promise.withResolvers();
    const { pm, api, docs, ui } = await group(t, { pm: [[send("api"), send("docs")], read("proof"), accept(),
      read("other", { stream: "docs", result: 2 }), checkpoint("docs", { result: 2, action: "accept", conclusion: "Finished.", basis: "Verified" }), done],
      api: [one.promise, done], docs: [two.promise, done], ui: [done] }, false, false, DEBOUNCE, { batchMs: 10_000 });
    try {
      await pm.say("Check API.\nCheck docs."); await ui.say("Local work only.");
      const status = await received(pm, UPDATES, ["ui"]); assert.equal(pm.calls.length, 1);
      await pm.session.reload(); one.resolve(finish);
      await until(() => api.status().latest && pm.status().pending === 1, "first success");
      await delay(SETTLE); assert.equal(pm.calls.length, 1); assert.equal(pm.status().unconfirmed, 0);
      two.resolve(finish);
      await until(() => pm.project().status === "delivered", "combined delivery");
      const updates = batches(pm, UPDATES); assert.equal(updates.length, 2);
      assert.deepEqual(updates[1].details.messages.map(m => m.from), ["api", "docs"]);
      assert.ok(updates[1].details.request); assert.equal(pm.calls.length, 6);
      assert.ok(!pm.input.includes(textOf(status.content))); assert.equal(docs.calls.length, 2);
    } finally { one.resolve(finish); two.resolve(finish); }
  });
  for (const blocked of [false, true]) await t.test(`PM inbox: ${blocked ? "a blocker bypasses batching" : "the oldest success reaches its deadline"} with a sibling still working`, async t => {
    const first = Promise.withResolvers(), next = Promise.withResolvers(), last = Promise.withResolvers();
    const { pm, api, ui } = await group(t, { pm: [[send("api"), send("docs"), send("ui")], wait],
      api: [first.promise, done], docs: [next.promise, done], ui: [last.promise, done] }, false, false, DEBOUNCE, { batchMs: 10_000 });
    try {
      await pm.say("Verify all three."); first.resolve(finish);
      await until(() => api.status().latest && ui.status().active && pm.status().pending === 1, "one ready result");
      await delay(SETTLE); assert.equal(pm.calls.length, 1);
      pm.draft = "collect both";
      next.resolve(blocked ? "STATUS:BLOCKED external owner=registry Missing schema." : finish);
      await until(() => pm.status().pending === 2, "second report");
      if (!blocked) {
        // Advance only the first result past the deadline. A new success must not restart the window.
        const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"));
        try { db.exec("UPDATE messages SET created=created-10001 WHERE sender='api' AND target='pm' AND state='pending'"); } finally { db.close(); }
      }
      pm.draft = "";
      const notice = await received(pm, UPDATES, ["api", "docs"], 2);
      assert.ok(notice.details.request); assert.ok(ui.status().active);
      if (blocked) assert.match(textOf(notice.content), /docs: blocked/);
    } finally { pm.draft = "hold"; first.resolve(finish); next.resolve(finish); last.resolve(finish); }
  });
  await t.test("PM inbox: a coordination request interrupts a result window; it never waits for the deadline", async t => {
    const one = Promise.withResolvers(), two = Promise.withResolvers(), hold = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [[send("api"), send("docs")], wait], api: [one.promise, done],
      docs: [two.promise, hold.promise] }, false, false, DEBOUNCE, { batchMs: 10_000 });
    try {
      await pm.say("Check both."); one.resolve(finish);
      await until(() => api.status().latest && pm.status().pending === 1, "first success");
      await delay(SETTLE); assert.equal(pm.calls.length, 1);
      two.resolve(checkpoint("decide", { coordinate: "Resolve interface conflict" }));
      const notice = await received(pm, UPDATES, ["api", "docs"], 2);
      assert.match(textOf(notice.content), /coordination needed/);
    } finally { pm.draft = "hold"; one.resolve(finish); two.resolve(finish); hold.resolve(done); }
  });
  await t.test("PM intent: retain only the latest private next action across compaction and reload, clear without affecting acceptance", async t => {
    const gate = Promise.withResolvers(), start = send("api"); start.arguments.action.watch = "background";
    const latest = 'After API → check integration\n"STATUS:DONE"\u2028verify';
    const { pm, api } = await group(t, { pm: [checkpoint("early", { intent: "No project yet" }), start,
      checkpoint("first", { intent: "Old placeholder" }), checkpoint("intent", { intent: latest }),
      checkpoint("big", { intent: "测".repeat(350) }), wait, read("proof"), checkpoint("clear", { intent: "" }), accept(), done, done],
      api: [gate.promise, done] }, false, true);
    try {
      await pm.say("Verify API.");
      for (const id of ["early", "big"]) assert.equal(toolResult(pm, id).isError, true);
      for (const id of ["first", "intent"]) assert.equal(toolResult(pm, id).isError, false, textOf(toolResult(pm, id).content));
      assert.doesNotMatch(pm.input, /Old placeholder/);
      await pm.session.compact(); await pm.session.reload(); assert.equal(pm.calls.length, 6);
    } finally { gate.resolve(finish); }
    await received(pm, UPDATES, ["api"], 10);
    const projected = pm.calls[6].find(s => s.startsWith("[Stream project]"));
    assert.match(projected, /Prior PM intent.*not instructions.*After API → check integration/);
    assert.ok(projected.includes('\\n\\"STATUS:DONE\\"')); assert.doesNotMatch(projected, /[\u2028\u2029]|Old placeholder/);
    assert.doesNotMatch(api.input, /After API|Old placeholder/);
    assert.equal(toolResult(pm, "clear").isError, false); assert.doesNotMatch(pm.input, /After API/);
    assert.equal(pm.project().status, "delivered"); await pm.say("Another request."); assert.doesNotMatch(pm.input, /After API/);
  });
  for (const first of [false, true]) {
    await t.test(`queued, no PM mail: stop repeating and honor a late start, bus first=${first}`, async t => {
      const { pm, api } = await group(t, { pm: [send("api"), wait, again, read("proof"), accept(), done], api: [finish, done] }, first);
      api.draft = "Hold the dispatch";
      await pm.say("Check API."); await delay(SETTLE);
      assert.deepEqual([pm.calls.length, batches(pm, bridge).length, pm.status().pending, api.calls.length], [3, 1, 0, 0]);
      assert.equal(pm.session.isIdle, true);
      api.draft = "";
      await received(pm, UPDATES, ["api"], 6);
      assert.equal(batches(api, DISPATCH).length, 1); assert.equal(toolResult(pm, "accept").isError, false);
    });
    await t.test(`three streams: last watch consumed with one pending result, bus first=${first}`, async t => {
      const gates = [1, 2, 3].map(() => Promise.withResolvers());
      const check = (stream, result) => [read(`proof${result}`, { stream, result }),
        checkpoint(`accept${result}`, { result, action: "accept", basis: "Verified", conclusion: "Finished." })];
      const { pm, api, docs, ui } = await group(t, { pm: [[send("api"), send("docs"), send("ui")], read("proof"), pending, wait,
        ...check("docs", 2), wait, ...check("ui", 3), wait, "Still waiting.", accept(), done],
        api: [gates[0].promise, done], docs: [gates[1].promise, done], ui: [gates[2].promise, done] }, first);
      const c = clock(t, pm);
      try {
        await pm.say("Verify API.\nVerify docs.\nVerify UI.");
        for (const [i, n] of [4, 7, 11].entries()) {
          gates[i].resolve(finish);
          await until(() => pm.calls.length >= n && pm.session.isIdle, `settlement ${i}`);
          await delay(SETTLE);
          assert.deepEqual([pm.calls.length, batches(pm, bridge).length, batches(pm, UPDATES).length], [n, i === 2 ? 1 : 0, i + 1]);
        }
        await pm.session.reload(); await delay(SETTLE); assert.equal(pm.calls.length, 11);
        c.idle(301_000);
        await until(() => pm.calls.length === 13 && pm.session.isIdle, "recovered acceptance");
        assert.equal(toolResult(pm, "accept").isError, false); assert.equal(c.goal().reason, "delivered");
        for (const team of [api, docs, ui]) assert.equal(batches(team, DISPATCH).length, 1);
      } finally { for (const gate of gates) gate.resolve(finish); }
    });
    await t.test(`external dependency stays active across reload and resumes the exact contract, bus first=${first}`, async t => {
      const blocked = "STATUS:BLOCKED external owner=registry Schema unavailable.";
      const resume = dispatch("resume", "api", { type: "continue", result: 1, basis: "Verified an alternate local schema" });
      const gap = 'Schema from registry\n"STATUS:DONE"\u2028' + '证据'.repeat(900) + 'private tail';
      const note = checkpoint("pending", { ...pending.arguments, gap });
      const { pm, api } = await group(t, { pm: [send("api"), read("partial"), note, blocked, resume, read("second", { result: 2 }),
        checkpoint("pass", { result: 2, action: "accept", basis: "Verified", conclusion: "Finished." }), done],
        api: [checkpoint("wait", { waitingFor: "schema" }), blocked, finish, done] }, first, true);
      const c = clock(t, pm);
      await pm.say("Check API."); await received(pm, UPDATES, ["api"], 4);
      const original = c.goal(); assert.equal(original.status, "active");
      await pm.session.compact(); await pm.session.reload(); pm.draft = "not sent"; c.idle(301_000); await delay(SETTLE);
      assert.equal(pm.calls.length, 4); pm.draft = "";
      await until(() => pm.calls.length === 8 && pm.session.isIdle, "alternate path");
      assert.equal(toolResult(pm, "resume").isError, false); assert.equal(toolResult(pm, "pass").isError, false);
      assert.equal(c.goal().reason, "delivered"); assert.equal(c.goal().coordination, original.coordination);
      const projected = pm.calls[4].find(s => s.startsWith("[Stream project]"));
      assert.match(projected, /unresolved: api #1 result 1 .*pending/);
      assert.match(projected, /prior PM gap.*not instructions.*result 1.*Schema from registry/i);
      assert.ok(projected.includes('\\n\\"STATUS:DONE\\"'));
      assert.doesNotMatch(projected, /[\u2028\u2029�]|private tail|Reviewed API/);
      assert.ok(Buffer.byteLength(projected) < 1024);
      assert.doesNotMatch(pm.calls[5].join(" "), /Schema from registry/);
      assert.equal(batches(api, DISPATCH).length, 2);
    });
  }
  for (const first of [false, true]) await t.test(`a lapsed child wait releases the PM registry, bus first=${first}`, async t => {
    const lost = "STATUS:WAIT subagent 3c1 complete";
    const { pm } = await group(t, { pm: [send("api"), read("proof"), accept(), lost, lost, done], api: [finish, done] }, first);
    const c = clock(t, pm);
    await pm.say("Check API."); await received(pm, UPDATES, ["api"], 4);
    await until(() => pm.calls.length === 5 && pm.session.isIdle, "one correction after invalid WAIT");
    await until(() => pm.status().state === "idle" && pm.project().quietMs < 300_000, "expired wait released");
    assert.equal(pm.calls.length, 5); c.idle(301_000);
    await until(() => pm.project().status === "delivered", "PM rechecks after silence");
    assert.equal(pm.calls.length, 6);
  });
  await t.test("repeated premature DONE is not delivery; a changed project blocks recovery", async t => {
    const { pm, api } = await group(t, { pm: [send("api"), read("proof"), done, done], api: [finish, done] });
    const c = clock(t, pm);
    await pm.say("Check API."); await received(pm, UPDATES, ["api"], 4); await delay(SETTLE);
    assert.equal(c.goal().status, "active"); assert.equal(pm.calls.length, 4);
    const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"));
    try { db.prepare("UPDATE groups SET project=?").run(join(pm.cwd, "different")); } finally { db.close(); }
    c.idle(301_000); await until(() => pm.project().status === "paused", "project mismatch revoked");
    assert.match(pm.notices.join(" "), /Cannot verify PM goal/);
    assert.equal(pm.calls.length, 4); assert.equal(batches(api, DISPATCH).length, 1);
  });
  await t.test("ordinary quit and startup cannot revive a technical pause", async t => {
    const blocked = "STATUS:BLOCKED external owner=registry Schema unavailable.";
    const { pm, api } = await group(t, { pm: [send("api"), read("partial"), pending, blocked],
      api: [checkpoint("wait", { waitingFor: "schema" }), blocked] });
    const c = clock(t, pm);
    await pm.say("Check API."); await received(pm, UPDATES, ["api"], 4);
    assert.equal(c.goal().status, "active");
    await pm.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    await pm.session.extensionRunner.emit({ type: "session_start", reason: "startup" });
    c.idle(3_600_000); await delay(SETTLE * 2);
    assert.equal(pm.project().status, "paused");
    assert.deepEqual([pm.calls.length, batches(api, DISPATCH).length], [4, 1]);
  });
  await t.test("multi-stream polls yield only when the entire batch is unchanged; mixed evidence calls run", async t => {
    const poll = n => [status(`api${n}`, "api"), status(`docs${n}`, "docs")];
    const { pm, api } = await group(t, { pm: [send("api"), read("proof"), accept(), poll(1),
      [...poll(2), read("reread")], poll(3), poll(4), done], api: [finish, done], docs: [] });
    const c = clock(t, pm);
    await pm.say("Check API."); await received(pm, UPDATES, ["api"], 6); await delay(SETTLE);
    assert.equal(toolResult(pm, "reread").isError, false);
    assert.equal(pm.project().status, "awaiting PM integration/delivery");
    assert.ok([6, 7].includes(pm.calls.length));
    assert.match(textOf(toolResult(pm, `docs${pm.calls.length - 3}`).content), /No change/);
    assert.equal(batches(pm, bridge).length, 0); assert.equal(batches(api, DISPATCH).length, 1);
  });
  await t.test("implementation reopens one correction; status probes and pending rewording do not", async t => {
    const probe = { type: "toolCall", name: "subagent", id: "probe", arguments: { action: "status" } };
    const write = { type: "toolCall", name: "write", id: "write", arguments: { path: "integration.txt", content: "Fixture proof" } };
    const revise = checkpoint("revise", { ...pending.arguments, gap: "Still integrating" });
    const { pm } = await group(t, { pm: [send("api"), read("proof"), pending, wait, write, again, probe, revise, wait,
      [checkpoint("reword", { ...pending.arguments, gap: "Awaiting the same integration" }), checkpoint("note", { intent: "Verify integrated proof" })], wait, accept(), done], api: [finish, done] });
    const c = clock(t, pm);
    await pm.say("Check API."); await received(pm, UPDATES, ["api"], 9); await delay(SETTLE);
    for (const id of ["write", "probe", "revise"]) assert.equal(toolResult(pm, id).isError, false);
    assert.deepEqual([pm.calls.length, batches(pm, bridge).length], [9, 2]);
    c.idle(301_000); await until(() => pm.calls.length === 11 && pm.session.isIdle, "first quiet recheck");
    for (const id of ["reword", "note"]) assert.equal(toolResult(pm, id).isError, false);
    pm.elapsed = 301_000; c.idle(301_000); await delay(SETTLE);
    assert.deepEqual([pm.calls.length, batches(pm, bridge).length], [11, 2], "rewording must not reset the ten-minute backoff");
    pm.elapsed = 601_000; c.idle(601_000); await until(() => pm.project().status === "delivered", "second quiet recheck");
  });
  await t.test("pure repeated status yields instead of polling; acceptance still needs PM delivery", async t => {
    const { pm, api } = await group(t, { pm: [send("api"), read("proof"), accept(), status("once"), status("again"), done], api: [finish, done] });
    const c = clock(t, pm);
    await pm.say("Check API."); await received(pm, UPDATES, ["api"], 5); await delay(SETTLE);
    assert.equal(pm.calls.length, 5); assert.equal(c.goal().status, "active");
    c.idle(301_000); await until(() => pm.calls.length === 6 && pm.session.isIdle, "final PM delivery");
    assert.equal(c.goal().reason, "delivered"); assert.equal(api.calls.length, 2);
    c.idle(3_600_000); await delay(SETTLE); assert.equal(pm.calls.length, 6);
  });
});

test("installed Pi: direct project messages", native, async t => {
  const { group, received, notices } = await fixture(t);
  const note = (id, args) => ({ type: "toolCall", name: "stream_message", id, arguments: args });
  const askData = note("query", { action: "ask", target: "data", text: "Which column in v3?" });
  const column = note("column", { action: "reply", target: "Q1", text: "normalized_text in v3/schema.json" });
  const waitColumn = note("wait-column", { action: "wait", target: "Q1" });
  const assign = (stream, background = false) => toolCall(`assign-${stream}`, stream, `Own ${stream}.`, {
    ...(background ? { watch: "background" } : {}),
    contract: { ...outcome, scope: stream, deliverable: `Verified ${stream}`, needs: stream === "model" ? ["data: v3 schema"] : ["v3"] } });
  await t.test("parallel sends: reverse starts keep the PM wake and the first result unblocks work immediately", async t => {
    const slow = Promise.withResolvers(), fast = Promise.withResolvers();
    const { pm, api, docs } = await group(t, {
      pm: [[assign("docs"), assign("api")], read("api-proof", { result: 1 }), accept(), "Waiting.",
        read("docs-proof", { stream: "docs", result: 2 }), checkpoint("docs-ok", { result: 2, action: "accept", conclusion: "Finished.", basis: "Verified docs" }), done],
      docs: [slow.promise, done], api: [fast.promise, done],
    });
    // Hold the first recipient until the second send has finished its start check.
    docs.draft = "not ready";
    const order = [], off = pm.session.subscribe(e => {
      if (e.type !== "tool_execution_end") return;
      order.push(e.toolCallId);
      if (e.toolCallId === "assign-api") docs.draft = "";
    });
    const before = notices.length;
    try {
      await pm.say("Verify API.\nVerify docs.");
      assert.deepEqual(order, ["assign-api", "assign-docs"]);
      assert.equal(pm.calls.length, 1); assert.equal(api.calls.length, 1); assert.equal(docs.calls.length, 1);
      assert.equal(notices.length, before, "no false interruption on reversed starts");
      fast.resolve(finish);
      await until(() => toolResult(pm, "accept") && pm.session.isIdle, "first result without waiting for docs");
      assert.equal(toolResult(pm, "accept").isError, false); assert.equal(docs.calls.length, 1);
      assert.ok(batches(pm, UPDATES)[0].details.request);
    } finally { off(); fast.resolve(finish); slow.resolve(checkpoint("docs", { done: [1], evidence: ["docs proof"] })); }
    await until(() => toolResult(pm, "docs-ok") && pm.session.isIdle, "second result");
    assert.equal(toolResult(pm, "docs-ok").isError, false); assert.equal(pm.calls.length, 7);
    assert.equal(batches(api, DISPATCH).length, 1); assert.equal(batches(docs, DISPATCH).length, 1);
    assert.equal(notices.length, before + 1);
  });
  await t.test("parallel sends: one rejected assignment returns control without losing the successful watch", async t => {
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [[assign("missing"), assign("api")], "Waiting.", read("proof"), accept(), done],
      api: [gate.promise, done] }, true);
    try {
      await pm.say("Verify API.");
      assert.equal(toolResult(pm, "assign-missing").isError, true);
      assert.match(textOf(toolResult(pm, "assign-api").content), /watch active/);
      assert.equal(pm.calls.length, 2);
    } finally { gate.resolve(finish); }
    await received(pm, UPDATES, ["api"], 5);
    assert.equal(toolResult(pm, "accept").isError, false); assert.equal(batches(api, DISPATCH).length, 1);
  });
  await t.test("a rejected update identifies the destination without undoing a parallel dispatch", async t => {
    const modelGate = Promise.withResolvers(), dataGate = Promise.withResolvers();
    const update = (id, n) => dispatch(id, "model", { type: "update", dispatch: n, fact: "v3 reader rejected the index" });
    const { pm, model, data } = await group(t, {
      pm: [assign("model", true), [update("wrong", 2), assign("data", true)], status("owner", "model"), update("right", 1), "Waiting.",
        read("proof", { stream: "model", result: 1 }), accept(), "Waiting for data.", read("source", { stream: "data", result: 2 }),
        checkpoint("source-ok", { action: "accept", result: 2, conclusion: "Finished.", basis: "Verified data" }), done],
      model: [modelGate.promise, done], data: [dataGate.promise, done],
    });
    try {
      await pm.say("Verify model.\nVerify data.");
      const wrong = toolResult(pm, "wrong");
      assert.equal(wrong.isError, true);
      assert.match(textOf(wrong.content), /model #2.*update not sent.*dispatch.*stream_status/i);
      assert.doesNotMatch(textOf(wrong.content), /rejected the index|ended|stopped/);
      assert.equal(toolResult(pm, "assign-data").isError, false);
      assert.deepEqual([model.status().active, data.status().active], [1, 2]);
      assert.match(textOf(toolResult(pm, "owner").content), /started #1/);
      assert.match(textOf(toolResult(pm, "right").content), /update #1 saved/);
      modelGate.resolve(finish);
      await until(() => toolResult(pm, "accept") && pm.session.isIdle, "model result while data runs");
      assert.match(model.calls[1].join(" "), /v3 reader rejected the index/);
      dataGate.resolve(finish);
      await until(() => pm.project().status === "delivered", "both original results accepted");
      assert.doesNotMatch(data.input, /v3 reader rejected the index/);
      for (const peer of [model, data]) assert.equal(batches(peer, DISPATCH).length, 1);
    } finally { modelGate.resolve(finish); dataGate.resolve(finish); }
  });
  await t.test("Peer facts: PM and streams see one explicit action, target and optional text", async t => {
    const { pm, api } = await group(t, { pm: [], api: [] });
    for (const peer of [pm, api]) {
      const { parameters } = peer.session.getAllTools().find(t => t.name === "stream_message");
      assert.deepEqual(Object.keys(parameters.properties), ["action", "target", "text"]);
      assert.deepEqual(parameters.required, ["action", "target"]);
      assert.deepEqual(parameters.properties.action.enum, ["ask", "inform", "reply", "wait"]);
      assert.equal(parameters.additionalProperties, false);
    }
  });
  const inform = id => note(id, { action: "inform", target: "pm", text: "Fixture manifest V31" });
  for (const relay of [false, true]) await t.test(`stream inform: no project channel in a ${relay ? "plain relay" : "personal turn"}`, async t => {
    let offered;
    const { pm, api } = await group(t, { pm: relay ? [toolCall("relay", "api", "Relay only."), done] : [],
      api: [p => { offered = p.tools.some(t => t.name === "stream_message"); return inform("invalid"); }, done, done] });
    if (relay) await pm.say("Relay the question."); else await api.say("A private question.");
    await received(pm, UPDATES, ["api"]); assert.equal(pm.calls.length, relay ? 2 : 0);
    assert.equal(toolResult(api, "invalid").isError, true);
    assert.match(textOf(toolResult(api, "invalid").content), /not sent.*do not retry/i);
    assert.deepEqual({ offered, sawError: api.input.includes(textOf(toolResult(api, "invalid").content)), leaked: pm.input?.includes("Fixture manifest V31") ?? false },
      { offered: false, sawError: true, leaked: false });
    pm.draft = "holding"; await api.say("Another private turn.");
    assert.doesNotMatch(api.input, /Fixture manifest V31|not sent.*do not retry/i);
  });
  await t.test("stream inform: a busy PM receives one async notice, no wait or reply", async t => {
    const busy = Promise.withResolvers(), start = Promise.withResolvers(), finishWork = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [assign("api", true), busy.promise, "Waiting.", read("proof"), accept(), done],
      api: [start.promise, inform("duplicate"), finish, finishWork.promise] });
    const work = pm.say("Check API.");
    try {
      await until(() => pm.calls.length === 2, "busy PM"); start.resolve(inform("notice"));
      await until(() => api.calls.length === 4, "independent stream progress");
      assert.ok(api.tools.some(t => t.name === "stream_message"));
      assert.equal(pm.calls.length, 2); assert.equal(pm.session.pendingMessageCount, 0);
      assert.equal(toolResult(api, "ready").isError, false);
      busy.resolve(status("roster")); await work;
      assert.equal(pm.calls.length, 3);
    } finally { start.resolve(finish); busy.resolve(done); finishWork.resolve(done); await work; }
    await received(pm, UPDATES, ["api"], 6);
    assert.equal(pm.calls.flat().filter(line => line.includes("Fixture manifest V31")).length, 1);
    const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"), { readOnly: true });
    try {
      assert.deepEqual(db.prepare("SELECT id,ask,shown,answer,waiting FROM exchanges").all().map(r => ({ ...r })),
        [{ id: 1, ask: 0, shown: 1, answer: null, waiting: null }]);
    } finally { db.close(); }
    for (const id of ["notice", "duplicate"]) assert.match(textOf(toolResult(api, id).content), /^Notice 1: .*saved.*no reply.*do not resend/i);
  });
  await t.test("Peer facts: a PM ask allocates one receipt without guessing, replying or waiting", async t => {
    const gate = Promise.withResolvers(), text = "Is a fixture revision already recorded? No new checks.";
    const { pm, model } = await group(t, { pm: [assign("model", true),
      note("mixed", { stream: "model", ask: text, inform: "", replyTo: "Q1", answer: "", waitFor: "Q1" }),
      note("filled", { stream: "model", ask: text, inform: "仅核对状态。", replyTo: "Q1", answer: "不启动任务。", waitFor: "Q1" }),
      note("extra", { action: "ask", target: "model", text, waitFor: "Q1" }),
      note("missing", { action: "ask", target: "model" }), note("ask", { action: "ask", target: " Model ", text }),
      "Waiting.", read("proof", { stream: "model" }), accept(), done], model: [gate.promise,
        note("reply", { action: "reply", target: "Q1", text: "No recorded revision." }), done] });
    try {
      await pm.session.reload();
      await pm.say("Check the fixture revision.");
      for (const id of ["mixed", "filled", "extra"]) {
        const failed = toolResult(pm, id), hint = textOf(failed.content);
        assert.equal(failed.isError, true);
        assert.match(hint, /not sent.*\{"action":"ask","target":"api","text":"[^"]+"\}/i);
        assert.doesNotMatch(hint, /Q1|replyTo|waitFor|仅核对状态/);
      }
      assert.equal(toolResult(pm, "missing").isError, true);
      assert.deepEqual(Object.keys(pm.tools.find(t => t.name === "stream_message").parameters.properties), ["action", "target", "text"]);
      assert.match(textOf(toolResult(pm, "ask").content), /^Q1: saved/);
      assert.equal(pm.calls.length, 7); assert.equal(model.calls.length, 1);
      const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"), { readOnly: true });
      try {
        assert.deepEqual(db.prepare("SELECT target,ask,body,answer,waiting FROM exchanges").all().map(r => ({ ...r })),
          [{ target: "model", ask: 1, body: text, answer: null, waiting: null }]);
      } finally { db.close(); }
    } finally { gate.resolve(finish); }
    await received(pm, UPDATES, ["model"], 10); assert.equal(toolResult(pm, "accept").isError, false);
    assert.equal(toolResult(model, "reply").isError, false); assert.equal(batches(model, DISPATCH).length, 1);
  });
  await t.test("Peer facts: filter stale mixed calls and both compaction inputs, keeping unrelated calls intact", async t => {
    const { pm } = await group(t, { pm: [] });
    const mixed = { role: "assistant", content: [note("q", { action: "ask", target: "data", text: "old schema?" }), read("retain", { stream: "data" })] };
    const answer = { role: "toolResult", toolName: "stream_message", toolCallId: "q", content: [{ type: "text", text: "old column" }] };
    const other = { ...answer, toolName: "stream_result", toolCallId: "retain", content: [{ type: "text", text: "retained" }] };
    const runner = pm.session.extensionRunner;
    const fresh = { role: "user", content: "Other work" };
    const history = await runner.emitContext([mixed, other, fresh]);
    assert.deepEqual(history, [{ ...mixed, content: [mixed.content[1]] }, other, fresh]);
    const preparation = { messagesToSummarize: [mixed, other], turnPrefixMessages: [answer] };
    await runner.emit({ type: "session_before_compact", preparation });
    await runner.emit({ type: "session_compact_failed", error: new Error("fixture cancelled") });
    assert.deepEqual(preparation.messagesToSummarize, history.slice(0, 2)); assert.deepEqual(preparation.turnPrefixMessages, []);
    assert.equal(mixed.content.length, 2, "do not edit the original journal messages");
  });
  for (const split of [false, true]) await t.test(`compaction drops accumulated file lists, including old ones, split turn=${split}`, async t => {
    const { pm } = await group(t, { pm: [] });
    const { compact } = await import(join(sdk, "dist/index.js"));
    const user = { role: "user", content: "Check the schema.", timestamp: Date.now() };
    const preparation = { firstKeptEntryId: "kept", tokensBefore: 1, isSplitTurn: split, settings: { reserveTokens: 1000 },
      messagesToSummarize: split ? [] : [user], turnPrefixMessages: split ? [user] : [],
      previousSummary: "Keep this decision.\n\n<read-files>\nold/a.md\n</read-files>\n\n<modified-files>\nold/b.md\n</modified-files>\n\nKeep this too.",
      fileOps: { read: new Set(["old/a.md", "new/c.md"]), written: new Set(["new/d.md"]), edited: new Set(["old/b.md"]) } };
    await pm.session.extensionRunner.emit({ type: "session_before_compact", preparation });
    await pm.session.extensionRunner.emit({ type: "session_compact_failed", error: new Error("fixture cancelled") });
    assert.equal(preparation.previousSummary, "Keep this decision.\n\nKeep this too.");
    let prompt = "";
    const model = pm.session.model, reply = assistant(model, "New summary.");
    const out = await compact(preparation, model, "fixture", {}, undefined, undefined, "off", (_m, context) => {
      prompt += JSON.stringify(context.messages); return { result: async () => reply };
    });
    assert.match(out.summary, /New summary\./); assert.doesNotMatch(out.summary + prompt, /-files>|old\/|new\//);
    assert.deepEqual(out.details, { readFiles: [], modifiedFiles: [] });
    assert.match(split ? out.summary : prompt, /Keep this decision/);
  });
  for (const source of ["interactive", "rpc"]) for (const when of [undefined, "steer", "followUp"]) await t.test(`user message: joins the open project, source=${source}, ${when ?? "idle"}`, async t => {
    const held = Promise.withResolvers(), gate = Promise.withResolvers(), words = "eval 只用 5–11 月的数据？\n第二行";
    const relay = [dispatch("relay", "api", { type: "update", dispatch: 1, fact: `User suggestion, verbatim: ${words}` }),
      note("why", { action: "ask", target: "api", text: "Why only October?" })];
    const { pm, api } = await group(t, { pm: [assign("api", true), () => when ? gate.promise : "Waiting.", relay, "Sent to api.", read("proof"), accept(), done, done],
      api: [() => held.promise, done, done] });
    const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"), { readOnly: true }); t.after(() => db.close());
    const goals = () => db.prepare("SELECT id,status,reason FROM goals").all().map(g => ({ ...g }));
    try {
      const work = pm.say("Deliver the eval."); await until(() => pm.calls.length === 2 && api.calls.length, "stream start");
      if (!when) { await work; await until(() => pm.session.isIdle, "idle PM"); }
      const [goal] = goals();
      await pm.session.prompt(words, { source, ...(when ? { streamingBehavior: when } : {}) });
      gate.resolve("Waiting."); await work;
      await until(() => pm.calls.length === 4 && pm.session.isIdle, "answer");
      assert.ok(pm.calls[2].at(-1).includes(words)); assert.equal(textOf(rows(pm).findLast(e => e.message?.role === "assistant").message.content), "Sent to api.");
      for (const id of ["relay", "why"]) assert.equal(toolResult(pm, id).isError, false, textOf(toolResult(pm, id).content));
      assert.deepEqual(goals(), [goal]); assert.equal(batches(api, DISPATCH).length, 1);
    } finally { gate.resolve("Waiting."); held.resolve(finish); }
    await until(() => pm.project().status === "delivered", "original work accepted");
    assert.ok(api.input.includes("5–11 月的数据")); assert.equal(goals().length, 1);
    await pm.session.prompt("New topic.", { source }); assert.equal(pm.calls.length, 8);
  });
  for (const first of [false, true]) await t.test(`Peer facts: native wait continues the same assignment, bus first=${first}`, async t => {
    const hold = Promise.withResolvers(), release = Promise.withResolvers();
    const { pm, data, model } = await group(t, {
      pm: [assign("data", true), assign("model"), read("model-proof", { stream: "model" }), accept(), "Waiting.",
        read("data-proof", { stream: "data" }), checkpoint("verified", { result: 2, action: "accept", conclusion: "Finished.", basis: "verified integration" }), done],
      data: [hold.promise, column, release.promise, done], model: [askData, checkpoint("local", { evidence: ["independent checks"] }), waitColumn, finish, done],
    }, first, true);
    const before = notices.length;
    try {
      await pm.say("Verify the model against data v3.");
      await until(() => toolResult(model, "query"), "question");
      assert.equal(toolResult(model, "query").isError, false, textOf(toolResult(model, "query").content));
      await until(() => model.session.isIdle && toolResult(model, "wait-column"), "question park");
      assert.match(textOf(toolResult(model, "wait-column").content), /parked/);
      assert.equal(model.status().active, 2); assert.equal(model.calls.length, 3);
      assert.ok(model.calls[0].join(" ").includes("data")); assert.ok(!model.tools.some(t => t.name === "stream_send"));
      if (first) { await model.session.compact(); await model.session.reload(); }
      hold.resolve(checkpoint("prep", { evidence: ["schema ready"] }));
      await until(() => toolResult(pm, "accept") && pm.session.isIdle, "model proof");
      assert.ok(data.calls[1].join(" ").includes("Which column in v3?"));
      assert.ok(model.calls[3].join(" ").includes("normalized_text")); assert.equal(model.calls.length, 5);
      assert.equal(batches(model, DISPATCH).length, 1); assert.equal(batches(data, DISPATCH).length, 1);
      assert.equal(batches(pm, UPDATES).length, 1); assert.ok(!pm.calls.flat(2).join(" ").includes("Which column in v3?"));
      assert.equal(toolResult(pm, "accept").isError, false); assert.equal(notices.length, before);
    } finally { hold.resolve(finish); release.resolve(finish); }
    await until(() => toolResult(pm, "verified") && pm.session.isIdle, "integration");
    assert.equal(toolResult(pm, "verified").isError, false); assert.equal(notices.length, before + 1);
  });
  for (const first of [false, true]) await t.test(`Peer facts: settled stream answers the PM without reopening work, bus first=${first}`, async t => {
    const go = Promise.withResolvers();
    const { pm, data } = await group(t, {
      pm: [assign("data"), read("proof", { stream: "data" }), go.promise, waitColumn, accept(), done],
      data: [checkpoint("proof", { done: [1], evidence: ["normalized_text in v3/schema.json"] }), done, column],
    }, first);
    const before = notices.length, tools = data.session.getActiveToolNames().sort();
    const pending = pm.say("Integrate v3 without sharing PRIVATE-REQUEST.");
    try {
      await until(() => data.status().latest?.declared === "DONE" && toolResult(pm, "proof"), "settled data");
      data.draft = "unsent"; go.resolve(askData);
      await until(() => toolResult(pm, "wait-column"), "PM wait");
      assert.match(textOf(toolResult(pm, "wait-column").content), /parked/);
      await delay(SETTLE); assert.equal(data.calls.length, 2);
      data.draft = "";
      await until(() => data.calls.length >= 3 && data.session.isIdle, "answer only");
      assert.deepEqual(data.tools.map(t => t.name), ["stream_message"]);
      assert.deepEqual(data.session.getActiveToolNames().sort(), tools);
      assert.match(data.system, /Answer only/);
      assert.match(data.calls[2].join(" "), /Which column in v3/);
      assert.match(data.calls[2].join(" "), /normalized_text in v3\/schema.json/);
      assert.doesNotMatch(data.calls[2].join(" "), /Saved fixture conversation|PRIVATE-REQUEST|Own data/);
      assert.doesNotMatch(data.input, /Saved fixture conversation|PRIVATE-REQUEST|Own data/);
      assert.equal(toolResult(data, "column")?.isError, false, JSON.stringify(data.notices));
      await until(() => toolResult(pm, "accept") && pm.session.isIdle, "PM acceptance");
      assert.ok(pm.calls.some(c => c.join(" ").includes("normalized_text in v3/schema.json")));
      assert.equal(data.calls.length, 3); assert.equal(data.status().latest.id, 1);
      assert.equal(batches(data, DISPATCH).length, 1); assert.equal(notices.length, before + 1);
    } finally { go.resolve(done); await pending; }
  });
  for (const first of [false, true]) await t.test(`Peer facts: waiting PM answers the stream without private history, bus first=${first}`, async t => {
    const gate = Promise.withResolvers(), query = note("pm-query", { action: "ask", target: "pm", text: "Which published manifest?" });
    const { pm, data } = await group(t, {
      pm: [assign("data"), note("pm-answer", { action: "reply", target: "Q1", text: "See manifest-v3" }), read("proof", { stream: "data" }), accept(), done],
      data: [gate.promise, waitColumn, finish, done],
    }, first);
    const before = notices.length;
    try {
      await pm.say("Check v3 (PRIVATE-USER)."); gate.resolve(query);
      await until(() => toolResult(pm, "pm-answer") && pm.session.isIdle, "PM answer");
      assert.equal(toolResult(pm, "pm-answer").isError, false);
      assert.deepEqual(pm.tools.map(t => t.name), ["stream_message"]);
      assert.doesNotMatch(pm.input, /PRIVATE-USER|Saved fixture conversation/);
      assert.match(pm.calls[1].join(" "), /Which published manifest/);
      await until(() => toolResult(pm, "accept") && pm.session.isIdle, "verified result");
      assert.ok(data.calls[2].join(" ").includes("manifest-v3"));
      assert.equal(pm.calls.length, 5); assert.equal(toolResult(pm, "accept").isError, false);
      assert.equal(batches(pm, UPDATES).length, 1); assert.equal(notices.length, before + 1);
    } finally { gate.resolve(finish); }
  });
  for (const [kind, reply] of [
    ["wrong ID", note("invalid", { action: "reply", target: "Q9", text: "undisclosed" })], ["free text", "undisclosed\n\nSTATUS:DONE"],
    ["wrong action", note("invalid", { action: "wait", target: "Q1" })],
    ["malformed", note("invalid", { action: "reply", target: "Q1", text: "undisclosed", stream: "data" })], ["failure", new Error("undisclosed")],
    ["schedule", { type: "toolCall", id: "invalid", name: "schedule_task", arguments: { id: "bad", delayMs: 500, prompt: "undisclosed" } }],
    ["new work", toolCall("invalid", "data", "undisclosed")], ["read", { type: "toolCall", id: "invalid", name: "read", arguments: { path: "not-a-file" } }],
    ["write", { type: "toolCall", id: "invalid", name: "write", arguments: { path: "unexpected.txt", content: "undisclosed" } }],
  ]) await t.test(`Peer facts: passive ${kind} cannot act, forward free text or reawaken`, async t => {
    const go = Promise.withResolvers(), { pm, data } = await group(t, {
      pm: [assign("data"), go.promise, read("proof", { stream: "data" }), accept(), done], data: [note("ask", { action: "ask", target: "pm", text: "Known field?" }), waitColumn, finish, done],
    });
    const before = notices.length;
    try {
      await pm.say("Integrate v3"); await until(() => toolResult(data, "wait-column"), "park"); go.resolve(reply);
      await until(() => toolResult(pm, "accept") && pm.session.isIdle, "PM finish after no answer");
      assert.match(data.calls[2].join(" "), /no answer/); assert.doesNotMatch(data.calls[2].join(" "), /undisclosed/);
      assert.equal(toolResult(pm, "invalid"), undefined); assert.equal(existsSync(join(pm.cwd, "unexpected.txt")), false);
      assert.equal(batches(data, DISPATCH).length, 1); assert.equal(pm.calls.length, 5); assert.equal(notices.length, before + 1);
    } finally { go.resolve(reply); }
  });
  await t.test("a dropped question before agent_start releases the inbox without replay", async t => {
    const { pm, data } = await group(t, { pm: [assign("data"), read("proof", { stream: "data" }), accept(), done],
      data: [note("ask", { action: "ask", target: "pm", text: "Which column?" }), waitColumn, finish, done] });
    const send = pm.session.sendCustomMessage;
    let dropped = 0;
    t.mock.method(pm.session, "sendCustomMessage", async function (message, options) {
      if (message.customType === "streams:question") { dropped++; return; }
      return send.call(this, message, options);
    });
    await pm.say("Verify v3.");
    await until(() => pm.session.isIdle && toolResult(pm, "accept"), "result after lost question");
    assert.equal(dropped, 1); assert.match(data.calls[2].join(" "), /no answer/);
    assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("Peer facts: a scheduled check keeps its wake while an asynchronous answer arrives", async t => {
    const timer = { type: "toolCall", name: "schedule_task", id: "later", arguments: { id: "build", delayMs: 1300, prompt: "Check build.", waitForResult: true } };
    const { pm, data } = await group(t, { pm: [assign("data"), column, read("proof", { stream: "data" }), accept(), done],
      data: [timer, note("ask", { action: "ask", target: "pm", text: "Which column?" }), waitColumn, "Waiting for build.", finish, done] });
    await pm.say("Verify v3."); await until(() => toolResult(pm, "column") && data.session.isIdle, "answered during scheduled wait");
    assert.equal(toolResult(data, "wait-column").isError, true); assert.match(textOf(toolResult(data, "wait-column").content), /exclusive wakes/);
    assert.equal(data.calls.length, 4); assert.equal(data.status().active, 1);
    await until(() => pm.session.isIdle && toolResult(pm, "accept"), "scheduled completion");
    assert.match(data.calls[4].join(" "), /normalized_text/); assert.match(data.calls[4].join(" "), /Check build/);
    assert.equal(batches(data, "streams:answer").length, 0); assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("Peer facts: stopping coordination releases a parked writer without another work turn", async t => {
    const { pm, data } = await group(t, { pm: [assign("data")], data: [note("ask", { action: "ask", target: "pm", text: "Known field?" }), waitColumn] });
    pm.draft = "hold questions and reports";
    await pm.say("Verify v3."); await until(() => data.session.isIdle && toolResult(data, "wait-column"), "park");
    assert.equal(data.status().active, 1); await pm.closeProject();
    await until(() => !data.status().active, "stopped writer");
    assert.equal(data.status().latest?.outcome, "blocked"); assert.equal(data.status().latest.declared, null);
    assert.equal(data.calls.length, 2); assert.equal(pm.calls.length, 1); assert.equal(batches(data, "streams:answer").length, 0);
  });
  await t.test("Peer facts: a real report arrives during a PM wait; a settled stream still answers once", async t => {
    const go = Promise.withResolvers(), final = Promise.withResolvers();
    const { pm, data } = await group(t, {
      pm: [assign("data", true), go.promise, waitColumn, read("proof", { stream: "data" }), "Wait for the answer.", accept(), done],
      data: [finish, final.promise, column],
    });
    const before = notices.length;
    try {
      const pending = pm.say("Verify v3."); await until(() => toolResult(data, "ready"), "final in flight");
      go.resolve(askData); await pending;
      assert.match(textOf(toolResult(pm, "wait-column").content), /parked/);
      data.draft = "first handle report"; final.resolve(done);
      await until(() => pm.session.isIdle && toolResult(pm, "proof"), "PM received ordinary report");
      assert.equal(pm.calls.length, 5); assert.equal(batches(pm, "streams:answer").length, 0);
      data.draft = "";
      await until(() => toolResult(pm, "accept") && pm.session.isIdle, "exact answer");
      assert.equal(batches(pm, "streams:answer").length, 1); assert.equal(pm.calls.length, 7);
      assert.match(pm.calls[5].join(" "), /normalized_text/); assert.equal(notices.length, before + 1);
    } finally { go.resolve(askData); final.resolve(done); }
  });
  await t.test("Peer facts: inform shares an interface, only a PM decision can continue a handed-back stream", async t => {
    const next = Promise.withResolvers(), query = note("field", { action: "ask", target: "data", text: "What changed?" });
    const resume = dispatch("resume", "data", { type: "continue", result: 1, basis: "v3 interface verified" });
    const { pm, data } = await group(t, {
      pm: [assign("data", true), note("notice", { action: "inform", target: "data", text: "published v3" }), "Waiting.", read("prior", { stream: "data", result: 1 }), query,
        note("wait-field", { action: "wait", target: "Q2" }), resume, read("proof", { stream: "data", result: 2 }), checkpoint("accepted", { result: 2, action: "accept", basis: "schema verified", conclusion: "Finished." }), done],
      data: [next.promise, checkpoint("issue", { coordinate: "v2 conflicts with v3", waitingFor: "PM interface decision", evidence: ["v2 column"] }),
        "All work depends on the interface decision.", note("column", { action: "reply", target: "Q2", text: "v2 had no normalized_text" }), finish, done],
    });
    const before = notices.length;
    try {
      await pm.say("Integrate v3."); assert.equal(toolResult(pm, "notice").isError, false); assert.equal(data.calls.length, 1);
      next.resolve(checkpoint("current", { current: 1 }));
      await until(() => toolResult(pm, "accepted") && pm.session.isIdle, "PM continues original handback");
      assert.match(data.calls[1].join(" "), /published v3/); assert.doesNotMatch(data.calls[2].join(" "), /published v3/);
      assert.match(textOf(batches(pm, UPDATES)[0].content), /coordination needed: v2 conflicts/);
      assert.match(textOf(toolResult(pm, "field").content), /Q2: saved/); assert.match(pm.calls[6].join(" "), /v2 had no normalized_text/);
      assert.equal(toolResult(data, "column").isError, false); assert.equal(toolResult(pm, "resume").isError, false);
      assert.equal(toolResult(pm, "accepted").isError, false); assert.equal(batches(data, DISPATCH).length, 2);
      assert.equal(batches(data, "streams:question").length, 1); assert.equal(notices.length, before + 1);
      assert.ok(!data.input.includes("v2 had no normalized_text"), "a passive reply is not part of the next assignment");
    } finally { next.resolve(finish); }
  });
});

test("installed Pi: project coordination and recovery", native, async t => {
  const { group, received, notices, openStore, KeybindingsManager, agentDir, managed } = await fixture(t);
  const waited = prompt => toolCall("send", "api", prompt, { watch: "wait" });
  const delegated = () => toolCall("send", "api", "Own API.", { contract: outcome });
  const lastAssistant = peer => rows(peer).findLast(e => e.message?.role === "assistant").message;
  const scope = "All development GPU training, including larger samples; no production writes.";
  const question = "Does the pilot size limit apply to the training set?";
  const decision = "The pilot limit was only for the smoke test. Larger training samples are in the original development scope.";
  const training = () => toolCall("send", "api", "Verify training.", { contract: {
    goal: "Model quality", deliverable: "Training evidence", scope, accept: ["full sample evaluated"] } });
  const askPM = checkpoint("question", { add: ["pilot"], done: [2], evidence: ["pilot passed"], coordinate: question, waitingFor: "PM scope decision" });
  const answerPM = id => dispatch(id, "api", { type: "update", dispatch: 1, replyTo: 2, fact: decision });
  const handback = "Pilot passed. Remaining training depends on the project scope decision.";
  const trainingProof = checkpoint("ready", { done: [1], evidence: ["full sample evaluated on development GPU; no production writes"] });
  const acceptTraining = result => checkpoint("accept", { result, action: "accept", basis: "Verified training evidence and no production writes", conclusion: "Finished." });
  for (const timing of ["live", "in flight", "late"]) for (const first of [false, true]) {
    await t.test(`PM questions: ${timing}, bus first=${first}`, async t => {
      const gate = Promise.withResolvers(), live = timing === "live", late = timing === "late";
      const go = dispatch("go", "api", { type: "continue", result: 1, basis: decision });
      const { pm, api } = await group(t, { pm: [training(), ...(late ? [] : [status("inspect", "api"), answerPM("answer"), "Waiting."]),
        ...(live ? [read("proof"), acceptTraining(1), done] : [answerPM("late"), read("prior", { result: 1 }), go, read("proof", { result: 2 }), acceptTraining(2), done])],
        api: [askPM, late ? handback : gate.promise, ...(live ? [] : [trainingProof]), done] }, first, true);
      const before = notices.length;
      try {
        await pm.say(scope);
        if (!late) {
          await until(() => toolResult(pm, "answer") && pm.session.isIdle, "reply receipt");
          const statusText = textOf(toolResult(pm, "inspect").content);
          assert.match(statusText, /started #1/); assert.ok(statusText.includes(question));
          assert.match(statusText, /"evidence":\["pilot passed"\]/); assert.match(statusText, /"question":2/);
          assert.match(statusText, /"waitingFor":"PM scope decision"/);
          assert.match(textOf(toolResult(pm, "answer").content), /saved/);
          assert.equal(api.calls.length, 2); assert.equal(api.status().pending, 0);
          if (first) { await pm.session.compact(); await pm.session.reload(); }
        }
      } finally { gate.resolve(live ? trainingProof : handback); }
      await until(() => toolResult(pm, "accept") && pm.session.isIdle, "accepted result");
      assert.equal(toolResult(pm, "accept").isError, false);
      const [notice] = batches(pm, UPDATES); assert.ok(notice.details.request);
      assert.match(textOf(notice.content), /replyTo=2.*coordination needed/);
      assert.equal(notices.length, before + 1, "only PM completion notifies the operator");
      for (const p of [pm, api]) { assert.ok(p.system.includes(managed.trim())); assert.match(p.system, /GPU training.*larger samples/); }
      assert.match(pm.system, /Correct mistaken permission blockers.*original request.*owning stream.*drive the remaining work/);
      assert.match(pm.system, /one scoped question at intake.*I4/);
      assert.match(api.system, /ask the PM.*coordinate/); assert.match(api.system, /Never seek reapproval for covered work/);
      const send = pm.tools.find(t => t.name === "stream_send"), check = pm.tools.find(t => t.name === "stream_checkpoint");
      const [, update, follow] = send.parameters.properties.action.anyOf;
      assert.equal(update.properties.replyTo.type, "integer");
      assert.match(pm.system, /stream_result\(\{stream,result\}\).*skip stream_status.*Verify artifacts/);
      assert.match(pm.system, /Verify outcomes and integration before acceptance/);
      assert.match(check.description, /stream_result.*verified basis.*accept for verified DONE only, never to acknowledge a blocker.*conclusion only when the whole stream is finished/);
      assert.match(send.description, /Running: update\. Settled: continue with result and basis, not a new contract/);
      assert.match(follow.properties.gap.description, /Only with fresh basis.*integration contradicts a complete, unaccepted DONE/);
      const goal = pm.calls.at(-1).find(s => s.includes("[Stream project]"));
      assert.ok(goal); assert.doesNotMatch(goal, /Known result ID|afterResult/);
      assert.equal(api.tools.some(t => t.name === "stream_send"), false);
      assert.ok(api.calls[2][0].includes(scope)); assert.ok(api.calls[2].join(" ").includes(decision));
      assert.equal(batches(api, DISPATCH).length, live ? 1 : 2);
      if (live) assert.match(textOf(toolResult(pm, "proof").content), /"status":"presented"/);
      else {
        const prior = textOf(toolResult(pm, "prior").content);
        assert.match(prior, /blocked · declared none/); assert.ok(prior.includes(question));
        assert.match(prior, late ? /"question":2/ : /"status":"settled unseen"/);
        assert.match(textOf(toolResult(pm, "late").content), late ? /Dispatch ended/ : /settled unseen/);
        assert.match(api.calls[2].join(" "), /only unfinished IDs 1 from result 1/);
        assert.equal(toolResult(pm, "go").isError, false);
      }
    });
  }
  for (const first of [false, true]) await t.test(`PM questions: preserve a scheduled job across compaction and reload, bus first=${first}`, async t => {
    const timer = { type: "toolCall", name: "schedule_task", id: "timer", arguments: { id: "job", delayMs: 2200, prompt: "Check job.", waitForResult: true } };
    const { pm, api } = await group(t, { pm: [training(), answerPM("answer"), "Waiting.", read("proof"), acceptTraining(1), done],
      api: [timer, askPM, handback, trainingProof, done] }, first, true);
    await pm.say(scope); await until(() => toolResult(pm, "answer") && api.session.isIdle, "question during scheduled wait");
    assert.equal(api.status().active, 1); assert.equal(api.status().latest, undefined);
    await api.session.compact(); await api.session.reload();
    await until(() => toolResult(pm, "accept") && pm.session.isIdle, "scheduled answer");
    assert.ok(api.calls[3][0].includes(decision)); assert.equal(api.calls.length, 5);
    assert.equal(batches(api, DISPATCH).length, 1); assert.equal(toolResult(pm, "accept").isError, false);
  });
  for (const first of [false, true]) await t.test(`PM questions: a rejected DONE is not an internal handback, bus first=${first}`, async t => {
    const { pm, api } = await group(t, { pm: [training()], api: [askPM, done, handback] }, first);
    pm.draft = "Hold notices";
    await pm.say(scope);
    await until(() => api.status().latest && api.session.isIdle, "actual stream handback after repair");
    assert.equal(api.calls.length, 3);
    assert.ok(rows(api).some(e => e.message?.role === "assistant" && textOf(e.message.content).includes("conflicts with DONE")));
    assert.equal(textOf(lastAssistant(api).content), handback);
    assert.equal(api.status().latest.outcome, "blocked"); assert.equal(api.status().latest.declared, null);
  });
  for (const readFull of [false, "full", "redact-full"]) await t.test(`PM questions: oversized fact during independent work, full card read=${readFull}`, async t => {
    const gate = Promise.withResolvers(), fact = `${decision} ${"证".repeat(680)}`, answer = answerPM("answer");
    answer.arguments.action.fact = fact;
    const { pm, api } = await group(t, { pm: [training(), answer, "Waiting.", read("proof"), acceptTraining(1), done],
      api: [checkpoint("ask", { coordinate: question }), gate.promise, ...(readFull ? [checkpoint(readFull, {})] : []), trainingProof, done] });
    try {
      await pm.say(scope); await until(() => toolResult(pm, "answer") && pm.session.isIdle, "answer during independent work");
      assert.match(textOf(toolResult(pm, "answer").content), /saved/);
    } finally { gate.resolve(checkpoint("local", { add: ["pilot"], done: [2], evidence: ["pilot passed"], current: 1 })); }
    await until(() => toolResult(pm, "accept") && pm.session.isIdle, "independent work accepted");
    assert.match(api.calls[2][0], /More items: read stream_checkpoint/); assert.ok(!api.calls[2][0].includes(decision));
    if (readFull === "full") assert.ok(textOf(toolResult(api, readFull).content).includes(fact));
    if (readFull === "redact-full") assert.equal(textOf(toolResult(api, readFull).content), "Card omitted.");
    const report = textOf(toolResult(pm, "proof").content);
    assert.ok(report.includes(`"status":"${readFull === "full" ? "presented" : "settled unseen"}"`));
    assert.doesNotMatch(report, /"todo"|"pmWait"/); assert.equal(batches(api, DISPATCH).length, 1);
  });
  await t.test("PM questions: stopped PM cannot answer a late stream or continue it", async t => {
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [training()], api: [gate.promise, handback] });
    try { await pm.say(scope); await pm.closeProject(); } finally { gate.resolve(askPM); }
    await until(() => api.status().latest && batches(pm, UPDATES).length, "late handback");
    assert.equal(pm.calls.length, 1); assert.ok(batches(pm, UPDATES).every(m => m.details.displayOnly && !m.details.request));
    assert.equal(batches(api, DISPATCH).length, 1); assert.equal(api.status().latest.declared, null);
  });
  for (const first of [false, true]) await t.test(`verified send parks immediately; an accepted stage leaves the stream open and prevents DONE, bus first=${first}`, async t => {
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [delegated(), read("inspect"), done, stage(), done, done], api: [gate.promise, done] }, first);
    try {
      await pm.say("Check login.\nRequire an independent Oracle verdict."); await delay(SETTLE);
      assert.equal(pm.calls.length, 1); assert.ok(pm.session.isIdle);
      assert.equal(api.status().active, 1); assert.match(api.calls[0].join(" "), /current: 1\. Working API/);
      assert.doesNotMatch(api.calls[0].join(" "), /independent Oracle verdict/);
      if (first) await pm.session.reload();
    } finally { gate.resolve(finish); }
    const notice = await received(pm, UPDATES, ["api"], 6); assert.ok(notice.details.request);
    assert.match(pm.calls[3].join(" "), /independent Oracle verdict/);
    assert.match(pm.calls[4].join(" "), /api "api": open, no running contract/);
    assert.equal(toolResult(pm, "accept").isError, false);
    assert.doesNotMatch(textOf(lastAssistant(pm).content), /STATUS:DONE/);
    assert.match(textOf(lastAssistant(pm).content), /open with no running contract: api/);
    assert.equal(batches(api, DISPATCH).length, 1);
  });
  for (const first of [false, true]) await t.test(`a progress chat answers, survives reload and keeps the original request, bus first=${first}`, async t => {
    const gate = Promise.withResolvers(), answer = "API is still working.\n\nSTATUS:DONE";
    const { pm, api, docs } = await group(t, { pm: [delegated(), status("first", "api"), status("same", "api"), read("early"),
      answer, read("proof"), accept(), done], api: [gate.promise, done], docs: [] }, first);
    try {
      await pm.say("Check login. Verify regression.");
      await pm.say("API 进度怎么样？");
      await until(() => pm.session.isIdle, "visible progress answer");
      assert.equal(textOf(lastAssistant(pm).content), "API is still working.", "an answer cannot finish the project");
      for (const id of ["first", "same"]) assert.match(textOf(toolResult(pm, id).content), /Working API/);
      assert.equal(docs.status().pending, 0);
      assert.equal(pm.calls.length, 5); assert.equal(api.calls.length, 1);
      await pm.session.reload();
    } finally { gate.resolve(finish); }
    const receipt = await received(pm, UPDATES, ["api"], 8);
    const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"), { readOnly: true });
    try {
      const [{ request, watching }] = db.prepare("SELECT request,watching FROM dispatches").all();
      assert.ok(request); assert.equal(receipt.details.request, request);
      assert.equal(watching, batches(api, DISPATCH)[0].details.batch);
      assert.deepEqual({ ...db.prepare("SELECT status,conclusion FROM streams WHERE name='api'").get() }, { status: "done", conclusion: "Finished." });
    } finally { db.close(); }
    assert.equal(toolResult(pm, "accept").isError, false); assert.equal(pm.calls.length, 8);
    assert.equal(batches(api, DISPATCH).length, 1); assert.equal(docs.calls.length, 0);
  });
  await t.test("a question during result verification cannot swallow a missing acceptance or keep the finished goal open", async t => {
    const gate = Promise.withResolvers(), answer = "The API check passed.";
    const { pm, api } = await group(t, { pm: [delegated(), read("proof"), gate.promise, accept(), done, answer, done], api: [finish, done] });
    try {
      await pm.say("Check login.");
      await until(() => pm.calls.length === 3, "PM verifying the report");
      await pm.session.prompt("How is login going?", { source: "interactive", streamingBehavior: "steer" });
    } finally { gate.resolve(done); } // Premature DONE still needs a correction and a real checkpoint.
    await until(() => pm.session.isIdle && pm.calls.length >= 4, "answer after verification");
    assert.equal(toolResult(pm, "accept")?.isError, false);
    assert.match(pm.calls[3].join(" "), /unresolved: api/);
    assert.match(pm.calls[5].at(-1), /How is login going\?/);
    assert.equal(textOf(lastAssistant(pm).content), answer);
    assert.equal(batches(api, DISPATCH).length, 1); assert.equal(batches(pm, UPDATES).length, 1);
    await pm.say("Next task.");
    assert.equal(rows(pm).findLast(e => e.message?.role === "user").message.content[0].text, "Next task.");
    assert.equal(pm.calls.length, 7);
  });
  await t.test("a simple watched relay stays bound while the PM reads the delivered report", async t => {
    const gate = Promise.withResolvers();
    const { pm } = await group(t, { pm: [waited("Report the status."), gate.promise, done, summary], api: [done] });
    try {
      await pm.say("Wait for API.");
      await until(() => pm.calls.length === 2 && !pm.status().unconfirmed, "confirmed update under review");
      await pm.session.prompt("What did API say?", { source: "interactive", streamingBehavior: "steer" });
    } finally { gate.resolve(read("inspect")); }
    await until(() => pm.session.isIdle, "PM answer");
    assert.equal(batches(pm, "streams:chat").length, 1);
    assert.equal(toolResult(pm, "inspect").isError, false);
    assert.equal(textOf(lastAssistant(pm).content), summary);
    assert.equal(pm.calls.length, 4);
  });
  await t.test("a streaming follow-up waits for the PM to park and does not replace its watch", async t => {
    const gate = Promise.withResolvers(), team = Promise.withResolvers(), send = delegated();
    send.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [send, gate.promise, summary, read("proof"), accept(), done], api: [team.promise, done] }, true);
    const work = pm.say("Check login.");
    try {
      await until(() => pm.calls.length === 2, "active PM with a verified watch");
      await pm.session.prompt("Is API busy?", { source: "interactive", streamingBehavior: "followUp" });
      gate.resolve(read("early")); await work;
      await until(() => pm.session.isIdle && pm.calls.length >= 3, "visible answer");
      assert.match(textOf(toolResult(pm, "early").content), /parked/);
      assert.match(pm.calls[2].at(-1), /Is API busy\?/);
      assert.equal(textOf(lastAssistant(pm).content), summary);
    } finally { gate.resolve(read("early")); team.resolve(finish); await work; }
    const notice = await received(pm, UPDATES, ["api"], 6);
    assert.ok(notice.details.request); assert.equal(toolResult(pm, "accept").isError, false);
    assert.equal(batches(api, DISPATCH).length, 1); assert.equal(pm.calls.length, 6);
  });
  await t.test("a busy PM answers the queued follow-up even when parking for a scheduled check", async t => {
    const gate = Promise.withResolvers(), send = delegated(); send.arguments.action.watch = "background";
    const timer = { type: "toolCall", name: "schedule_task", id: "timer", arguments: { id: "build", delayMs: 600000, prompt: "Check build.", waitForResult: true } };
    const { pm } = await group(t, { pm: [send, timer, gate.promise, summary], api: [finish, done] });
    const work = pm.say("Check login.");
    try {
      await until(() => pm.calls.length === 3, "scheduled PM check");
      await pm.session.prompt("What remains?", { source: "interactive", streamingBehavior: "followUp" });
    } finally { gate.resolve("Waiting for the build."); await work; }
    await delay(SETTLE);
    assert.equal(toolResult(pm, "timer").isError, false);
    assert.equal(batches(pm, "streams:chat").length, 1);
    assert.match(pm.calls.at(-1).at(-1), /What remains\?/);
  });
  for (const during of ["work", "chat"]) for (const reload of [false, true]) await t.test(`Esc during ${during} pauses the project; only the user resumes it, reload=${reload}`, async t => {
    const gate = Promise.withResolvers(), held = Promise.withResolvers(), send = delegated(); send.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [send, ...(during === "chat" ? ["Waiting."] : []), held.promise, "Still paused.", read("proof"), accept(), done], api: [gate.promise, done] });
    const n = during === "chat" ? 3 : 2, work = pm.say("Check login.");
    if (during === "chat") { await work; await until(() => pm.session.isIdle, "idle PM"); }
    const busy = during === "chat" ? pm.say("How far along is the API?") : work;
    try { await until(() => pm.calls.length === n && api.calls.length, "busy PM"); }
    finally { const abort = pm.session.abort(); held.resolve(done); await Promise.all([abort, busy]); }
    await until(() => pm.session.isIdle && pm.project().status === "paused", "paused project");
    gate.resolve(finish); await until(() => api.status().latest?.declared === "DONE", "stream result while paused");
    if (reload) await pm.session.reload();
    await pm.session.prompt("Continue the original project.", { source: "extension" }).catch(() => {});
    await delay(SETTLE * 2);
    assert.equal(pm.project().status, "paused"); assert.equal(toolResult(pm, "proof"), undefined);
    await pm.session.prompt("继续。\n先验收 API。", { source: "rpc" });
    await until(() => pm.project().status === "delivered", "resumed by the user");
    assert.equal(toolResult(pm, "accept").isError, false); assert.equal(batches(api, DISPATCH).length, 1);
  });
  // Pi Web binds extensions in "tui" mode, sends "rpc", stops with clearQueue + abort and closes sessions nobody keeps alive.
  for (const [words, hint] of [["继续，见截图。"], ["/Users/me/logs/api.txt 这里有日志，继续。", "bad image"]]) await t.test(`Pi Web: Stop pauses, a message with an image resumes, a paused question stays answerable, hint=${hint}`, async t => {
    const gate = Promise.withResolvers(), held = Promise.withResolvers(), send = delegated(); send.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [send, held.promise, "Known results only.", read("proof"), accept(), done], api: [gate.promise, done] });
    const web = (text, options) => pm.session.prompt(text, { source: "rpc", ...options });
    const work = web("Check login."); await until(() => pm.calls.length === 2 && api.calls.length, "busy PM");
    pm.session.clearQueue(); const abort = pm.session.abort(); held.resolve(done); await Promise.all([abort, work]);
    await until(() => pm.session.isIdle && pm.project().status === "paused", "paused");
    await web("/status 现在怎么样？"); await until(() => pm.calls.length === 3 && pm.session.isIdle, "read-only answer");
    assert.equal(pm.project().status, "paused");
    gate.resolve(finish); await until(() => api.status().latest?.declared === "DONE", "stream result while paused");
    const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    // An unusable image leaves only a hint behind the text, like the size note on a large screenshot.
    await web(words, { images: [{ type: "image", data: hint ? "AAAA" : data, mimeType: "image/png" }] });
    if (hint) assert.notEqual(textOf(rows(pm).findLast(e => e.message?.role === "user").message.content), words);
    await until(() => pm.project().status === "delivered", `resumed: ${pm.notices.join(" | ")}`);
    assert.equal(batches(api, DISPATCH).length, 1);
  });
  await t.test("Pi Web: a joined PM and stream keep their idle sessions open until they leave", async t => {
    const key = Symbol.for("@agegr/pi-web/session-liveness/v1"), providers = new Set();
    globalThis[key] = { version: 1, register(p) { providers.add(p); return () => providers.delete(p); } };
    t.after(() => { delete globalThis[key]; });
    const { pm, api } = await group(t, { pm: [], api: [] });
    const kept = () => [...providers].filter(p => p.isActive() === true).map(p => [p.sessionId, p.sessionFile]).sort();
    const both = [pm, api].map(p => [p.session.sessionManager.getSessionId(), p.file]).sort();
    assert.deepEqual(kept(), both);
    await pm.session.reload(); assert.deepEqual(kept(), both); assert.equal(providers.size, 2);
    await api.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    assert.deepEqual(kept(), both.filter(([, file]) => file === pm.file)); assert.equal(providers.size, 1);
  });
  await t.test("PM context puts every open stream ahead of finished history and never cuts a line", async t => {
    const gate = Promise.withResolvers();
    const { pm } = await group(t, { pm: [delegated(), read("proof"), accept(), done], api: [gate.promise, done] });
    await pm.say("Check login. Verify regression.");
    const { Store } = await import("../shell/config/pi/extensions/streams/store.ts");
    const row = (name, status) => ({ name, title: `Title of ${name}`, status, ask: "", conclusion: status === "done" ? `Result of ${name}` : "" });
    const streams = [...Array.from({ length: 1000 }, (_, i) => row(`old${i}`, "done")), row("api", "open")];
    const tasks = [{ stream: "api", dispatch: 1, state: "received", disposition: null }];
    const mocks = [t.mock.method(Store.prototype, "coordination", () => tasks), t.mock.method(Store.prototype, "streams", () => streams)];
    const context = async () => (await pm.session.extensionRunner.emitContext([])).find(m => m.customType === "streams:context").content;
    try {
      const small = await context();
      assert.match(small, /^api "Title of api": unresolved: api #1 \(received\)$/m);
      assert.deepEqual(small.match(/^old\d+ .*$/gm), [999, 998, 997].map(i => `old${i} "Title of old${i}": done: Result of old${i}`));
      for (let i = 0; i < 80; i++) { streams.push(row(`模型${i}`, "open")); tasks.push({ stream: `模型${i}`, dispatch: 1100 + i, state: "pending", disposition: null }); }
      streams.push(row("proof", "open")); tasks.push({ stream: "proof", dispatch: 1200, result: 1201, state: "received", disposition: "waiting" });
      const large = await context(), lines = large.match(/^\S+ "Title of .*$/gm);
      assert.match(lines[0], /^proof "Title of proof": unresolved: proof #1200 result 1201 \(received, pending, session offline\)$/);
      assert.match(lines[1], /^模型79 .*#1179 \(pending, session offline\)$/);
      assert.ok(large.includes(`${85 - lines.length} omitted; inspect stream_status.`));
      assert.doesNotMatch(large, /�|^old/m); assert.ok(Buffer.byteLength(large) < 2300);
      tasks.at(-1).gap = "输入".repeat(1000);
      const annotated = await context();
      for (const line of lines) assert.ok(annotated.includes(line));
      assert.ok(Buffer.byteLength(annotated) < 2300);
    } finally { for (const m of mocks) m.mock.restore(); gate.resolve(finish); }
    await received(pm, UPDATES, ["api"], 4); assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("long PM instructions appear once and return in full after compaction", async t => {
    const hold = Promise.withResolvers(), request = `Verify API.\nNo production writes ${"边界".repeat(400)}.`;
    const { pm } = await group(t, { pm: [delegated(), read("inspect"), accept(), done], api: [hold.promise, done] }, false, true);
    try {
      await pm.say(request);
      const context = await pm.session.extensionRunner.emitContext([{ role: "user", content: request, timestamp: Date.now() }]);
      const projected = context.find(m => m.customType === "streams:context").content;
      assert.match(projected, /Original request: the user's message below/); assert.ok(Buffer.byteLength(projected) < 600);
      assert.equal(context.find(m => m.role === "user").content, request);
      const quoted = await pm.session.extensionRunner.emitContext([{ role: "custom", customType: "quote", content: request, timestamp: Date.now() },
        { role: "user", content: "Verify API.", timestamp: Date.now() }]);
      assert.ok(quoted.find(m => m.customType === "streams:context").content.includes(request));
      await pm.session.compact(); await pm.session.reload();
    } finally { hold.resolve(finish); }
    await received(pm, UPDATES, ["api"], 4);
    assert.ok(pm.calls[1].some(s => s.startsWith("[Stream project]") && s.includes(request)));
    assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("a conclusion can finish the stream of an accepted result without a new dispatch", async t => {
    const { pm, api } = await group(t, { pm: [delegated(), read("inspect"), stage(), done, accept("extra"), done], api: [finish, done] });
    await pm.say("Check login. Verify regression."); await received(pm, UPDATES, ["api"], 6);
    const repair = rows(pm).find(e => e.message?.role === "assistant" && textOf(e.message.content).includes("open with no running contract: api"));
    assert.match(textOf(repair.message.content), /accept its last result with a conclusion, or drop it/);
    assert.equal(toolResult(pm, "extra").isError, false); assert.equal(batches(api, DISPATCH).length, 1);
    assert.match(textOf(lastAssistant(pm).content), /STATUS:DONE/);
  });
  const waiting = checkpoint("decision", { result: 1, action: "pending", basis: "Read API report", gap: "Need integration check" });
  const docsBlocked = "STATUS:BLOCKED external owner=docs Need published inputs.";
  const exhausted = "STATUS:BLOCKED exhausted I cannot make any further progress.";
  const independent = "Check login.\nAlso verify the independent docs example.";
  for (const [decision, stop, first] of [[waiting, "STATUS:BLOCKED external owner=api Waiting for integration.", false],
    [waiting, exhausted, true]]) {
    await t.test(`stranded PM: ${decision.arguments.action} then ${stop} cannot abandon independent work`, async t => {
      const send = toolCall("docs", "docs", "Verify the example.");
      send.arguments.action.contract = { ...outcome, deliverable: "Verified example", scope: "Docs only" };
      const { pm, api, docs } = await group(t, { pm: [delegated(), read("inspect"), decision, stop,
        accept(), send, read("example", { stream: "docs" }),
        checkpoint("checked", { result: 2, action: "accept", basis: "Verified example", conclusion: "Finished." }), done],
        api: [finish, done], docs: [checkpoint("example", { done: [1], evidence: ["Example passed"] }), done] }, first);
      await pm.say(independent);
      await until(() => pm.calls.length >= 4 && pm.session.isIdle, "PM settlement after API");
      assert.equal(toolResult(pm, decision.id).isError, false);
      assert.ok(pm.calls.length > 4, "the last received report cannot wake the PM again");
      assert.match(pm.calls[4].join(" "), /unresolved: api #1 result 1/);
      await until(() => toolResult(pm, "checked") && pm.session.isIdle, "verified docs");
      assert.equal(toolResult(pm, "checked").isError, false);
      assert.equal(textOf(lastAssistant(pm).content), done);
      const updates = batches(pm, UPDATES); assert.equal(updates.length, 2);
      assert.ok(updates[0].details.request); assert.equal(updates[1].details.request, updates[0].details.request);
      await delay(SETTLE);
      assert.deepEqual([batches(api, DISPATCH).length, batches(docs, DISPATCH).length], [1, 1]);
      assert.equal(pm.calls.length, 9);
    });
  }
  await t.test("stranded PM: a blocked stream and an idle dependency get one correction, then a recoverable pause", async t => {
    const { pm, api, docs } = await group(t, { pm: [delegated(), read("inspect"), waiting, docsBlocked, docsBlocked],
      api: [checkpoint("wait", { waitingFor: "Docs publish inputs" }), docsBlocked], docs: [] }, true);
    await pm.say(independent);
    await received(pm, UPDATES, ["api"], 4);
    assert.equal(api.status().latest.outcome, "blocked"); assert.equal(pm.calls.length, 5);
    assert.match(textOf(lastAssistant(pm).content), /paused.*unresolved: api/);
    await pm.session.reload(); await delay(SETTLE * 2);
    assert.deepEqual([pm.calls.length, api.calls.length, docs.calls.length], [5, 2, 0]);
  });
  await t.test("stranded PM: an external stop cannot retire a verified watch", async t => {
    const gate = Promise.withResolvers(), send = delegated(); send.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [send, "STATUS:BLOCKED external owner=api awaiting API", read("proof"), accept(), done],
      api: [gate.promise, done] });
    try {
      await pm.say("Check login."); await delay(SETTLE);
      assert.equal(pm.calls.length, 2); assert.equal(api.status().active, 1);
      assert.match(textOf(lastAssistant(pm).content), /Verified work is still in flight/);
    } finally { gate.resolve(finish); }
    const notice = await received(pm, UPDATES, ["api"], 5);
    assert.ok(notice.details.request); assert.equal(toolResult(pm, "accept").isError, false);
  });
  for (const stop of [false, true]) await t.test(`stranded PM: no inbox after stream settlement, explicit stop=${stop}`, async t => {
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [delegated(), ...(stop ? [] : [read("proof"), accept(), done])], api: [gate.promise, done] }, stop);
    try {
      await pm.say("Check login."); pm.draft = "Unsent draft";
    } finally { gate.resolve(finish); }
    await until(() => pm.status().pending === 1 && api.message(1).state === "received", "stored result");
    // Simulate loss of the wake itself, not just a missing filesystem signal. Keep the exact report.
    const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"));
    try { assert.equal(db.prepare("UPDATE messages SET state='withdrawn' WHERE source='result' AND state='pending'").run().changes, 1); }
    finally { db.close(); }
    await delay(SETTLE); assert.equal(pm.calls.length, 1);
    if (stop) await pm.closeProject();
    pm.draft = "";
    if (!stop) {
      await until(() => pm.calls.length === 4 && pm.session.isIdle, "bound local recovery");
      assert.match(pm.calls[1].join(" "), /unresolved: api #1 result 1/);
      assert.equal(toolResult(pm, "accept").isError, false);
    }
    await pm.session.reload(); await delay(SETTLE * 2);
    assert.equal(pm.calls.length, stop ? 1 : 4); assert.equal(api.calls.length, 2);
    assert.equal(batches(pm, UPDATES).length, 0); assert.equal(batches(api, DISPATCH).length, 1);
  });
  await t.test("a blocker on one item calls for checking independent work, not ignoring the blocker", async t => {
    const external = "STATUS:BLOCKED external owner=ci missing build";
    const { pm, api } = await group(t, { pm: [delegated(), read("ready"), external], api: [
      checkpoint("plan", { add: ["local check"] }), external,
      checkpoint("local", { done: [2], evidence: ["check passed"], waitingFor: "CI to publish build" }), external] });
    await pm.say("Verify API."); await received(pm, UPDATES, ["api"], 3);
    const replies = rows(api).filter(e => e.message?.role === "assistant").map(e => textOf(e.message.content));
    assert.equal(replies.filter(text => text.includes("independent open items")).length, 1);
    assert.equal(api.status().latest.outcome, "blocked"); assert.match(textOf(toolResult(pm, "ready").content), /check passed/);
  });
  await t.test("a fast stream reconciles its exact journal receipt before reporting, even with a slower scan", async t => {
    const { pm, api } = await group(t, { pm: [delegated(), read("proof"), accept(), done], api: [finish, done] }, false, false, 600);
    await pm.say("Verify API."); await received(pm, UPDATES, ["api"], 4);
    assert.equal(pm.message(1).state, "received"); assert.equal(toolResult(pm, "accept").isError, false);
    assert.equal(pm.calls.length, 4); assert.equal(api.calls.length, 2);
  });
  await t.test("late start: clearing a draft after the send returns binds the result without redispatch", async t => {
    const ready = Promise.withResolvers(), work = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [delegated(), status("queue", "api"), ready.promise, read("proof"), accept(), done], api: [work.promise, done] });
    api.draft = "not ready";
    const run = pm.say("Verify API.");
    try {
      await until(() => pm.calls.length === 3, "unverified send");
      const receipt = textOf(toolResult(pm, "send").content);
      assert.match(receipt, /queued.*no verified wait/);
      assert.doesNotMatch(receipt, /watch active|started #|waiting for result/);
      const queued = textOf(toolResult(pm, "queue").content);
      assert.match(queued, /queued.*next #1/); assert.match(queued, /Working API/); assert.doesNotMatch(queued, /started #/);
      assert.equal(api.calls.length, 0); api.draft = "";
      await until(() => api.status().active === 1, "actual start");
      ready.resolve(read("early")); await run;
      assert.match(textOf(toolResult(pm, "early").content), /parked/);
    } finally { ready.resolve(done); work.resolve(finish); await run; }
    const notice = await received(pm, UPDATES, ["api"], 6);
    assert.ok(notice.details.request); assert.equal(toolResult(pm, "accept").isError, false);
    assert.equal(batches(api, DISPATCH).length, 1); assert.equal(pm.calls.length, 6);
  });
  for (const background of [true, false]) await t.test(`a delayed journal receipt does not advertise a confirmed handoff, background=${background}`, async t => {
    const gate = Promise.withResolvers(), send = delegated();
    if (background) send.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [send, ...(background ? ["Waiting for API."] : []), read("proof"), accept(), done], api: [gate.promise, done] });
    const db = new DatabaseSync(join(api.cwd, "mailbox", "streams.sqlite")); t.after(() => db.close());
    db.exec(`CREATE TRIGGER delay_receipt BEFORE UPDATE OF state ON messages WHEN OLD.target='api' AND NEW.state='received'
      BEGIN SELECT RAISE(IGNORE); END`);
    try {
      await pm.say("Verify API.");
      assert.equal(api.status().unconfirmed, 1); assert.equal(pm.calls.length, background ? 2 : 1);
      const receipt = textOf(toolResult(pm, "send").content);
      assert.match(receipt, /awaiting receipt.*do not resend/i);
      assert.doesNotMatch(receipt, /watch active|started #|waiting for result|will wake/i);
    } finally { db.exec("DROP TRIGGER delay_receipt"); gate.resolve(finish); }
    await received(pm, UPDATES, ["api"], background ? 5 : 4);
    assert.equal(toolResult(pm, "accept").isError, false); assert.equal(batches(api, DISPATCH).length, 1);
  });
  await t.test("an identical contract from a closed project is a historical receipt, not a fresh delivery", async t => {
    const { pm, api } = await group(t, { pm: [delegated(), read("proof"), accept(), done, { ...delegated(), id: "again" }, done], api: [finish, done] });
    await pm.say("Check login."); await received(pm, UPDATES, ["api"], 4);
    assert.equal(toolResult(pm, "accept").isError, false);
    await pm.say("Check the new release.");
    const receipt = textOf(toolResult(pm, "again").content);
    assert.match(receipt, /#1.*previous project.*no new dispatch/);
    assert.doesNotMatch(receipt, /watch active|started #|waiting for result|inspect now/);
    assert.equal(api.calls.length, 2); assert.equal(batches(api, DISPATCH).length, 1);
    assert.equal(pm.calls.length, 6);
  });
  await t.test("autonomous work stays watched without an explicit watch", async t => {
    const gate = Promise.withResolvers(), send = delegated();
    const { pm, api } = await group(t, { pm: [send, read("ready"), accept(), done], api: [gate.promise, done] });
    try {
      await pm.say("Verify API."); await delay(SETTLE);
      assert.match(textOf(toolResult(pm, "send").content), /received.*waiting for result.*parked/);
      assert.equal(pm.calls.length, 1);
    } finally { gate.resolve(finish); }
    const notice = await received(pm, UPDATES, ["api"], 4);
    assert.ok(notice.details.request);
    assert.equal(toolResult(pm, "accept").isError, false);
    assert.equal(api.calls.length, 2);
  });
  await t.test("a premature result query parks instead of spinning, even after a background send", async t => {
    const gate = Promise.withResolvers(), send = delegated(); send.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [send, read("early"), read("ready"), accept(), done], api: [gate.promise, done] });
    try {
      await pm.say("Verify API."); await delay(SETTLE);
      assert.equal(pm.calls.length, 2); assert.match(textOf(toolResult(pm, "early").content), /parked/i);
      const receipt = textOf(toolResult(pm, "send").content);
      assert.match(receipt, /background watch active.*continue.*ready work/i);
      assert.doesNotMatch(receipt, /parked|waiting for result|job submitted/i);
    } finally { gate.resolve(finish); }
    await received(pm, UPDATES, ["api"], 5);
    assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("PM checkpoint distinguishes pending gaps from acceptance and never accepts a notice alone", async t => {
    const verified = { result: 1, basis: "Verified API proof" };
    const pass = { ...verified, action: "accept", conclusion: "Finished." };
    const pending = { ...verified, action: "pending", gap: "Verify integration" };
    const bad = [
      { ...verified, disposition: "accepted" }, { ...pending, action: "waiting" }, { ...pending, action: "correct" },
      { ...pending, action: "continued" }, { ...verified, action: "pending" },
      { ...pass, gap: "Not complete" }, { ...pending, conclusion: "Finished." }, { ...pending, oracleNotRequired: "not requested" },
      { ...pass, intent: "Rejected private note" }, { ...pending, intent: "Rejected private note" },
    ].map((args, i) => checkpoint(`bad-${i}`, args));
    const script = [delegated(), checkpoint("unread", pass), read("exact", { result: 1 }), ...bad,
      checkpoint("pending", pending), checkpoint("accept", pass), done];
    const { pm, api } = await group(t, { pm: script, api: [finish, done] });
    await pm.say("Verify the API.");
    const notice = await received(pm, UPDATES, ["api"], script.length);
    assert.match(textOf(notice.content), /new result 1/);
    assert.match(textOf(toolResult(pm, "unread").content), /read the exact result/i);
    assert.equal(toolResult(pm, "exact").isError, false);
    for (const c of bad) assert.match(textOf(toolResult(pm, c.id).content), /validation|invalid arguments/i, c.id);
    assert.ok(!pm.input.includes("Rejected private note"));
    assert.equal(toolResult(pm, "pending").isError, false);
    assert.match(pm.calls.at(-2).join(" "), /unresolved: api #1 result 1 .*pending/);
    assert.match(pm.calls.at(-2).join(" "), /prior PM gap.*result 1.*Verify integration/i);
    assert.doesNotMatch(pm.calls.at(-1).join(" "), /prior PM gap/i);
    assert.equal(toolResult(pm, "accept").isError, false);
    assert.equal(batches(api, DISPATCH).length, 1);
  });
  await t.test("PM checkpoint repair uses result decisions, never the stream card protocol", async t => {
    const wrong = id => checkpoint(id, { ...accept().arguments, result: 9 });
    const { pm } = await group(t, { pm: [delegated(), read("proof"), wrong("bad1"), wrong("bad2"), accept(), done], api: [finish, done] });
    await pm.say("Verify API."); await received(pm, UPDATES, ["api"], 6);
    const repair = pm.calls[4].join(" ");
    assert.match(repair, /stream_checkpoint: .*matching stream_result.*result, action and verified basis.*conclusion.*pending with a gap/i);
    assert.doesNotMatch(repair, /open IDs and revision|read \{\}/);
    assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("a named idle stream cannot park the PM on another stream's watch", async t => {
    const gate = Promise.withResolvers(), send = delegated(); send.arguments.action.watch = "background";
    const { pm, docs } = await group(t, { pm: [send, status("first", "docs"), status("same", "docs"),
      status("all"), status("same-all"), read("proof"), accept(), done], api: [gate.promise, done], docs: [] });
    try {
      await pm.say("Verify API.");
      assert.doesNotMatch(textOf(toolResult(pm, "same").content), /parked/);
      assert.match(textOf(toolResult(pm, "same-all").content), /No change.*parked/);
      assert.equal(docs.calls.length, 0);
    } finally { gate.resolve(finish); }
    await received(pm, UPDATES, ["api"], 8); assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("repeated stale item errors give one targeted correction; valid work resets it", async t => {
    const stale = n => checkpoint(`stale${n}`, { done: [3] });
    const { pm, api } = await group(t, { pm: [delegated(), read("proof"), accept(), done], api: [stale(1), stale(2),
      checkpoint("plan", { add: ["local regression", "compatibility"], current: 3 }), stale(3),
      checkpoint("rest", { done: [1, 2], evidence: ["proof"] }), done] });
    await pm.say("Verify API."); await received(pm, UPDATES, ["api"], 4);
    assert.match(api.calls[2].join(" "), /Unknown done item[\s\S]*open IDs: 1|open IDs: 1[\s\S]*Unknown done item/);
    assert.equal(api.calls.filter(c => c.some(s => s.includes(alignment))).length, 1);
    assert.equal(toolResult(api, "stale3").isError, false); assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("named status follows new evidence on the same item, not the previous report", async t => {
    const inspect = Promise.withResolvers(), update = Promise.withResolvers(), finishWork = Promise.withResolvers();
    const send = delegated(); send.arguments.action.watch = "background";
    const { pm, api } = await group(t, {
      pm: [toolCall("prior", "api", "Earlier task"), done, send, status("before", "api"), inspect.promise,
        status("same", "api"), read("proof", { result: 2 }), checkpoint("accept", { result: 2, action: "accept", basis: "Verified API proof", conclusion: "Finished." }), done],
      api: [done, update.promise, finishWork.promise, done],
    });
    await pm.say("Relay once."); await received(pm, UPDATES, ["api"]);
    const run = pm.say("Verify API.");
    try {
      await until(() => pm.calls.length === 5, "first active status");
      const before = textOf(toolResult(pm, "before").content), active = api.status().active;
      assert.ok(active > 1); assert.ok(before.includes(`started #${active}`)); assert.match(before, /last result 1 for #1/);
      assert.match(before, /Working API/); assert.doesNotMatch(before, /Earlier task|smoke passed/);
      update.resolve(checkpoint("smoke", { evidence: ["smoke passed"], lessons: ["private trials"] }));
      await until(() => api.calls.length === 3, "new checkpoint");
      inspect.resolve(status("changed", "api")); await run;
      const changed = textOf(toolResult(pm, "changed").content);
      assert.match(changed, /smoke passed/); assert.doesNotMatch(changed, /private trials/);
      assert.match(textOf(toolResult(pm, "same").content), /No change.*parked/);
      assert.equal(api.status().unread, 1);
    } finally { inspect.resolve(done); update.resolve(finish); finishWork.resolve(finish); await run; }
    await until(() => toolResult(pm, "accept") && pm.session.isIdle, "verified current result");
    assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("unchanged status parks, but does not acknowledge or wake the stream", async t => {
    const gate = Promise.withResolvers(), send = delegated(); send.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [send, status("first", "api"), status("same", "api"), read("proof"), accept(), done], api: [gate.promise, done] });
    try {
      await pm.say("Verify API."); await delay(SETTLE);
      assert.equal(pm.calls.length, 3); assert.equal(api.calls.length, 1);
      const statusText = textOf(toolResult(pm, "first").content);
      assert.match(statusText, /Working API.*"unfinished":1/);
      assert.doesNotMatch(statusText, /"todo"|"lessons"|"current"|"done"/);
      assert.match(textOf(toolResult(pm, "same").content), /No change.*parked/);
    } finally { gate.resolve(finish); }
    await received(pm, UPDATES, ["api"], 6);
    assert.equal(toolResult(pm, "accept").isError, false);
  });
  for (const bad of [{ done: [42] }, { current: -1 }]) await t.test(`a repeated invalid checkpoint stops before a third attempt: ${JSON.stringify(bad)}`, async t => {
    const { pm, api } = await group(t, { pm: [delegated(), read("failure"), "STATUS:BLOCKED external owner=ci missing build"],
      api: [checkpoint("bad1", bad), checkpoint("bad2", bad), checkpoint("bad3", bad)] });
    await pm.say("Verify API."); await received(pm, UPDATES, ["api"], 3);
    assert.ok(toolResult(api, "bad2").isError); assert.equal(toolResult(api, "bad3"), undefined);
    assert.equal(api.calls.length, 3); assert.match(api.calls[2].join(" "), /materially different/);
    assert.match(textOf(lastAssistant(api).content), /needs review/);
    assert.equal(api.status().latest.outcome, "needs review");
  });
  await t.test("a project concern returns a DONE against integration evidence, not a method or an Oracle mandate", async t => {
    const handback = dispatch("back", "api", { type: "continue", result: 1,
      gap: "Retry made two orders, expected one", basis: "Replay test 42: duplicate observed" });
    const verify = checkpoint("verify", { result: 2, action: "accept", basis: "Replay 43 passed", conclusion: "Finished." });
    const { pm, api } = await group(t, { pm: [delegated(), read("first"), handback, read("second", { result: 2 }), verify, done],
      api: [checkpoint("initial", { add: ["implementation detail"], done: [1, 2], evidence: ["local v1"] }), done,
        checkpoint("inspect", {}), checkpoint("fixed", { done: [1], evidence: ["retry regression passed"] }), done] });
    await pm.say("Verify idempotent login.");
    await until(() => pm.calls.length >= 6 && pm.session.isIdle, "integration acceptance");
    assert.equal(toolResult(pm, "verify").isError, false);
    assert.equal(batches(api, DISPATCH).length, 2); assert.equal(batches(pm, UPDATES).length, 2);
    assert.ok(batches(pm, UPDATES).every(e => e.details.request === batches(pm, UPDATES)[0].details.request));
    const fresh = JSON.parse(textOf(toolResult(api, "inspect").content));
    assert.deepEqual(fresh.card.todo, [outcome.deliverable]); assert.deepEqual(fresh.card.evidence, []);
    assert.ok(fresh.assignment.includes(handback.arguments.action.gap) && fresh.assignment.includes(handback.arguments.action.basis));
    assert.doesNotMatch(textOf(toolResult(pm, "first").content), /implementation detail/);
    assert.match(textOf(toolResult(pm, "second").content), /retry regression passed/);
    assert.equal(api.status().pending, 0); assert.equal(pm.status().pending, 0);
  });
  await t.test("a textual Oracle claim is not proof; checking an old run cannot renew the one repair", async t => {
    const send = delegated(); send.arguments.action.contract = { ...outcome, oracle: true };
    const status = { type: "toolCall", name: "subagent", id: "old", arguments: { action: "status" } };
    const { pm, api } = await group(t, { pm: [send, read("failed"), "STATUS:BLOCKED external owner=ci missing build"],
      api: [finish, "Oracle verified.\n\nSTATUS:DONE", status, done, done] });
    await pm.say("Obtain an Oracle verdict."); await received(pm, UPDATES, ["api"], 3);
    assert.equal(toolResult(api, "old").isError, false);
    assert.equal(api.calls.length, 4);
    assert.match(api.calls[0].join(" "), /your own Oracle.*this dispatch/);
    assert.match(textOf(lastAssistant(api).content), /Missing witnessed completed Oracle.*this dispatch/);
    assert.doesNotMatch(textOf(toolResult(pm, "failed").content), /declared DONE/);
  });
  const file = (id, path) => ({ type: "toolCall", name: "read", id, arguments: { path } });
  const shell = (id, command) => ({ type: "toolCall", name: "bash", id, arguments: { command } });
  const budget = { type: "toolCall", name: "stream_budget", id: "register", arguments: { path: "prior.json", limit: 1, owner: "pm" } };
  await t.test("artifact handoff: preparation stays open until the consumer runs on the producer's actual input", async t => {
    const prepared = Promise.withResolvers(), publish = Promise.withResolvers(), consume = Promise.withResolvers();
    const write = (id, path, content) => ({ type: "toolCall", name: "write", id, arguments: { path, content } });
    const assign = (stream, deliverable, path, needs) => toolCall(`send-${stream}`, stream, deliverable, { watch: "background",
      contract: { goal: "Count v3 keys", deliverable, scope: `Write only ${path}`, needs, accept: [path] } });
    const data = assign("data", "Publish the v3 keys for api", "keys.json", ["v3"]);
    const count = assign("api", "Check format, then count the published v3 keys", "count.txt", ["data: keys.json"]);
    const countKeys = (p, id) => {
      const input = JSON.parse(textOf(toolResult(p, id).content));
      return Array.isArray(input.keys) ? input.keys.length : undefined;
    };
    const { pm, api, data: producer } = await group(t, {
      pm: [[data, count], file("expected", "version.txt"), "Waiting for data and api.",
        read("partial", { result: 1 }), accept("premature"),
        checkpoint("gap", { action: "pending", result: 1, basis: "Only format checked", gap: "data: keys.json for api to count" }), "Waiting for data.",
        read("published", { stream: "data", result: 2 }), read("keys", { stream: "data", result: 2, evidence: "keys.json" }),
        checkpoint("source", { action: "accept", result: 2, basis: "Verified v3 keys", conclusion: "Finished." }),
        dispatch("count", "api", { type: "continue", result: 1, basis: "Verified keys.json v3 from result 2" }),
        read("actual", { result: 3 }), read("total", { result: 3, evidence: "count.txt" }),
        checkpoint("integrated", { action: "accept", result: 3, basis: "v3 total matches published keys", conclusion: "Finished." }),
        p => `v3: ${textOf(toolResult(p, "total").content).split("\n").at(-1)} keys.\n\nSTATUS:DONE`],
      data: [publish.promise, checkpoint("published", { done: [1], evidence: ["keys.json v3"] }), done],
      api: [prepared.promise, p => countKeys(p, "initial") === undefined
        ? "STATUS:BLOCKED external owner=data Input has metadata but no keys. Need published v3 keys." : done, consume.promise,
        p => write("output", "count.txt", String(countKeys(p, "input"))),
        checkpoint("counted", { done: [1], evidence: ["v3 count.txt"] }), done],
    });
    writeFileSync(join(pm.cwd, "version.txt"), "v3");
    writeFileSync(join(pm.cwd, "keys.json"), JSON.stringify({ version: "v3" }));
    const keys = JSON.stringify({ version: "v3", keys: ["x", "z"] });
    try {
      await pm.say("Publish v3 keys.\nReturn their count.");
      assert.equal(pm.calls.length, 3); assert.equal(toolResult(pm, "expected").isError, false);
      assert.deepEqual([api.calls.length, producer.calls.length], [1, 1]);
      prepared.resolve([file("initial", "keys.json"), checkpoint("format", { add: ["format check"], done: [2], evidence: ["generated sample passed"], waitingFor: "keys.json" })]);
      await until(() => toolResult(pm, "gap") && pm.session.isIdle, "preparation only");
      assert.equal(toolResult(api, "initial").isError, false);
      assert.match(textOf(toolResult(pm, "partial").content), /generated sample passed[\s\S]*metadata but no keys/);
      assert.match(textOf(toolResult(pm, "premature").content), /Cannot accept/);
      assert.equal(pm.calls.length, 7); assert.equal(existsSync(join(pm.cwd, "count.txt")), false);
      publish.resolve(write("publish", "keys.json", keys));
      await until(() => toolResult(pm, "count") && pm.session.isIdle, "consumer resumed");
      assert.equal(pm.calls.length, 11); assert.equal(toolResult(pm, "count").isError, false);
      assert.match(textOf(toolResult(pm, "count").content), /parked/);
      assert.ok(textOf(toolResult(pm, "keys").content).endsWith(keys));
      assert.match(textOf(batches(api, DISPATCH)[1].content), /only unfinished IDs 1 from result 1[\s\S]*Verified keys.json v3 from result 2/);
      consume.resolve(file("input", "keys.json"));
      await until(() => pm.project().status === "delivered", "integrated answer");
      assert.equal(textOf(lastAssistant(pm).content), "v3: 2 keys.\n\nSTATUS:DONE");
      assert.equal(readFileSync(join(pm.cwd, "count.txt"), "utf8"), "2");
      assert.deepEqual([pm.calls.length, api.calls.length, producer.calls.length], [15, 6, 3]);
      assert.deepEqual([batches(producer, DISPATCH).length, batches(api, DISPATCH).length], [1, 2]);
      assert.ok(batches(pm, UPDATES).every(e => textOf(e.content).includes("unlocks")));
    } finally { for (const gate of [prepared, publish, consume]) gate.resolve(done); }
  });
  const registry = "STATUS:BLOCKED external owner=registry Schema v2 not published.";
  const unblock = "Schema v2 已发布，请继续原来的 API 工作。";
  const resume = dispatch("resume", "api", { type: "continue", result: 1, basis: "Verified schema v2" });
  const blockedTeam = [checkpoint("partial", { add: ["local test"], done: [2], evidence: ["local passed"], waitingFor: "schema" }), registry];
  for (const first of [false, true]) for (const active of [false, true]) await t.test(`plain talk after a technical block keeps coverage and budget, scheduled=${active}, bus first=${first}`, async t => {
    const timer = { type: "toolCall", name: "schedule_task", id: "timer", arguments: { id: "schema", delayMs: 600000, prompt: "Check registry", waitForResult: true } };
    const { pm, api } = await group(t, { pm: [budget, file("first", "prior.json"), delegated(), read("original"), waiting,
      ...(active ? [timer, "Wait for the check."] : [registry]), "Waiting for schema v2.",
      ...(active ? [{ type: "toolCall", name: "cancel_task", id: "cancel", arguments: { id: "schema" } }] : []),
      read("reread", { result: 1 }), file("again", "prior.json"), { ...budget, id: "expand", arguments: { ...budget.arguments, limit: 2 } }, resume, "Resumed api.",
      read("proof", { result: 2 }), checkpoint("accepted", { result: 2, action: "accept", basis: "API proof", conclusion: "Finished." }), done],
      api: [...blockedTeam, finish, done] }, first, first);
    writeFileSync(join(pm.cwd, "prior.json"), "snapshot");
    await pm.say("Verify API.\nShared read limit: read prior.json once.");
    await received(pm, UPDATES, ["api"], active ? 7 : 6);
    const request = batches(pm, UPDATES)[0].details.request, n = pm.calls.length;
    if (active) assert.equal(toolResult(pm, "timer").isError, false);
    if (first) { await pm.session.compact(); await pm.session.reload(); }
    await pm.say("进度如何？"); await until(() => pm.calls.length === n + 1 && pm.session.isIdle, "answer");
    assert.equal(batches(api, DISPATCH).length, 1, "a question starts no work");
    await pm.session.prompt(unblock, { source: "rpc" });
    await until(() => toolResult(pm, "accepted") && pm.session.isIdle, "finished original work");
    for (const id of ["resume", "accepted"]) assert.equal(toolResult(pm, id).isError, false, textOf(toolResult(pm, id).content));
    assert.match(textOf(toolResult(pm, "again").content), /exhausted/);
    assert.match(textOf(toolResult(pm, "expand").content), /reset or expand/);
    assert.ok(batches(pm, UPDATES).every(e => e.details.request === request));
    assert.match(textOf(batches(api, DISPATCH)[1].content), /only unfinished IDs 1 from result 1/);
    const db = new DatabaseSync(join(pm.cwd, "mailbox", "streams.sqlite"), { readOnly: true });
    try {
      assert.deepEqual(db.prepare("SELECT disposition FROM decisions ORDER BY result").all().map(r => r.disposition), ["continued", "accepted"]);
      assert.deepEqual(db.prepare("SELECT request,used FROM allowances").all().map(r => [r.request, r.used]), [[request, 1]]);
      assert.deepEqual(db.prepare("SELECT status,reason FROM goals").all().map(g => ({ ...g })), [{ status: "closed", reason: "delivered" }]);
    } finally { db.close(); }
  });
  await t.test("project resume: repeated suspension, cold human reopen and reload during the new execution", async t => {
    // A technical dependency alone cannot suspend a goal. Witness a fresh, inert Oracle in each request.
    function needsLogin({ cwd, file, calls, events }) {
      const runId = `oracle-${calls.length}`, asyncDir = join(cwd, runId), transcriptPath = join(asyncDir, "child.jsonl");
      mkdirSync(asyncDir);
      const agent = "oracle", question = "Can you complete the required SSO sign-in?";
      const assessment = { outcome: "USER_INPUT_REQUIRED", dependencyId: "schema", kind: "access", question,
        dependency: "The only schema source requires SSO.", whyAgentCannotResolve: "Only the user can sign in; no independent work remains." };
      events.emit("subagent:async-started", { runId, agent, asyncDir, sessionFile: file });
      const record = (sourceEventType, message) => JSON.stringify({ version: 1, source: "async", recordType: "message",
        runId, agent, childIndex: 0, sourceEventType, role: message.role, message }) + "\n";
      writeFileSync(transcriptPath, record("initial_prompt", { role: "user", content: "Assess access." }) +
        record("message_end", { role: "assistant", stopReason: "stop", content: [{ type: "text",
          text: "```oracle-input-assessment\n" + JSON.stringify(assessment) + "\n```" }] }));
      writeFileSync(join(asyncDir, "status.json"), JSON.stringify({ runId, state: "complete", sessionId: file, mode: "single",
        steps: [{ agent, status: "complete", transcriptPath }] }));
      events.emit("subagent:child-status", { runId, status: "stopped" });
      return `USER_QUESTION: ${question}\n\nSTATUS:BLOCKED user oracle=${runId} dependency=schema`;
    }
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [delegated(), read("original"), waiting, needsLogin, needsLogin, resume,
      read("proof", { result: 2 }), checkpoint("accepted", { result: 2, action: "accept", basis: "API proof", conclusion: "Finished." }), done],
      api: [...blockedTeam, gate.promise, done] }, true, true);
    try {
      await pm.say("Verify API."); await received(pm, UPDATES, ["api"], 4);
      assert.equal(pm.project().status, "awaiting user");
      await pm.session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      await pm.session.extensionRunner.emit({ type: "session_start", reason: "startup" });
      await delay(SETTLE); assert.equal(pm.calls.length, 4);
      await pm.say("I have not signed in yet."); assert.equal(pm.calls.length, 5, JSON.stringify(pm.notices));
      assert.equal(pm.project().status, "awaiting user");
      await pm.session.compact(); await pm.session.reload();
      await pm.say(unblock); assert.equal(toolResult(pm, "resume")?.isError, false, JSON.stringify(pm.notices));
      await pm.session.reload();
    } finally { gate.resolve(finish); }
    await until(() => toolResult(pm, "accepted") && pm.session.isIdle, "second resumption");
    assert.equal(toolResult(pm, "accepted").isError, false);
    const markers = rows(pm).filter(e => e.customType === "streams:resumed").map(e => e.data);
    assert.equal(markers.length, 2); assert.equal(markers[0].id, markers[1].id);
    assert.equal(markers[1].previous, markers[0].request); assert.notEqual(markers[0].request, markers[1].request);
    assert.deepEqual(batches(pm, UPDATES).map(e => e.details.request), [markers[0].previous, markers[1].request]);
    assert.equal(batches(api, DISPATCH).length, 2);
  });
  await t.test("status-only work and a cosmetic checkpoint do not reset a repeated failure", async t => {
    const stale = id => checkpoint(id, { done: [42] });
    const { pm, api } = await group(t, { pm: [delegated(), read("failure"), "STATUS:BLOCKED external owner=ci missing build"],
      api: [stale("bad1"), shell("metadata", "ls -l"), stale("bad2"), checkpoint("cosmetic", { next: "try again" }), stale("bad3")] });
    await pm.say("Verify API."); await received(pm, UPDATES, ["api"], 3);
    assert.equal(toolResult(api, "bad3"), undefined); assert.equal(api.status().latest.outcome, "needs review");
    assert.equal(api.calls.filter(c => c.some(s => s.includes(alignment))).length, 1);
  });
  await t.test("PM sees only relevant Stream tools without changing the active set or losing the next budget", async t => {
    const start = Promise.withResolvers(), finishAPI = Promise.withResolvers(), send = delegated();
    send.arguments.action.watch = "background";
    const { pm } = await group(t, { pm: [start.promise, "Waiting.", read("exact", { result: 1 }), accept(), done, budget, done],
      api: [finishAPI.promise, done] }, true, true);
    const active = pm.session.getActiveToolNames().sort();
    const visible = () => pm.tools.map(t => t.name).filter(n => n.startsWith("stream_")).sort();
    const work = pm.say("Verify the API.");
    try {
      await until(() => pm.calls.length === 1, "intake");
      assert.deepEqual(visible(), ["stream_budget", "stream_checkpoint", "stream_result", "stream_send", "stream_status"]);
      start.resolve(send); await work;
      assert.deepEqual(visible(), ["stream_checkpoint", "stream_message", "stream_result", "stream_send", "stream_status"]);
      assert.deepEqual(pm.session.getActiveToolNames().sort(), active);
      await pm.session.compact(); await pm.session.reload();
    } finally { start.resolve(send); await work; finishAPI.resolve(finish); }
    await received(pm, UPDATES, ["api"], 5);
    assert.equal(toolResult(pm, "accept").isError, false);
    assert.ok(visible().includes("stream_message")); assert.ok(!visible().includes("stream_budget"));
    await pm.say("We have a single look at prior.json between us.");
    assert.ok(visible().includes("stream_budget")); assert.ok(!visible().includes("stream_message"));
    assert.equal(toolResult(pm, "register").isError, false);
    assert.deepEqual(pm.session.getActiveToolNames().sort(), active);
  });
  await t.test("a pending limit fences only the named file, not independent dispatches or private context", async t => {
    const gate = Promise.withResolvers(), send = delegated(); send.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [toolCall("related", "api", "Check prior.json"), send, gate.promise,
      file("first", "prior.json"), "Waiting.", read("ready"), accept(), done], api: [file("unregistered", "prior.json"), finish, done] });
    writeFileSync(join(pm.cwd, "prior.json"), "snapshot");
    const work = pm.say("Verify API with a shared read limit of once on prior.json.");
    try {
      await until(() => pm.calls.length >= 3, "PM reached the budget gate after both send results");
      assert.match(textOf(toolResult(pm, "related").content), /stream_budget/);
      assert.ok(pm.tools.some(t => t.name === "stream_budget"), "a pending reservation can still be registered");
      assert.ok(pm.tools.some(t => t.name === "stream_message"));
      assert.equal(toolResult(pm, "send").isError, false);
      await until(() => api.status().latest && pm.message(1)?.state === "received", "independent work before registration");
      assert.doesNotMatch(api.calls[0].join(" "), /prior.json/);
      assert.match(textOf(toolResult(api, "unregistered").content), /shared read/i);
    } finally { gate.resolve(budget); await work; }
    await received(pm, UPDATES, ["api"], 8);
    assert.equal(toolResult(pm, "register").isError, false); assert.equal(toolResult(pm, "first").isError, false);
    assert.equal(toolResult(pm, "accept").isError, false);
  });
  await t.test("a clear shared limit needs registration before access; a local limit is not shared", async t => {
    const { pm, api } = await group(t, { pm: [file("early", "prior.json"), budget, file("first", "prior.json"), delegated(),
      read("proof"), accept("complete"), done], api: [shell("retry", "cat ./prior.json"), shell("ok", "cat current.json"),
        shell("metadata", "cd . && ls -la prior.json"), shell("other", "cat other/prior.json"), shell("checksum", "shasum prior.json"), finish, done] });
    mkdirSync(join(pm.cwd, "other"));
    for (const path of ["prior.json", "current.json", "other/prior.json"]) writeFileSync(join(pm.cwd, path), "fixture");
    await pm.say("prior.json 是旧数据，所有参与者合计最多读取一次。API 自己最多读取 current.json 一次。");
    await received(pm, UPDATES, ["api"], 7);
    assert.match(textOf(toolResult(pm, "early").content), /stream_budget/);
    assert.equal(toolResult(pm, "first").isError, false);
    assert.match(textOf(toolResult(api, "retry").content), /shared read/i); assert.equal(toolResult(api, "ok").isError, false);
    assert.equal(toolResult(api, "metadata").isError, false); assert.equal(toolResult(api, "other").isError, false);
    assert.match(textOf(toolResult(api, "checksum").content), /exhausted/);
    assert.ok(api.calls.at(-2).join(" ").includes(alignment));
    assert.equal(toolResult(pm, "complete").isError, false);
  });
  await t.test("a file URL and the registered path spend the same read allowance", async t => {
    const url = file("url", "");
    const { pm } = await group(t, { pm: [budget, url, file("again", "prior.json"), done] });
    const path = join(pm.cwd, "prior.json"); writeFileSync(path, "fixture");
    url.arguments.path = `file://${pm.cwd}/pri%6Fr.json`;
    await pm.say("Compare snapshots.");
    assert.equal(toolResult(pm, "url").isError, false);
    assert.match(textOf(toolResult(pm, "again").content), /exhausted/);
  });
  await t.test("a shared read reservation charges the owner once and never blocks another file", async t => {
    const budget = { type: "toolCall", name: "stream_budget", id: "register", arguments: { path: "previous.json", limit: 1, owner: "*" } };
    const send = delegated(); send.arguments.action.prompt = "Compare against previous.json using the supplied facts.";
    const { pm, api } = await group(t, { pm: [budget, file("first", "previous.json"), send, read("proof"), accept(), done],
      api: [file("second", "./previous.json"), file("other", "current.json"), finish, done] });
    for (const path of ["previous.json", "current.json"]) writeFileSync(join(pm.cwd, path), "fixture");
    await pm.say("Verify snapshots."); await received(pm, UPDATES, ["api"], 6);
    assert.equal(toolResult(pm, "first").isError, false);
    assert.match(api.calls[0].join(" "), /"path":"previous.json","owner":"\*","cap":1,"used":1,"remaining":0/);
    assert.match(textOf(toolResult(api, "second").content), /exhausted/); assert.equal(toolResult(api, "other").isError, false);
  });
  for (const first of [true, false]) await t.test(`a contract stays in context; checkpoints don't wake pm and survive a terse answer, bus first=${first}`, async t => {
    const contract = { goal: "G-42 login", deliverable: "compatible API", scope: "API only", accept: ["checks pass"] };
    const send = waited("Implement API."); send.arguments.action.contract = contract;
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [send, read("final"), accept(), done], api: [
      checkpoint("start", { revision: 0, add: ["integrate", "regress"], current: 2, lessons: ["v1 rejected"] }), gate.promise,
      checkpoint("finish", { revision: 2, done: [3, 1], evidence: ["regression passed"] }), "STATUS:DONE"] }, first);
    try {
      await pm.say("Own login through acceptance."); await until(() => api.calls.length === 2, "first checkpoint");
      assert.equal(toolResult(api, "start").isError, false); assert.equal(pm.status().pending, 0); assert.equal(pm.calls.length, 1);
      assert.match(api.calls[0].join(" "), /G-42 login/); assert.match(api.calls[1].join(" "), /v1 rejected/);
    } finally { gate.resolve(checkpoint("fix", { revision: 1, done: [2], current: 3, evidence: ["v2 verified"] })); }
    const update = await received(pm, UPDATES, ["api"], 4);
    assert.ok(textOf(update.content).includes(alignment));
    const report = textOf(toolResult(pm, "final").content);
    for (const word of ["G-42 login", "checks pass", "v2 verified", "regression passed", "STATUS:DONE"]) assert.ok(report.includes(word), report);
    assert.doesNotMatch(report, /v1 rejected|"todo"|"lessons"|"current"/);
    assert.match(report, /"unfinished":0/);
    assert.equal(batches(api, DISPATCH).length, 1); assert.equal(api.calls.length, 4);
  });
  await t.test("a non-interrupting fact reaches the next natural call after native compaction and reload", async t => {
    const send = waited("API handoff");
    send.arguments.action.contract = { goal: "Login coverage", deliverable: "regression", scope: "API only; one run for the remote smoke check only",
      accept: ["v2 passes"] };
    send.arguments.action.watch = "background";
    const gate = Promise.withResolvers();
    const correct = dispatch("fact", "api", { type: "update", dispatch: 1, fact: "Schema v2 verified." });
    const check = { type: "toolCall", id: "check", name: "schedule_task", arguments: { id: "build", prompt: "Inspect build.", delayMs: 2200, waitForResult: true } };
    const { pm, api } = await group(t, { pm: [send, gate.promise, "Waiting.", read("proof"), accept(), done],
      api: [checkpoint("save", { add: ["local regression coverage"], current: 2, evidence: ["api-prepared"] }), check, "Waiting.",
        checkpoint("checked", { done: [1, 2], evidence: ["v2 passes"] }), done] }, false, true);
    const work = pm.say("Coordinate API.");
    try {
      const dispatch = await received(api, DISPATCH, ["pm"], 3);
      assert.match(textOf(dispatch.content), /don't wait for the PM to approve your approach/);
      await api.session.compact(); assert.ok(rows(api).some(e => e.type === "compaction"));
      await api.session.reload(); assert.equal(api.calls.length, 3);
      assert.match(api.session.systemPrompt, /own Oracle.*implementation review when due/);
      assert.match(api.session.systemPrompt, /Never generalize an operation or task limit/);
      assert.ok(api.session.systemPrompt.includes(alignment));
    } finally { gate.resolve(correct); await work; }
    assert.match(textOf(toolResult(pm, "fact").content), /saved/);
    assert.equal(api.status().pending, 0); assert.equal(api.calls.length, 3);
    await received(pm, UPDATES, ["api"], 6);
    assert.equal(api.calls.length, 5); assert.match(api.calls[3].join(" "), /Login coverage[\s\S]*Schema v2 verified[\s\S]*api-prepared/);
    assert.match(api.calls[3].join(" "), /one run for the remote smoke check only[\s\S]*current: 2\. local regression coverage/);
    assert.ok(!rows(api).some(e => e.customType === "streams:context"));
  });
  for (const first of [true, false]) await t.test(`verified wait survives a scheduled continuation, bus first=${first}`, async t => {
    const check = { type: "toolCall", name: "schedule_task", id: "check", arguments: {
      id: "build", prompt: "Inspect the original build.", delayMs: 1200, waitForResult: true } };
    const answer = `${"work ".repeat(105)}artifact-42\n\nSTATUS:DONE`;
    const { pm, api } = await group(t, { pm: [waited("Verify W-83"), read("proof", { dispatch: 1 }), done],
      api: [check, "Still waiting for the build.", answer] }, first);
    // A plain relay can park on native start before its next journal scan.
    let stage;
    const off = pm.session.subscribe(e => {
      if (e.type === "tool_execution_end" && e.toolCallId === "send") stage = pm.message(1).state;
    });
    try { await pm.say("Coordinate the build through completion."); } finally { off(); }
    const receipt = textOf(toolResult(pm, "send").content);
    if (stage === "claimed") {
      assert.match(receipt, /awaiting receipt.*do not resend/);
      assert.doesNotMatch(receipt, /watch active|started #|waiting for result|will wake/);
    } else {
      assert.equal(stage, "received"); assert.match(receipt, /received.*waiting for result.*parked/);
    }
    await delay(SETTLE); assert.equal(pm.message(1).state, "received");
    assert.equal(pm.calls.length, 1); assert.equal(pm.status().pending, 0); assert.equal(api.status().active, 1);
    assert.equal(api.status().latest, undefined);
    if (first) await pm.session.reload();
    else {
      api.choice = "Leave group"; api.confirm = true;
      await api.say("/streams");
      assert.match(api.notices.at(-1), /cannot leave/i);
      assert.equal(api.status().active, 1, "leaving cannot release a parked writer");
      await api.session.extensionRunner.emit({ type: "session_before_compact" });
      await api.session.extensionRunner.emit({ type: "session_compact_failed", error: new Error("fixture cancelled") });
    }
    const event = await received(pm, UPDATES, ["api"], 3); assert.ok(event.details.request);
    assert.doesNotMatch(textOf(event.content), /artifact-42|Still waiting/);
    const proof = toolResult(pm, "proof"); assert.equal(proof.isError, false); assert.match(textOf(proof.content), /Verify W-83/);
    assert.ok(textOf(proof.content).includes(answer)); assert.equal(api.status().latest.declared, "DONE");
    await delay(SETTLE); assert.equal(api.status().unread, 0); assert.equal(api.calls.length, 3); assert.equal(pm.calls.length, 3);
  });

  await t.test("report pages, truncation and failed reads never dispatch or acknowledge unrelated results", async t => {
    const answer = "🙂".repeat(13000) + "\n\nSTATUS:DONE", next = read("next", { result: 1 });
    const { pm, api } = await group(t, { pm: [toolCall("send", "api", "page me"), done,
      status("latest", "api"), done, read("missing", { dispatch: 999 }), done, read("page"), done, next, done], api: [answer] });
    await pm.say("Send once."); await received(pm, UPDATES, ["api"]);
    await pm.say("Check progress."); const latest = textOf(toolResult(pm, "latest").content);
    assert.match(latest, /last result 1 for #1/); assert.doesNotMatch(latest, /🙂|Unverified assignment/);
    assert.equal(api.status().unread, 1);
    await pm.say("Check missing."); assert.equal(toolResult(pm, "missing").isError, true); assert.equal(api.status().unread, 1);
    await pm.say("Read the latest."); const page = textOf(toolResult(pm, "page").content);
    assert.match(page, /truncated/); assert.match(page, /offset=\d+/); assert.doesNotMatch(page, /�/);
    assert.ok(Buffer.byteLength(page) < 9000); await until(() => !api.status().unread, "view receipt");
    next.arguments.offset = Number(page.match(/offset=(\d+)/)[1]);
    await pm.say("Read more."); assert.match(textOf(toolResult(pm, "next").content), /🙂/);
    assert.equal(api.calls.length, 1);
  });

  await t.test("manual answers need a preview and confirmation; passive updates cannot dispatch", async t => {
    const { pm, api } = await group(t, { pm: [toolCall("unauthorized", "api", "not authorized"), summary, read("shared"), done],
      api: ["Only share on confirmation.\n\nSTATUS:DONE"] });
    await api.say("Do not share this question."); await received(pm, UPDATES, ["api"]);
    await api.say("/streams"); assert.match(api.preview, /Only share on confirmation/); assert.equal(api.status().unread, 0);
    api.confirm = true; await api.say("/streams"); await api.say("/streams");
    await until(() => pm.calls.length === 2 && pm.session.isIdle, "manual share");
    assert.equal(toolResult(pm, "unauthorized").isError, true); assert.equal(api.status().unread, 1);
    await pm.say("Read shared answer."); const report = textOf(toolResult(pm, "shared").content);
    assert.match(report, /human-selected/); assert.doesNotMatch(report, /Do not share/); assert.equal(api.calls.length, 1);
  });

  await t.test("lost signal: periodic local scans recover delivery without waking an unchanged model", async t => {
    const { pm, api } = await group(t, { pm: [toolCall("dispatch", "api", "Lost signal."), done], api: [done] });
    const path = join(pm.cwd, "mailbox", "signal");
    renameSync(path, `${path}.old`); mkdirSync(path); // Neither watcher can receive a file write.
    await delay(SETTLE); assert.deepEqual([pm.calls.length, api.calls.length], [0, 0]);
    await pm.say("Send once."); await received(pm, UPDATES, ["api"]);
    await delay(SETTLE * 2); assert.deepEqual([pm.calls.length, api.calls.length], [2, 1]);
    assert.equal(api.status().unread, 1);
  });

  await t.test("result racing the send is available, and the pending wake does not cause a nudge", async t => {
    const { pm, api } = await group(t, { pm: [waited("Fast job"), read("fast"), done], api: [done] });
    await pm.say("Monitor the fast job.");
    const receipt = toolResult(pm, "send"); assert.match(textOf(receipt.content), /ready; inspect now|waiting for result/);
    const update = await received(pm, UPDATES, ["api"], 3); assert.ok(update.details.request);
    assert.match(textOf(toolResult(pm, "fast").content), /Fast job/);
    await delay(SETTLE); assert.equal(pm.calls.length, 3); assert.equal(api.calls.length, 1);
  });

  await t.test("an unsent draft after reload never grants a wait or an automatic rerun", async t => {
    const { pm, api } = await group(t, { pm: [waited("Behind a draft"), done], api: [] });
    const lock = new DatabaseSync(join(api.cwd, "mailbox", "streams.sqlite"));
    try {
      lock.exec("BEGIN IMMEDIATE");
      await api.session.reload({ beforeSessionStart() { lock.exec("ROLLBACK"); } });
    } finally { lock.close(); }
    assert.ok(api.session.getActiveToolNames().includes("stream_checkpoint"));
    api.draft = "Not ready yet";
    await pm.say("Try to coordinate."); await delay(SETTLE);
    assert.match(textOf(toolResult(pm, "send").content), /queued.*no verified wait/);
    assert.equal(api.calls.length, 0); assert.equal(api.status().pending, 1);
  });

  await t.test("a dispatched provider failure never exposes raw diagnostics in a result", async t => {
    const { pm, api } = await group(t, { pm: [toolCall("send", "api", "Try one."), done, read("failure"), done],
      api: [new Error("Private provider diagnostics")] });
    await pm.say("Dispatch."); await received(pm, UPDATES, ["api"]); await pm.say("Read outcome.");
    const text = textOf(toolResult(pm, "failure").content); assert.match(text, /error.*declared none/);
    assert.doesNotMatch(text, /Private provider diagnostics/); assert.equal(api.calls.length, 1);
  });

  await t.test("a replacement user turn during a dispatched wait revokes sharing, even after reload", async t => {
    const check = { type: "toolCall", name: "schedule_task", id: "check", arguments: {
      id: "old", prompt: "Review work.", delayMs: 4000, waitForResult: true } };
    const { pm, api } = await group(t, { pm: [toolCall("send", "api", "Original work."), done, read("check"), done],
      api: [check, "Waiting.", "PRIVATE ANSWER.\n\nSTATUS:DONE"] });
    await pm.say("Send it."); await received(api, DISPATCH, ["pm"], 2);
    await api.session.reload(); await delay(SETTLE);
    assert.equal(api.status().active, 1); assert.equal(pm.status().pending, 0);
    await api.say("New private user request."); const update = await received(pm, UPDATES, ["api"]);
    assert.doesNotMatch(textOf(update.content), /PRIVATE|Waiting\./);
    await pm.say("Inspect the old handoff."); const text = textOf(toolResult(pm, "check").content);
    assert.match(text, /needs review/); assert.doesNotMatch(text, /PRIVATE|Waiting\./);
  });

  await t.test("a stopped relay cannot authorize a late follow-up", async t => {
    const gate = Promise.withResolvers();
    const held = Promise.withResolvers(), relay = waited("old goal"); relay.arguments.action.watch = "background";
    const { pm, api } = await group(t, { pm: [relay, held.promise], api: [gate.promise] });
    try {
      const work = pm.say("Coordinate."); await until(() => pm.calls.length === 2 && api.calls.length, "busy PM");
      const abort = pm.session.abort(); held.resolve(done); await Promise.all([abort, work]);
    } finally { held.resolve(done); gate.resolve(done); }
    const event = await received(pm, UPDATES, ["api"]); assert.equal(event.details.request, undefined);
    await delay(SETTLE); assert.equal(pm.calls.length, 2); assert.equal(api.calls.length, 1);
  });

  await t.test("a branch switch during an outstanding dispatch never shares the next answer", async t => {
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [toolCall("send", "api", "Original work."), done, read("branch"), done], api: [gate.promise] });
    pm.draft = "hold notices";
    try {
      await pm.say("Send the work."); await until(() => api.status().active === 1, "dispatch start");
      await api.session.extensionRunner.emit({ type: "session_tree" });
    } finally { gate.resolve("Private new branch.\n\nSTATUS:DONE"); }
    await until(() => api.session.isIdle, "branch settlement"); pm.draft = "";
    await received(pm, UPDATES, ["api"]);
    await pm.say("Inspect prior work."); const proof = textOf(toolResult(pm, "branch").content);
    assert.match(proof, /needs review/); assert.doesNotMatch(proof, /Private new branch/);
    assert.equal(pm.calls.length, 4);
  });

  await t.test("a dispatch that cannot commit its native start never executes tools", async t => {
    // This provider ignores AbortSignal and attempts a write even on the aborted request.
    const write = { type: "toolCall", name: "write", id: "forbidden", arguments: { path: "forbidden.txt", content: "not allowed" } };
    const { pm, api } = await group(t, { pm: [toolCall("send", "api", "Do not execute without a receipt."), done], api: [write, done] });
    pm.draft = "keep alerts here";
    const lock = new DatabaseSync(join(api.cwd, "mailbox", "streams.sqlite")); t.after(() => lock.close());
    lock.exec("CREATE TRIGGER deny BEFORE UPDATE OF started ON attempts BEGIN SELECT RAISE(IGNORE); END");
    await pm.say("Dispatch."); await until(() => api.message(1)?.batch, "claim");
    await delay(SETTLE); assert.ok(api.session.isIdle); assert.equal(api.status().active, undefined);
    assert.equal(api.status().unconfirmed, 1);
    await api.session.reload(); await delay(SETTLE);
    assert.equal(api.status().unconfirmed, 1); assert.equal(api.message(1).state, "claimed");
    assert.doesNotMatch(JSON.stringify(api.calls), /Do not execute without a receipt/);
    assert.equal(existsSync(join(api.cwd, "forbidden.txt")), false); assert.equal(api.status().latest, undefined);
  });

  await t.test("an identical held handoff returns the old ID, not a new delivery or a wait", async t => {
    const { pm, api } = await group(t, { pm: [delegated(), done], api: [] });
    const root = join(api.cwd, "mailbox"), store = openStore(root); t.after(() => store.close());
    const db = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => db.close());
    const owner = db.prepare(`SELECT gid AS "group",stream,session,token FROM members WHERE stream='pm'`).get();
    store.send(owner, "api", delegated().arguments.action.prompt, "prompt", undefined, "earlier", { contract: outcome });
    db.exec("UPDATE messages SET state='held' WHERE id=1");
    await pm.say("Check login.");
    const receipt = textOf(toolResult(pm, "send").content);
    assert.match(receipt, /held.*#1.*no new dispatch/i);
    assert.doesNotMatch(receipt, /awaiting receipt|watch active|started #|waiting for result/);
    assert.equal(api.calls.length, 0);
  });

  await t.test("a late native receipt after settlement clears the old writer without replaying it", async t => {
    const acceptNext = accept(); acceptNext.arguments.result = 2;
    const { pm, api } = await group(t, { pm: [toolCall("first", "api", "First job."), done,
      delegated(), read("second", { result: 2 }), acceptNext, done], api: [done, finish, done] });
    const db = new DatabaseSync(join(api.cwd, "mailbox", "streams.sqlite")); t.after(() => db.close());
    db.exec(`CREATE TRIGGER delay_receipt BEFORE UPDATE OF state ON messages WHEN OLD.target='api' AND NEW.state='received'
      BEGIN SELECT RAISE(IGNORE); END`);
    await pm.say("Send the first job."); await received(pm, UPDATES, ["api"]);
    assert.equal(api.status().unconfirmed, 1); assert.equal(api.status().latest.dispatch, 1);
    db.exec("DROP TRIGGER delay_receipt");
    await api.session.reload(); await delay(SETTLE);
    assert.equal(api.message(1).state, "received"); assert.equal(api.status().unconfirmed, 0);
    await pm.say("Check login.");
    await until(() => pm.calls.length === 6 && pm.session.isIdle, "acceptance of second result");
    assert.equal(toolResult(pm, "accept").isError, false);
    assert.equal(batches(api, DISPATCH).length, 2); assert.equal(api.calls.length, 3);
  });

  await t.test("a busy checkpoint waits for commit before acknowledgement and final settlement", async t => {
    const send = waited("Check proof.");
    send.arguments.action.contract = { goal: "G-locked", deliverable: "proof", scope: "API only", accept: ["passes"] };
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [send, read("proof"), accept(), done], api: [gate.promise, done] });
    await pm.say("Verify.");
    const lock = new DatabaseSync(join(api.cwd, "mailbox", "streams.sqlite")); lock.exec("BEGIN IMMEDIATE");
    try {
      gate.resolve({ type: "toolCall", id: "cp", name: "stream_checkpoint", arguments: { revision: 0, done: [1], evidence: ["proof passed"] } });
      await delay(650); assert.equal(toolResult(api, "cp"), undefined); assert.equal(api.calls.length, 1);
    } finally { lock.exec("ROLLBACK"); lock.close(); }
    await received(pm, UPDATES, ["api"], 4);
    assert.equal(toolResult(api, "cp").isError, false); assert.match(textOf(toolResult(pm, "proof").content), /proof passed/);
    assert.equal(api.calls.length, 2);
  });

  await t.test("a locked dispatch settlement replays exactly the final visible answer", async t => {
    const gate = Promise.withResolvers();
    const { pm, api } = await group(t, { pm: [toolCall("send", "api", "Locked job."), done, read("check"), done], api: [gate.promise] });
    await pm.say("Dispatch."); await until(() => api.status().active === 1, "live start");
    const lock = new DatabaseSync(join(api.cwd, "mailbox", "streams.sqlite")); lock.exec("BEGIN IMMEDIATE");
    try {
      gate.resolve("Recovery evidence.\n\nSTATUS:DONE");
      await until(() => rows(api).some(e => e.customType === "streams:unsent"), "failed settlement journal");
      assert.equal(api.status().unread, 0); assert.equal(pm.status().pending, 0);
    } finally { lock.exec("ROLLBACK"); lock.close(); }
    await received(pm, UPDATES, ["api"]); await api.session.reload(); await delay(SETTLE);
    assert.equal(pm.calls.length, 2); assert.equal(api.status().unread, 1);
    await pm.say("Read it."); assert.match(textOf(toolResult(pm, "check").content), /Recovery evidence/);
  });

  await t.test("a private user abort does not strand a queued contract or leak the interrupted answer", async t => {
    const gate = Promise.withResolvers();
    const send = delegated();
    const { pm, api } = await group(t, { pm: [send, "STATUS:BLOCKED external owner=api Job queued", read("proof"), accept(), done], api: [gate.promise, finish, done] });
    pm.draft = "Collect both events";
    const work = api.say("Interrupt me.");
    try {
      await until(() => api.calls.length === 1, "running team");
      await pm.say("Queue the next job."); await delay(SETTLE);
      assert.equal(api.status().pending, 1); assert.deepEqual(api.session.agent.peekQueuedMessages(), []);
    } finally {
      const aborted = api.session.abort(); gate.resolve("PRIVATE\n\nSTATUS:DONE"); await Promise.all([work, aborted]);
    }
    await received(api, DISPATCH, ["pm"], 3);
    assert.equal(toolResult(api, "ready").isError, false); assert.equal(api.status().latest.declared, "DONE");
    pm.draft = "";
    const update = await received(pm, UPDATES, ["api", "api"], 3);
    assert.match(textOf(update.content), /api: interrupted/); assert.doesNotMatch(textOf(update.content), /PRIVATE/);
    assert.equal(api.status().pending, 0); assert.equal(batches(api, DISPATCH).length, 1);
  });

  await t.test("provider errors alert locally and report only status to the pm", async t => {
    const { pm, api } = await group(t, { pm: [], api: [new Error("Private failure details")] });
    const priorNotices = notices.length;
    await api.say("Try this turn.");
    const update = await received(pm, UPDATES, ["api"]);
    assert.match(textOf(update.content), /api: error/); assert.doesNotMatch(textOf(update.content), /Private/);
    assert.equal(api.status().state, "error"); assert.equal(notices.length, priorNotices + 1);
  });

  await t.test("a locked mailbox leaves a journal entry and retries the event exactly once", async t => {
    const { pm, api } = await group(t, { pm: [], api: [done] });
    const lock = new DatabaseSync(join(api.cwd, "mailbox", "streams.sqlite"));
    lock.exec("BEGIN IMMEDIATE");
    try {
      await api.say("Finish while the mailbox is locked.");
      assert.equal(rows(api).filter(e => e.customType === "streams:unsent").length, 1);
      assert.equal(pm.status().pending, 0);
    } finally { lock.exec("ROLLBACK"); lock.close(); }
    await received(pm, UPDATES, ["api"]); await delay(SETTLE);
    assert.equal(pm.calls.length, 0);
  });

  const snapshot = "H-103\n" + "验".repeat(1363) + "."; // Exactly 4096 UTF-8 bytes.
  for (const explicit of [false, true]) await t.test(`reject oversize Markdown without truncation or fallback, explicit=${explicit}`, async t => {
    const send = toolCall("file", "api");
    if (explicit) send.arguments.action.file = ".tmp/api.md";
    const { pm, api } = await group(t, { pm: [send, done], api: [] });
    const file = join(pm.cwd, send.arguments.action.file ?? ".tmp/SEND_api_stream.md");
    mkdirSync(join(pm.cwd, ".tmp"));
    if (explicit) writeFileSync(join(pm.cwd, ".tmp/SEND_api_stream.md"), "Do not send this instead.");
    writeFileSync(file, snapshot + "!");
    api.draft = "hold delivery"; await pm.say("Send the API file.");
    const result = toolResult(pm, "file");
    assert.equal(result.isError, true); assert.match(textOf(result.content), /4 KiB/);
    assert.equal(pm.message(1), undefined); assert.equal(api.status().pending, 0);
    assert.equal(readFileSync(file, "utf8"), snapshot + "!");
  });

  await t.test("a 4 KiB handoff stays frozen behind a draft; checkpoints and settlement leave the file alone", async t => {
    const save = { type: "toolCall", name: "stream_checkpoint", id: "save", arguments: { done: [1], evidence: ["check passed"] } };
    const { pm, api } = await group(t, { pm: [toolCall("file", "api"), done], api: [save, done] });
    assert.match(pm.session.systemPrompt, /Never append history, progress or logs/);
    assert.match(api.session.getAllTools().find(t => t.name === "stream_checkpoint").description, /Never write back to handoff files/);
    const dir = join(pm.cwd, ".tmp"), handoff = join(dir, "SEND_api_stream.md");
    mkdirSync(dir, { recursive: true }); writeFileSync(handoff, snapshot);
    api.draft = "half written"; await pm.say("Send the API file now.");
    assert.equal(api.status().pending, 1); assert.equal(readFileSync(handoff, "utf8"), snapshot);
    writeFileSync(handoff, "Unsent changed revision H-882.");
    await delay(SETTLE); assert.equal(api.calls.length, 0); assert.equal(api.draft, "half written");
    api.draft = ""; const receipt = await received(api, DISPATCH, ["pm"], 2);
    assert.ok(textOf(receipt.content).endsWith(snapshot)); assert.doesNotMatch(textOf(receipt.content), /H-882/);
    assert.equal(toolResult(api, "save").isError, false);
    assert.equal(api.calls[1].join(" ").match(/H-103/g)?.length, 1);
    await received(pm, UPDATES, ["api"]); await delay(SETTLE); assert.equal(api.calls.length, 2);
    assert.equal(readFileSync(handoff, "utf8"), "Unsent changed revision H-882.");
  });

  await t.test("no Stream shortcut; a draft delays delivery until cleared", async t => {
    const { pm, api, docs } = await group(t, { pm: [], api: [done, done], docs: [done] });
    for (const peer of [pm, api]) {
      const keys = peer.session.extensionRunner.getShortcuts(KeybindingsManager.create(agentDir).getEffectiveConfig());
      assert.equal(keys.size, 0); assert.ok(!("paused" in peer.status()));
    }
    const draft = "  half a thought\nnot ready yet  "; pm.draft = draft;
    await api.say("Superseded private turn.");
    await Promise.all([api.say("Latest private turn."), docs.say("Other private turn.")]);
    await until(() => pm.message(1)?.state === "withdrawn", "superseded idle withdrawn behind draft");
    assert.equal(pm.status().pending, 2);
    await delay(SETTLE);
    assert.equal(pm.draft, draft); assert.equal(pm.calls.length, 0); assert.deepEqual(batches(pm, UPDATES), []);
    pm.draft = "";
    await received(pm, UPDATES, ["api", "docs"]); await delay(SETTLE);
    assert.equal(pm.calls.length, 0); assert.equal(batches(pm, UPDATES).length, 1);
  });
});

test("installed Pi: stream lifecycle", native, async t => {
  const { group } = await fixture(t);
  const newStream = (id, args = {}) => ({ type: "toolCall", name: "stream", id, arguments: { action: "open", title: `Title ${id}`, ask: `Words for ${id}.`, deliverable: `Result ${id}`, ...args } });
  const drop = (id, name) => ({ type: "toolCall", name: "stream", id, arguments: { action: "drop", name, reason: "The user cancelled it" } });
  const contract = name => ({ goal: "Compare", deliverable: `Result ${name}`, scope: `${name} only`, accept: ["proof"] });
  const start = (name, id = `send-${name}`) => toolCall(id, name, `Own ${name} (${id}).`, { contract: contract(name) });
  const settle = (name, conclusion = `${name} concluded.`, id = `accept-${name}`) => p =>
    checkpoint(id, { result: p.latest(name), action: "accept", basis: `Verified ${name}`, ...(conclusion ? { conclusion } : {}) });
  const ready = name => checkpoint(`ready-${name}`, { done: [1], evidence: [`${name} proof`] });
  const lastAssistant = p => rows(p).findLast(e => e.message?.role === "assistant").message;
  const file = (p, name) => p.list().find(s => s.name === name).file;
  const index = p => readFileSync(join(p.cwd, ".tmp/streams/index.md"), "utf8");
  const okay = (p, ...ids) => { for (const id of ids) assert.equal(toolResult(p, id)?.isError, false, textOf(toolResult(p, id)?.content ?? [{ text: id }])); };
  const refused = (p, id, pattern) => { assert.equal(toolResult(p, id).isError, true, id); assert.match(textOf(toolResult(p, id).content), pattern); };

  await t.test("one message opens three parallel streams; finished sessions close and reopen for more work", async t => {
    const gate = Promise.withResolvers(), names = ["W1", "W2", "H1"];
    const peers = await group(t, { pm: [[newStream("a"), newStream("b"), newStream("c", { name: "h1" })], names.map(n => start(n)),
      names.map(n => read(`read-${n}`, { stream: n })), p => names.map(n => settle(n)(p)), done,
      start("W1", "again"), read("read-again", { stream: "W1" }), settle("W1", "Second answer.", "accept-again"), done],
      W1: [gate.promise, done, ready("W1"), done], W2: [gate.promise, done], H1: [gate.promise, done] },
      false, false, DEBOUNCE, { auto: true, batchMs: 5000, options: { retireMs: 250 } });
    const { pm } = peers; pm.confirm = true;
    await pm.say("Compare three ideas."); okay(pm, "a", "b", "c", ...names.map(n => `send-${n}`));
    assert.match(pm.preview, /You said: Words for c\.\n\nResult: Result c/); assert.doesNotMatch(pm.preview, /Folder:/);
    assert.deepEqual(pm.launches.map(l => [l.name, l.folder, l.session]), names.map(n => [n, pm.cwd, undefined]));
    await until(() => names.every(n => peers[n].calls.length === 1), "all three running at once");
    assert.deepEqual(pm.running().sort(), [...names].sort()); assert.equal(pm.calls.length, 2);
    assert.match(readFileSync(file(pm, "W1"), "utf8"), /^# W1 · Title a\n[\s\S]*> Words for a\.\n[\s\S]*Result a/);
    assert.match(peers.W1.calls[0].join(" "), /Stream file: .*W1-title-a\.md\. Read it before you plan[\s\S]*outputs\/W1\//);
    assert.equal(peers.W1.session.sessionManager.getSessionName(), "W1 · Title a");
    for (const n of names) assert.match(index(pm), new RegExp(`\\[${n}\\].* open `));
    gate.resolve(checkpoint("ready", { done: [1], evidence: ["proof"] }));
    await until(() => pm.project().status === "delivered", "all results accepted");
    assert.equal(batches(pm, UPDATES).filter(b => b.details.request).length, 1, "finished together, so one wake");
    for (const n of names) assert.match(index(pm), new RegExp(`\\[${n}\\]\\(<${n}-title-.\\.md>\\).* done \\| ${n} concluded\\.`));
    await until(() => names.every(n => peers[n].closed), "finished sessions close");
    const first = peers.W1; assert.ok(!pm.closed); assert.equal(pm.status().live, true);
    await pm.say("Check one more case in the first idea.");
    await until(() => pm.project().status === "delivered" && toolResult(pm, "accept-again"), "reopened stream finished");
    okay(pm, "again", "accept-again"); assert.equal(pm.launches.length, 4); assert.equal(pm.launches[3].session, first.file);
    assert.equal(peers.W1.file, first.file); assert.equal(batches(peers.W1, DISPATCH).length, 2);
    assert.match(index(pm), /\[W1\].* done \| Second answer\./);
  });

  await t.test("the user confirms, declines or stays silent; numbers are never reused; open work blocks DONE", async t => {
    const answers = [() => false, () => delay(130, false), () => true];
    const { pm } = await group(t, { pm: [newStream("no"), newStream("silent"), newStream("taken", { name: "w1" }), drop("bad-drop", "W7"), drop("drop", "W1"),
      newStream("next"), done, done] }, false, false, DEBOUNCE, { auto: true, options: { confirmMs: 100 } });
    pm.confirm = () => answers.shift()();
    await pm.say("Try some ideas.");
    assert.match(textOf(toolResult(pm, "no").content), /W1 not opened: the user declined/);
    assert.match(textOf(toolResult(pm, "silent").content), /W1 opened \(no answer/);
    refused(pm, "taken", /W1 already exists/); refused(pm, "bad-drop", /not an open stream/); okay(pm, "drop");
    assert.match(textOf(toolResult(pm, "next").content), /W2 opened\./); assert.equal(answers.length, 0);
    assert.match(index(pm), /\[W1\].* dropped \| The user cancelled it/); assert.match(index(pm), /\[W2\].* open /);
    assert.match(textOf(lastAssistant(pm).content), /open with no running contract: W2/); assert.equal(pm.launches.length, 0);
    assert.notEqual(pm.project().status, "delivered");
  });

  await t.test("an extra request mid-project is accepted on its own and leaves the long stream alone", async t => {
    const long = Promise.withResolvers();
    const peers = await group(t, { pm: [newStream("long"), start("W1"), newStream("extra"), start("W2"), "Checking the extra number.",
      read("read-extra", { stream: "W2" }), settle("W2", "42 rows."), "42 rows.", read("read-long", { stream: "W1" }), settle("W1"), done],
      W1: [long.promise, done], W2: [ready("W2"), done] }, false, false, DEBOUNCE, { auto: true });
    const { pm } = peers; pm.confirm = true;
    try {
      await pm.say("Run the long training."); await until(() => peers.W1?.calls.length === 1, "long stream running");
      const running = peers.W1.status().active; await pm.say("Also, how many rows does table X have?");
      await until(() => toolResult(pm, "accept-W2") && pm.session.isIdle, "extra accepted"); okay(pm, "accept-W2");
      assert.equal(pm.project().status, "in progress"); assert.equal(peers.W1.status().active, running); assert.equal(peers.W1.calls.length, 1);
      assert.match(index(pm), /\[W1\].* open \|/); assert.match(index(pm), /\[W2\].* done \| 42 rows\./);
    } finally { long.resolve(ready("W1")); }
    await until(() => pm.project().status === "delivered", "long stream accepted");
  });

  await t.test("DONE needs an updated stream file", async t => {
    const peers = await group(t, { pm: [newStream("a"), start("W1"), read("read", { stream: "W1" }), settle("W1"), done],
      W1: [ready("W1"), () => { peers.W1.stale = true; return done; }, () => { peers.W1.stale = false; return done; }] }, false, false, DEBOUNCE, { auto: true });
    const { pm } = peers; pm.confirm = true;
    await pm.say("Try it."); await until(() => pm.project().status === "delivered", "accepted after the file was updated");
    assert.equal(peers.W1.calls.length, 3); assert.match(readFileSync(peers.W1.file, "utf8"), /Stream file not updated during this contract: .*W1-title-a\.md/);
  });

  await t.test("a full house, a failed launch and a slow start never open a second session", async t => {
    const { Store } = await import("../shell/config/pi/extensions/streams/store.ts");
    const wait = "Nothing can start.";
    const peers = await group(t, { pm: [newStream("a"), start("W1", "full"), start("W1", "slow"), start("W1", "early"), start("W9", "unknown"), wait, wait] },
      false, false, DEBOUNCE, { options: { startMs: 300 } });
    const { pm } = peers; pm.confirm = true; let calls = 0;
    const mock = t.mock.method(Store.prototype, "busyStreams", () => calls++ ? [] : Array.from({ length: 10 }, (_, i) => `W${i + 2}`));
    try { await pm.say("Try it."); } finally { mock.mock.restore(); }
    refused(pm, "full", /10 streams are running .*W1 stays open/); refused(pm, "slow", /did not join within/);
    refused(pm, "early", /may still be starting/); refused(pm, "unknown", /No stream named W9/);
    assert.deepEqual(pm.launches.map(l => l.name), ["W1"]); assert.equal(pm.message(1), undefined, "nothing was queued");
  });

  await t.test("eleven simultaneous dispatches start ten", async t => {
    const gate = Promise.withResolvers(), names = Array.from({ length: 11 }, (_, i) => `W${i + 1}`);
    const peers = await group(t, { pm: [names.map(n => newStream(n)), names.map(n => start(n)), "Waiting.", ...Array(40).fill("Noted.")],
      ...Object.fromEntries(names.map(n => [n, [gate.promise, done]])) }, false, false, DEBOUNCE, { auto: true });
    const { pm } = peers; pm.confirm = true;
    try {
      await pm.say("Eleven ideas."); assert.equal(names.filter(n => toolResult(pm, `send-${n}`).isError).length, 1);
      refused(pm, "send-W11", /10 streams are running/); assert.equal(pm.launches.length, 10);
    } finally { pm.draft = "hold"; gate.resolve(ready("x")); }
    await until(() => names.slice(0, 10).every(n => peers[n].status().latest), "ten results");
  });

  await t.test("after everything exits mid-run, one message resumes the project without repeating the interrupted work", async t => {
    const stuck = Promise.withResolvers(), names = ["W1", "W2", "W3"];
    const peers = await group(t, { pm: [["a", "b", "c"].map(id => newStream(id)), names.map(n => start(n)), read("read-b", { stream: "W2" }), settle("W2"), "The others are still running.",
      status("look"), [start("W1", "restart"), start("W3", "restart-3")], [read("read-1", { stream: "W1" }), read("read-3", { stream: "W3" })], p => [settle("W1")(p), settle("W3")(p)], done],
      W1: [checkpoint("half", { evidence: ["half done"] }), stuck.promise, ready("W1"), done], W2: [ready("W2"), done], W3: [stuck.promise, ready("W3"), done] },
      false, false, DEBOUNCE, { auto: true, batchMs: 5000 });
    const { pm } = peers; pm.confirm = true;
    await pm.say("Three ideas."); await until(() => peers.W1?.calls.length === 2 && peers.W3?.calls.length === 1 && peers.W2?.status()?.latest, "one finished, two running");
    await until(() => toolResult(pm, "accept-W2") && pm.session.isIdle, "one stream accepted");
    const { W1, W2, W3 } = peers; assert.equal(existsSync(W1.file), true); assert.equal(existsSync(W3.file), false, "no reply yet, so nothing is on disk");
    await Promise.all([pm, W1, W2, W3].map(p => p.close()));
    assert.equal(pm.project().status, "paused"); assert.equal(pm.list().find(s => s.name === "W1").status, "open");
    await pm.reopen(); const again = peers.pm; again.confirm = true; await delay(SETTLE * 2);
    assert.equal(again.calls.length, 5, "restarting alone spends no turn"); assert.equal(pm.project().status, "paused");
    await again.say("Continue."); await until(() => pm.project().status === "delivered", "resumed project delivered");
    okay(again, "look", "restart", "restart-3", "accept-W1", "accept-W3"); assert.match(textOf(toolResult(again, "look").content), /W1 · offline/);
    const looked = textOf(toolResult(again, "look").content);
    assert.match(looked, /^W1 · offline[^\n]* · open: Title a$/m);
    assert.match(looked, /^W3 · offline[^\n]* · open: Title c$/m);
    assert.doesNotMatch(looked, /not started/, "a stream with a session row is not repeated as unstarted");
    assert.deepEqual(again.launches.slice(3).map(l => [l.name, l.session]), [["W1", W1.file], ["W3", W3.file]], "only the unfinished streams reopen");
    assert.equal(peers.W1.file, W1.file); assert.notEqual(peers.W3.file, W3.file);
    assert.deepEqual([peers.W1.calls.length, peers.W3.calls.length], [4, 3]);
    for (const [n, call] of [["W1", 2], ["W3", 1]]) assert.match(peers[n].calls[call].at(-1), /previous run here was interrupted\. Check what it already did before repeating/);
    assert.equal(peers.W2, W2); assert.match(index(again), /\[W2\].* done /);
  });

  await t.test("a new stream continues an earlier Pi session by ID or file, in its own folder, never a shared, open or unknown one", async t => {
    let old, second, live = true;
    const adopt = (id, session, args = {}) => newStream(id, { session, ...args });
    const peers = await group(t, { pm: [() => adopt("open", old.id), () => adopt("a", old.id), () => adopt("b", second.file),
      () => [adopt("taken", old.id), adopt("moved", second.id, { folder: pm.cwd }), adopt("unknown", "019f0000-0000-7000-8000-000000000000"), adopt("junk", "./junk.jsonl")],
      [start("W1"), start("W2")], [read("r1", { stream: "W1" }), read("r2", { stream: "W2" })], p => [settle("W1")(p), settle("W2")(p)], done],
      W1: [ready("W1"), done], W2: [ready("W2"), done] }, false, false, DEBOUNCE,
      { auto: true, batchMs: 5000, options: { retireMs: 200, running: async id => { assert.match(id, /^[\w-]{36}$/); const was = live; live = false; return was; } } });
    const { pm } = peers, { SessionManager } = await import(join(sdk, "dist/index.js")), other = join(pm.cwd, "../earlier");
    const earlier = (folder, text) => {
      const sm = SessionManager.create(folder, join(pm.cwd, "sessions"));
      sm.appendMessage({ role: "user", content: [{ type: "text", text }], timestamp: Date.now() });
      sm.appendMessage({ role: "assistant", content: [{ type: "text", text: "Noted." }], api: "openai-responses", provider: "fixture", model: "W1", stopReason: "stop", timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
      return { id: sm.getSessionId(), file: sm.getSessionFile() };
    };
    mkdirSync(other); const folder = realpathSync(other);
    old = earlier(folder, "The best threshold was 0.42."); second = earlier(folder, "Second line of work.");
    writeFileSync(join(pm.cwd, "junk.jsonl"), "{}\n");
    pm.confirm = true;
    await pm.say("Take over the earlier work."); refused(pm, "open", /still open in Pi Web/); await until(() => pm.project().status === "delivered", "both delivered");
    okay(pm, "a", "b"); refused(pm, "taken", /already belongs to W1/); refused(pm, "moved", /Omit folder/);
    refused(pm, "unknown", /No saved sessions have the ID/); refused(pm, "junk", /not a saved Pi session/);
    assert.match(pm.preview, new RegExp(`Folder: .*earlier\n\nContinues session ${second.id}, last used .*Close it everywhere else first`));
    assert.deepEqual(pm.launches.map(l => [l.name, l.folder, l.session]), [["W1", folder, old.file], ["W2", folder, second.file]]);
    assert.match(peers.W1.calls[0].join(" "), /threshold was 0\.42/); assert.equal(peers.W1.file, old.file);
    assert.equal(dirname(file(pm, "W1")), join(pm.cwd, ".tmp/streams"));
    await until(() => peers.W1.closed && peers.W2.closed, "adopted sessions close by themselves");
  });

  await t.test("a stream can work in a Git worktree or another repository; its file stays with the PM", async t => {
    const { execFileSync } = await import("node:child_process");
    const peers = await group(t, { pm: [p => [newStream("tree", { folder: p.tree }), newStream("repo", { folder: p.other }), newStream("gone", { folder: "/no/such/folder" })],
      [start("W1"), start("W2")], [read("r1", { stream: "W1" }), read("r2", { stream: "W2" })], p => [settle("W1")(p), settle("W2")(p)], done,
      start("W1", "again"), read("r3", { stream: "W1" }), settle("W1", "Again.", "accept-again"), done],
      W1: [ready("W1"), done, ready("W1"), done], W2: [ready("W2"), done] }, false, false, DEBOUNCE, { auto: true, batchMs: 5000, options: { retireMs: 200 } });
    const { pm } = peers, git = (...args) => execFileSync("git", ["-C", pm.cwd, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { stdio: "pipe" });
    pm.confirm = true; pm.tree = join(pm.cwd, "../tree"); pm.other = join(pm.cwd, "../other"); mkdirSync(pm.other);
    git("init", "-q"); git("commit", "-q", "--allow-empty", "-m", "base"); git("worktree", "add", "-q", "--detach", pm.tree);
    pm.tree = realpathSync(pm.tree); pm.other = realpathSync(pm.other);
    await pm.say("Change shared code, and fix the other repository."); await until(() => pm.project().status === "delivered", "both folders delivered");
    assert.match(pm.preview, /Folder: .*other/); refused(pm, "gone", /ENOENT|existing directory/);
    assert.deepEqual([peers.W1.cwd, peers.W2.cwd], [pm.tree, pm.other]);
    for (const n of ["W1", "W2"]) assert.equal(dirname(file(pm, n)), join(pm.cwd, ".tmp/streams"));
    assert.equal(existsSync(join(pm.tree, ".tmp")) || existsSync(join(pm.other, ".tmp")), false);
    await until(() => peers.W1.closed && peers.W2.closed, "both close"); const first = peers.W1.file;
    await pm.say("One more change."); await until(() => toolResult(pm, "accept-again") && pm.project().status === "delivered", "reopened in its folder");
    assert.equal(peers.W1.cwd, pm.tree); assert.equal(peers.W1.file, first);
  });

  await t.test("the PM closes finished sessions on request, never unfinished or occupied ones; they reopen with context", async t => {
    const close = (id, name) => ({ type: "toolCall", name: "stream", id, arguments: { action: "close", ...(name ? { name } : {}) } }), names = ["W1", "W2"];
    const peers = await group(t, { pm: [[newStream("a"), newStream("b"), newStream("c")], names.map(n => start(n)),
      names.map(n => read(`read-${n}`, { stream: n })), p => [...names.map(n => settle(n)(p)), drop("drop", "W3")], done,
      [close("one", "W1"), close("none", "W9")], done, close("all"), done,
      [newStream("d"), close("open", "W4"), drop("drop-d", "W4")], start("W1", "again"), read("read-again", { stream: "W1" }), settle("W1", "More.", "accept-again"), done],
      W1: [ready("W1"), done, ready("W1"), done], W2: [ready("W2"), done] }, false, false, DEBOUNCE, { auto: true, batchMs: 5000 });
    const { pm } = peers; pm.confirm = true; await pm.say("Try two ideas."); await until(() => pm.project().status === "delivered", "both accepted");
    const [W1, W2] = names.map(n => peers[n]); await delay(400); assert.ok(!W1.closed && !W2.closed, "both still open");
    W2.draft = "typing"; await pm.say("Close W1."); await until(() => W1.closed, "W1 closed on request");
    assert.match(textOf(toolResult(pm, "one").content), /Closing W1\./); refused(pm, "none", /No stream named W9/); assert.ok(!W2.closed);
    await pm.say("Close everything."); assert.match(textOf(toolResult(pm, "all").content), /Closing W2\./);
    await delay(400); assert.ok(!W2.closed, "a draft keeps it open"); W2.draft = ""; await until(() => W2.closed, "W2 closed once free");
    await pm.say("One more case for the first idea."); await until(() => toolResult(pm, "accept-again"), "reopened");
    refused(pm, "open", /W4 is unfinished/); assert.equal(pm.launches.at(-1).session, W1.file);
    await delay(400); assert.ok(!peers.W1.closed, "an old close request does not carry over");
  });

  await t.test("a finished PM answer survives a forgotten acceptance, which is then named and recorded", async t => {
    const { pm } = await group(t, { pm: [newStream("a"), start("W1"), read("read", { stream: "W1" }), "Ranking: A, then B.\n\nSTATUS:DONE", settle("W1"), done],
      W1: [ready("W1"), done] }, false, false, DEBOUNCE, { auto: true });
    pm.confirm = true; await pm.say("Rank them."); await until(() => pm.project().status === "delivered", "accepted after the hint");
    const answer = rows(pm).map(e => e.message?.role === "assistant" ? textOf(e.message.content.filter(c => c.type === "text")) : "").find(s => s.includes("Ranking"));
    assert.match(answer, /^Ranking: A, then B\.\n\n\[Stream runtime: not verified\][\s\S]*action:"accept"[\s\S]*don't repeat it\.$/); assert.doesNotMatch(answer, /STATUS:/);
  });

  for (const reload of [false, true]) await t.test(`a provider outage pauses the PM with backoff and recovers without the user, reload=${reload}`, async t => {
    const down = new Error("503 Service Unavailable"), gate = Promise.withResolvers(); // W2 keeps running all along.
    const { pm } = await group(t, { pm: [[newStream("a"), newStream("b")], [start("W2"), start("W1")], down, down, read("read", { stream: "W1" }), settle("W1"), "Waiting for W2.",
      read("read-2", { stream: "W2" }), settle("W2"), done], W1: [ready("W1"), done], W2: [gate.promise, done] }, false, false, DEBOUNCE, { auto: true });
    pm.confirm = true; await pm.say("Try it."); await until(() => pm.calls.length === 3, "first failure"); await delay(SETTLE);
    if (reload) await pm.session.reload();
    assert.notEqual(pm.project().status, "paused"); await delay(SETTLE); assert.equal(pm.calls.length, 3, "no early retry");
    pm.elapsed = 301_000; await until(() => pm.calls.length === 4, "retry after 5 minutes"); await delay(SETTLE);
    pm.elapsed = 602_000; await delay(SETTLE); assert.equal(pm.calls.length, 4, "the next retry waits 10 minutes");
    pm.elapsed = 902_000; await until(() => toolResult(pm, "accept-W1"), "W1 accepted while W2 runs"); gate.resolve(ready("W2"));
    await until(() => pm.project().status === "delivered", "recovered by itself");
    assert.equal(rows(pm).filter(e => e.message?.role === "user").length, 2, "no user message was needed");
  });

  for (const reload of [false, true]) for (const first of reload ? [false, true] : [false]) await t.test(`a stream rides out a provider outage on its own contract, reload=${reload}, bus first=${first}`, async t => {
    const down = new Error("503 Service Unavailable");
    const peers = await group(t, { pm: [newStream("a"), start("W1"), read("read", { stream: "W1" }), settle("W1"), done], W1: [down, down, ready("W1"), done] },
      first, false, DEBOUNCE, { auto: true });
    const { pm } = peers; pm.confirm = true; await pm.say("Try it."); await until(() => peers.W1?.calls.length === 1, "failure"); await delay(SETTLE);
    const { W1 } = peers; if (reload) { await W1.session.reload(); await delay(SETTLE); }
    assert.match(W1.status().state, reload ? /^waiting for / : /^waiting for provider$/); assert.ok(W1.status().active); assert.equal(W1.status().latest, undefined);
    W1.elapsed = 301_000; await until(() => W1.calls.length === 2, "retry"); await delay(SETTLE); assert.equal(pm.calls.length, 2, "the PM was never woken");
    W1.elapsed = 902_000; await until(() => pm.project().status === "delivered", "finished by itself");
    assert.equal(batches(W1, DISPATCH).length, 1, "one contract, never sent again");
  });

  await t.test("a failed result is never offered for acceptance; a new handoff finishes the stream", async t => {
    const { pm } = await group(t, { pm: [newStream("a"), start("W1"), read("read", { stream: "W1" }), dispatch("continue", "W1", { type: "continue", result: 1, basis: "Quota is back." }), done,
      start("W1", "again"), read("read-again", { stream: "W1" }), settle("W1"), done], W1: [new Error("insufficient_quota"), ready("W1"), done] }, false, false, DEBOUNCE, { auto: true });
    pm.confirm = true; await pm.say("Try it."); await until(() => pm.project().status === "delivered", "finished");
    refused(pm, "continue", /Check what it already did, then send a new handoff/);
    const note = rows(pm).map(e => e.message?.role === "assistant" ? textOf(e.message.content.filter(c => c.type === "text")) : "").find(s => s.includes("Stream runtime"));
    assert.match(note, /Not finished: W1 #1 result 1\./); assert.doesNotMatch(note, /action:"accept"/);
  });

  await t.test("a login or quota error still stops the PM until the user returns", async t => {
    for (const error of ["401 invalid API key", "insufficient_quota"]) {
      const { pm } = await group(t, { pm: [newStream("a"), start("W1"), new Error(error), read("read", { stream: "W1" }), settle("W1"), done], W1: [ready("W1"), done] },
        false, false, DEBOUNCE, { auto: true });
      pm.confirm = true; await pm.say("Try it."); await until(() => pm.calls.length === 3, "failure"); await delay(SETTLE);
      pm.elapsed = 4 * 3600_000; await delay(2 * SETTLE); assert.equal(pm.calls.length, 3, error);
      await pm.say("Continue."); await until(() => pm.project().status === "delivered", "resumed by the user");
    }
  });

  await t.test("Esc during a retry after an outage pauses the PM for good", async t => {
    const held = Promise.withResolvers();
    const { pm } = await group(t, { pm: [newStream("a"), start("W1"), new Error("503 Service Unavailable"), held.promise], W1: [ready("W1"), done] },
      false, false, DEBOUNCE, { auto: true });
    pm.confirm = true; await pm.say("Try it."); await until(() => pm.calls.length === 3, "failure"); await delay(SETTLE);
    pm.elapsed = 301_000; await until(() => pm.calls.length === 4, "retry");
    const abort = pm.session.abort(); held.resolve(done); await abort; await until(() => pm.project().status === "paused", "paused");
    pm.elapsed = 4 * 3600_000; await delay(2 * SETTLE); assert.equal(pm.calls.length, 4);
  });

  await t.test("a finished session stays while the user is typing or a scheduled check is due", async t => {
    const timer = { type: "toolCall", name: "schedule_task", id: "timer", arguments: { id: "job", delayMs: 1100, prompt: "Check job.", waitForResult: true } };
    const peers = await group(t, { pm: [newStream("a"), start("W1"), read("read", { stream: "W1" }), settle("W1"), done],
      W1: [ready("W1"), done, timer, "Waiting for the job.", done] }, false, false, DEBOUNCE, { auto: true, options: { retireMs: 200 } });
    const { pm } = peers; pm.confirm = true; await pm.say("Try it.");
    await until(() => peers.W1?.status()?.latest, "stream finished"); const { W1 } = peers; W1.draft = "typing";
    await until(() => pm.project().status === "delivered", "accepted"); await delay(500); assert.ok(!W1.closed);
    W1.draft = ""; await W1.say("Check the job once more later."); await delay(600); assert.ok(!W1.closed, "a scheduled check keeps it open");
    await until(() => W1.calls.length === 5 && W1.closed, "closes after the check");
  });

  await t.test("a plain reminder keeps a finished session open, even against close, until it fires", async t => {
    const remind = { type: "toolCall", name: "schedule_task", id: "remind", arguments: { id: "remind", delayMs: 1500, prompt: "Reminder." } };
    const peers = await group(t, { pm: [newStream("a"), start("W1"), read("read", { stream: "W1" }), settle("W1"), done,
      { type: "toolCall", name: "stream", id: "close", arguments: { action: "close", name: "W1" } }, done],
      W1: [ready("W1"), remind, done, done] }, false, false, DEBOUNCE, { auto: true, options: { retireMs: 200 } });
    const { pm } = peers; pm.confirm = true; await pm.say("Try it."); await until(() => pm.project().status === "delivered", "accepted");
    await pm.say("Close W1."); await delay(300); assert.ok(!peers.W1.closed, "the reminder is still due");
    await until(() => peers.W1.calls.length === 4 && peers.W1.closed, "closes after the reminder");
  });
});
