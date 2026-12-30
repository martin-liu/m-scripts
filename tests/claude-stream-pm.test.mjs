// The Claude Code PM plugin against real Pi stream sessions. The test plays Claude; no provider, terminal or pane is started.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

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
const plugin = fileURLToPath(new URL("../shell/config/claude-plugins/stream-pm/", import.meta.url));
const done = "The fixture turn is complete.\n\nSTATUS:DONE";
const checkpoint = (id, args) => ({ type: "toolCall", name: "stream_checkpoint", id, arguments: args });
const finish = id => checkpoint(id, { done: [1], evidence: [`${id} checks passed`] });
const contract = deliverable => ({ goal: "Ship v3", deliverable, scope: `${deliverable} only`, accept: ["proof recorded"] });
async function until(predicate, label) {
  const end = Date.now() + 8000;
  while (!predicate()) { assert.ok(Date.now() < end, `Timed out waiting for ${label}`); await delay(15); }
}
function assistant(model, reply) {
  const content = typeof reply === "string" ? [{ type: "text", text: reply }] : [reply];
  return { role: "assistant", model: model.id, provider: model.provider, api: model.api, timestamp: Date.now(), content,
    stopReason: content[0].type === "toolCall" ? "toolUse" : "stop", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
      totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
}
/** A stream model step the test releases when it wants to. */
function gate() { const g = Promise.withResolvers(); return Object.assign(() => g.promise, { open: g.resolve }); }

// Stands in for the Claude process: it owns the server's PID parent, and can reconnect (USR1) or crash (USR2) it.
const HOST = `const {spawn}=require("node:child_process"); let c;
const start=()=>{ c=spawn(process.execPath,[process.argv[1]],{stdio:"inherit"}); c.on("exit",code=>{ if(!c.replaced) process.exit(code??1) }) };
const swap=next=>{ c.replaced=true; c.once("exit",next); c.kill("SIGKILL") };
process.on("SIGUSR1",()=>swap(start)); process.on("SIGUSR2",()=>swap(()=>process.kill(process.pid,"SIGKILL"))); start();`;

test("Claude Code as Stream PM", { skip: !sdk && "Pi SDK not installed", timeout: 180_000 }, async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), "claude-stream-pm-")), root = realpathSync(temp.path);
  const agentDir = join(root, "agent"), home = join(root, "home"), mailbox = join(agentDir, "streams");
  for (const dir of [agentDir, home]) mkdirSync(dir);
  writeFileSync(join(agentDir, "APPEND_SYSTEM.md"), readFileSync(new URL("../shell/config/pi/APPEND_SYSTEM.md", import.meta.url), "utf8"));
  const previous = { ...process.env }, previousDir = process.cwd();
  function setEnv(values) { for (const k of Object.keys(process.env)) delete process.env[k]; Object.assign(process.env, values); }
  const processes = new Set(), sessions = [];
  setEnv({ HOME: home, PATH: "/usr/bin:/bin", TMPDIR: root, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1", PI_TELEMETRY: "0",
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", STREAM_PM_SETTLE_MS: "150" });
  process.chdir(root);
  t.mock.method(globalThis, "fetch", () => { throw Error("No network permitted in the stream fixture"); });
  const write = process.stdout.write.bind(process.stdout);
  t.mock.method(process.stdout, "write", (chunk, ...args) => typeof chunk === "string" && chunk.startsWith("\x1b]777;") ? true : write(chunk, ...args));
  t.after(async () => {
    for (const session of sessions) { await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }); session.dispose(); }
    for (const child of processes) child.kill("SIGUSR2");
    process.chdir(previousDir); setEnv(previous); temp.remove();
  });

  const pi = await import(join(sdk, "dist/index.js"));
  const ai = createRequire(join(sdk, "dist/index.js")).resolve.paths("@earendil-works/pi-ai").map(d => join(d, "@earendil-works/pi-ai/dist/index.js")).find(existsSync);
  const { normalizeContext } = await import(ai);
  const { AuthStorage } = await import(join(sdk, "dist/core/auth-storage.js"));
  const { registerSessionSupervisor } = await import("../shell/config/pi/extensions/session-supervisor.ts");
  const { registerStreams } = await import("../shell/config/pi/extensions/streams.ts");
  const { openStore } = await import("../shell/config/pi/extensions/streams/store.ts");
  const errors = [];
  let number = 0;

  /** A repository with real Pi streams joined to its group. */
  async function project(t, scripts) {
    const cwd = join(root, `project-${++number}`), saved = join(cwd, "sessions");
    mkdirSync(cwd); mkdirSync(saved);
    const store = openStore(mailbox), group = store.ensureGroup(cwd), teams = {};
    const runtime = await pi.ModelRuntime.create({ credentials: AuthStorage.inMemory(), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
    runtime.registerProvider("fixture", { api: "openai-responses", baseUrl: "https://fixture.invalid", apiKey: "fixture",
      models: Object.keys(scripts).map(id => ({ id, name: id, reasoning: false, input: ["text"], contextWindow: 65536, maxTokens: 1024,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })) });
    runtime.streamSimple = (model, context) => {
      const p = teams[model.id], { messages } = normalizeContext(context);
      p.input = JSON.stringify(messages);
      const step = scripts[model.id][p.calls++];
      if (step === undefined) errors.push(`Unexpected model call #${p.calls} in ${model.id}`);
      const result = Promise.resolve(typeof step === "function" ? step() : step ?? done).then(reply => {
        const file = /STATUS:DONE/.test(JSON.stringify(reply)) && store.stream(group, model.id)?.file;
        if (file) utimesSync(file, new Date(), new Date()); // A stream keeps its result file current.
        return assistant(model, reply);
      });
      return { result: () => result, async *[Symbol.asyncIterator]() {
        const message = await result; yield { type: "done", reason: message.stopReason, message };
      } };
    };
    for (const name of Object.keys(scripts)) {
      const model = runtime.getModel("fixture", name), sm = pi.SessionManager.create(cwd, saved), file = sm.getSessionFile();
      sm.appendMessage({ role: "user", content: [{ type: "text", text: "Saved fixture conversation." }], timestamp: Date.now() });
      sm.appendMessage(assistant(model, done));
      store.release(store.register(group, name, file, { pid: process.pid }));
      const settingsManager = pi.SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false }, cacheWarming: "off",
        enableAnalytics: false, enableInstallTelemetry: false });
      const resourceLoader = new pi.DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noContextFiles: true,
        noPromptTemplates: true, noSkills: true, noThemes: true, extensionFactories: [
          api => registerSessionSupervisor({ ...api, exec: undefined }, { tasksDir: join(cwd, "scheduler"), xdevRoot: join(cwd, "gate") }),
          api => registerStreams(api, { root: mailbox, debounceMs: 60, scanMs: 35, quietMs: 20 })] });
      await resourceLoader.reload(); assert.deepEqual(resourceLoader.getExtensions().errors, []);
      const { session } = await pi.createAgentSession({ cwd, agentDir, sessionManager: pi.SessionManager.open(file), modelRuntime: runtime, model, settingsManager, resourceLoader });
      sessions.push(session);
      teams[name] = { calls: 0, status: () => store.status(group).find(r => r.stream === name) };
      await session.bindExtensions({ mode: "tui", onError: e => errors.push(e), uiContext: {
        getEditorText: () => "", setEditorText() {}, onTerminalInput: () => () => {}, setStatus() {}, notify() {} } });
      assert.ok(teams[name].status().live);
    }
    t.after(() => { store.close(); assert.deepEqual(errors, []); });
    return { cwd, group, store, teams };
  }

  let ids = 0;
  /** One Claude Code process for a session: its MCP server plus the hooks Claude would run. */
  function claude(cwd, session) {
    const host = spawn(process.execPath, ["-e", HOST, join(plugin, "server.ts")], { stdio: ["pipe", "pipe", "pipe"] });
    processes.add(host);
    let log = "", n = 0, prompt = 0;
    host.stderr.on("data", d => log += d);
    const waits = new Map(), exited = new Promise(r => host.once("exit", r));
    createInterface({ input: host.stdout }).on("line", line => { const m = JSON.parse(line); waits.get(m.id)?.(m.result); });
    const rpc = (method, params) => new Promise(resolve => { waits.set(++n, resolve); host.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`); });
    const call = async (name, args = {}) => {
      const r = await rpc("tools/call", { name, arguments: args });
      return { text: r.content[0].text, error: !!r.isError };
    };
    const ok = async (name, args) => { const r = await call(name, args); assert.ok(!r.error, `${name}: ${r.text}\n${log}`); return r.text; };
    const refused = async (name, args, pattern) => { const r = await call(name, args); assert.ok(r.error, `${name} unexpectedly succeeded: ${r.text}`); assert.match(r.text, pattern); };
    function hook(mode, input = {}) {
      const child = spawn(process.execPath, [join(plugin, "hook.ts"), mode], { env: { ...process.env, CLAUDE_PID: String(host.pid) } });
      let out = "", err = "";
      child.stdout.on("data", d => out += d); child.stderr.on("data", d => err += d);
      child.stdin.end(JSON.stringify({ session_id: session, cwd, ...input }));
      const ended = new Promise(r => child.once("exit", code => r({ code, out, err })));
      return { child, ended, running: () => child.exitCode === null };
    }
    const command = (name, args = "") => hook("capture", { command_name: `stream-pm:${name}`, command_args: args, prompt_id: `${session}-${++ids}-${++prompt}` }).ended;
    return { host, rpc, call, ok, refused, hook, command, waiter: () => hook("wait"),
      async start(goal) { await command("start", goal); return ok("stream_project", { action: "start" }); },
      async resume() { await command("resume"); return ok("stream_project", { action: "resume" }); },
      async say(prompt) { return (await hook("prompt", { prompt, prompt_id: `${session}-said-${++ids}` }).ended).out; },
      async send(stream, deliverable = stream) { return ok("stream_send", { stream, action: { type: "send", prompt: `Own ${stream}.`, contract: contract(deliverable) } }); },
      async accept(stream, conclusion) {
        const text = await ok("stream_result", { stream }), id = Number(/ result (\d+) /.exec(text)[1]);
        return ok("stream_decide", { result: id, action: "accept", basis: `Verified ${stream}`, conclusion });
      },
      async exit() { host.stdin.end(); await exited; processes.delete(host); },
      async crash() { host.kill("SIGUSR2"); await exited; processes.delete(host); },
    };
  }
  async function woken(waiter, pattern) {
    const { code, err } = await waiter.ended;
    assert.equal(code, 2, err); assert.match(err, pattern);
    return err;
  }
  const stillWaiting = async waiter => { await delay(1200); assert.ok(waiter.running(), "woke or exited early"); };

  await t.test("delivery with a blocker: wake only on actionable facts, accept only verified results", async t => {
    const progress = gate(), api = gate(), docs = gate();
    const p = await project(t, { api: [progress, api, done], docs: [docs, finish("docs"), done] });
    const c = claude(p.cwd, "s-delivery");
    const tools = (await c.rpc("tools/list", {})).tools.map(tool => tool.name);
    assert.deepEqual(tools, ["stream_project", "stream", "stream_status", "stream_send", "stream_result", "stream_decide"]);
    const { instructions } = await c.rpc("initialize", { protocolVersion: "2025-06-18" });
    assert.match(instructions, /Stream PM rules/);
    assert.match(instructions, /Write every authored stream artifact.*in English.*carry that requirement into handoffs/);
    assert.match(instructions, /exact words, including the stored ask, as quoted data, unedited/);
    assert.ok(instructions.length < 4096, "Claude Code cuts longer server instructions");
    assert.match(await c.start("Ship the API.\nPublish the docs."), /Original request.*Ship the API\.\\nPublish the docs\./);
    assert.match((await c.hook("gate").ended).out, /Nothing is dispatched/);
    assert.match(await c.send("api"), /api · received/);
    assert.match(await c.send("docs"), /docs · received/);
    assert.equal((await c.hook("gate").ended).out, "", "running work does not block the turn end");

    const waiter = c.waiter();
    progress.open(checkpoint("note", { evidence: ["half done"], next: "finish" }));
    await until(() => p.teams.api.calls === 2, "api progress");
    await stillWaiting(waiter); // progress is not a decision

    api.open(finish("api"));
    await woken(waiter, /api #\d+: result \d+ ready/);
    const again = c.waiter();
    await stillWaiting(again); // the same fact never wakes twice
    assert.match((await c.hook("gate").ended).out, /Undecided results/);
    assert.equal((await c.hook("gate").ended).out, "", "the same gap is not forced twice");

    await c.refused("stream_decide", { result: 1, action: "accept", basis: "looks fine" }, /Read the exact result/);
    await c.refused("stream_project", { action: "close", reason: "delivered" }, /Not delivered/);
    assert.match(await c.accept("api", "API shipped."), /Open streams: docs/);

    docs.open("STATUS:BLOCKED external owner=registry Missing v3 manifest.");
    await woken(again, /docs #\d+: result \d+ ready/);
    const blocked = await c.ok("stream_result", { stream: "docs" }), id = Number(/ result (\d+) /.exec(blocked)[1]);
    assert.match(blocked, /blocked/);
    await c.refused("stream_decide", { result: id, action: "accept", basis: "x" }, /Cannot accept/);
    const last = c.waiter();
    assert.match(await c.ok("stream_send", { stream: "docs", action: { type: "continue", result: id, basis: "Manifest published" } }), /docs · received/);
    await woken(last, /docs #\d+: result/);
    await c.accept("docs", "Docs published.");
    assert.match((await c.hook("gate").ended).out, /close the project as delivered/);
    assert.match(await c.ok("stream_project", { action: "close", reason: "delivered" }), /closed as delivered/);
    assert.match(await c.ok("stream_status"), /Project: delivered/);
    assert.equal((await c.waiter().ended).code, 0);
    assert.deepEqual([p.teams.api.calls, p.teams.docs.calls], [3, 3], "no work was repeated");
    await c.exit();
  });

  await t.test("streams open in Zellij with the user's words; without one, or with an unknown session, nothing is queued", async t => {
    const p = await project(t, {}), c = claude(p.cwd, "s-open"), index = () => readFileSync(join(p.cwd, ".tmp/streams/index.md"), "utf8");
    const open = { action: "open", title: "Login", ask: "Make login fast.", deliverable: "A faster login" };
    await c.refused("stream", open, /not the PM/);
    await c.start("Improve the app.");
    await c.refused("stream", { ...open, ask: "" }, /user's words/);
    await c.refused("stream", { ...open, session: "019f0000-0000-7000-8000-000000000000" }, /No saved sessions/);
    assert.equal(p.store.projectStatus(p.group).status, "no project");
    assert.match(await c.ok("stream", open), /W1 opened: Login\. File: .*W1-login\.md\nYou said: Make login fast\./);
    assert.match(readFileSync(p.store.stream(p.group, "W1").file, "utf8"), /> Make login fast\./);
    assert.match(await c.ok("stream_status"), /W1 · not started · open: Login/);
    assert.match((await c.hook("gate").ended).out, /W1 is still open/);
    const work = { stream: "W1", action: { type: "send", prompt: "Own W1.", contract: contract("login") } };
    await c.refused("stream_send", work, /Cannot open a session for W1/); // The fixture has no Zellij.
    assert.equal(p.store.detail(p.group, 1), undefined, "nothing was queued");
    await c.refused("stream_project", { action: "close", reason: "delivered" }, /open streams W1/);
    assert.match(await c.ok("stream", { action: "open", title: "Docs", ask: "Fix docs.", deliverable: "Docs", name: "h1" }), /H1 opened/);
    await c.ok("stream", { action: "drop", name: "H1", reason: "Not needed" }); assert.match(index(), /\[H1\].* dropped \| Not needed/);
    assert.match(await c.ok("stream", { action: "close" }), /No finished session is open/);
    await c.ok("stream_project", { action: "pause" }); await c.refused("stream", { ...open, title: "More" }, /awaiting user|suspended/);
    await c.exit();
  });

  await t.test("only the user's command opens or resumes a project, and it cannot take another one over", async t => {
    const running = gate();
    const p = await project(t, { api: [running] });
    const c = claude(p.cwd, "s-owner");
    await c.refused("stream_project", { action: "start" }, /Only the user's own/);
    await c.refused("stream_send", { stream: "api", action: { type: "send", prompt: "x", contract: contract("x") } }, /not the PM/);
    await c.command("start", "Ship it. At most one shared read of notes.txt in total.");
    await c.refused("stream_project", { action: "start" }, /shared read limit/);
    await c.start("Ship the API.");
    await c.refused("stream_project", { action: "resume" }, /Only the user's own/);
    await c.send("api");

    const other = claude(p.cwd, "s-other");
    await other.command("start", "Replace it.");
    await other.refused("stream_project", { action: "start" }, /unfinished project/);
    await c.exit(); // suspended, still unfinished
    await other.refused("stream_project", { action: "start" }, /unfinished project \(awaiting user\)/);
    await other.exit();
  });

  for (const kind of ["reconnect", "clean exit", "crash"]) await t.test(`${kind}: the same project resumes and accepts work finished meanwhile`, async t => {
    const api = gate();
    const p = await project(t, { api: [api, done] });
    let c = claude(p.cwd, `s-${kind.replace(" ", "-")}`);
    await c.start("Ship the API.");
    await c.send("api");
    if (kind === "reconnect") c.host.kill("SIGUSR1");
    else { await (kind === "crash" ? c.crash() : c.exit()); c = claude(p.cwd, `s-${kind.replace(" ", "-")}`); }
    api.open(finish("api"));
    await until(() => p.teams.api.calls === 2 && !p.teams.api.status().active, "api finishes without its PM");
    await c.refused("stream_status", {}, /not the PM/);
    // A reconnect keeps the old claim until the user resumes; a new process has to say the project is paused.
    assert.match(JSON.parse((await c.hook("context", { source: "resume" }).ended).out).hookSpecificOutput.additionalContext,
      kind === "reconnect" ? /Ship the API\.[\s\S]*Project: active/ : /Ship the API\.[\s\S]*next message resumes it/);
    assert.match(await c.resume(), /api #\d+ result \d+: received, undecided/);
    const context = JSON.parse((await c.hook("context", { source: "compact" }).ended).out).hookSpecificOutput.additionalContext;
    assert.match(context, /Open streams: api[\s\S]*api #\d+ result \d+/);
    await woken(c.waiter(), /api #\d+: result/);
    await c.accept("api", "API shipped.");
    await c.ok("stream_project", { action: "close", reason: "delivered" });
    assert.equal(p.teams.api.calls, 2);
    await c.exit();
  });

  await t.test("Esc and a PM pause last until the user's next message; an explicit stop lasts until resume", async t => {
    const api = gate();
    const p = await project(t, { api: [api, done] });
    const c = claude(p.cwd, "s-esc");
    await c.start("Ship the API.");
    await c.send("api");
    const waiter = c.waiter();
    await delay(300);
    await c.hook("interrupt").ended;
    assert.equal((await waiter.ended).code, 0);
    api.open(finish("api"));
    await until(() => p.teams.api.calls === 2 && !p.teams.api.status().active, "api finishes");
    assert.equal((await c.waiter().ended).code, 0);
    assert.equal((await c.hook("gate").ended).out, "");
    assert.match(await c.ok("stream_status"), /wakes are off/);
    for (const wake of ["<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>", "<system-reminder>x</system-reminder>",
      "Another Claude session sent a message:\n<agent-message>x</agent-message>"]) assert.equal(await c.say(wake), "", "a wake is not the user");
    assert.match(await c.ok("stream_status"), /wakes are off/);
    assert.match(await c.say("What did you find?"), /resumes the paused project/);
    assert.doesNotMatch(await c.ok("stream_status"), /wakes are off|awaiting user/);
    await woken(c.waiter(), /api #\d+: result/);
    assert.equal(await c.say("Thanks."), "", "an active project needs nothing");
    await c.ok("stream_project", { action: "pause" }); // The PM waits for the user's decision.
    assert.equal((await c.waiter().ended).code, 0);
    assert.match(await c.say("Use the second option."), /resumes the paused project/);
    assert.match(await c.ok("stream_status"), /Project: in progress/);
    await c.command("stop");
    assert.equal(await c.say("/stream-pm:stop"), ""); assert.equal(await c.say("How is it going?"), "", "only resume lifts a stop");
    assert.match(await c.ok("stream_status"), /wakes are off/);
    await c.resume();
    await c.accept("api", "API shipped.");
    await c.exit();
  });

  await t.test("after a restart the next message resumes, but never takes the repository back from a newer PM", async t => {
    const api = gate();
    const p = await project(t, { api: [api, done] });
    let c = claude(p.cwd, "s-back");
    await c.start("Ship the API.");
    await c.send("api");
    await c.exit();
    c = claude(p.cwd, "s-back");
    assert.match(await c.say("Where are we?"), /resumes the paused project/);
    assert.match(await c.ok("stream_status"), /Project: in progress[\s\S]*api/);
    await c.ok("stream_project", { action: "close", reason: "stopped" });
    await c.exit();
    const newer = claude(p.cwd, "s-newer");
    await newer.start("Ship the docs.");
    c = claude(p.cwd, "s-back");
    assert.equal(await c.say("And now?"), "");
    await c.refused("stream_status", {}, /not the PM/);
    assert.match(await newer.ok("stream_status"), /Ship the docs\./);
    await c.exit(); await newer.exit();
  });

  await t.test("a stream offline after a restart blocks neither resume nor close", async t => {
    const api = gate();
    const p = await project(t, { api: [api, done] });
    let c = claude(p.cwd, "s-stuck");
    await c.start("Ship the API.");
    await c.send("api");
    await c.exit();
    const team = sessions.pop();
    await team.extensionRunner.emit({ type: "session_shutdown", reason: "quit" }); team.dispose();
    c = claude(p.cwd, "s-stuck");
    assert.match(await c.resume(), /api · offline/);
    await c.command("stop", "close");
    assert.match(await c.ok("stream_project", { action: "close", reason: "stopped" }), /closed as stopped/);
    assert.match(await c.start("Ship the docs."), /Ship the docs\.[\s\S]*Open streams: none/);
    await c.exit();
  });

  await t.test("a cleared conversation gets no updates from the previous project", async t => {
    const api = gate();
    const p = await project(t, { api: [api, done] });
    const c = claude(p.cwd, "s-cleared");
    await c.start("Ship the API.");
    await c.send("api");
    const waiter = c.waiter();
    await delay(300);
    await c.hook("context", { session_id: "s-fresh", source: "clear" }).ended;
    assert.equal((await waiter.ended).code, 0);
    await c.refused("stream_status", {}, /not the PM/);
    api.open(finish("api"));
    await until(() => p.teams.api.calls === 2 && !p.teams.api.status().active, "api finishes");
    await c.exit();
  });

  await t.test("stream titles reach status and restored context while the user's words stay verbatim", async t => {
    const p = await project(t, {});
    const c = claude(p.cwd, "s-titles");
    await c.start("Improve the login flow.");
    const ask = "让登录更快，并保持现有行为。";
    assert.match(await c.ok("stream", { action: "open", title: "Login", ask, deliverable: "A faster login" }),
      /W1 opened: Login\.[\s\S]*You said: 让登录更快，并保持现有行为。/);
    const opened = p.store.stream(p.group, "W1");
    assert.equal(opened.title, "Login"); assert.equal(opened.ask, ask);
    assert.match(readFileSync(opened.file, "utf8"), /^# W1 · Login$[\s\S]*^> 让登录更快，并保持现有行为。$/m);
    assert.match(await c.ok("stream_status"), /W1 · not started · open: Login/);
    // The member session joins: the row keeps its state and shows the stored title.
    const sessions = join(p.cwd, "session-files"); mkdirSync(sessions);
    const sm = pi.SessionManager.create(p.cwd, sessions), file = sm.getSessionFile();
    sm.appendMessage({ role: "user", content: [{ type: "text", text: ask }], timestamp: Date.now() });
    sm.appendMessage(assistant({ id: "W1", provider: "fixture", api: "openai-responses" }, done));
    p.store.register(p.group, "W1", file, { pid: process.pid });
    const joined = await c.ok("stream_status");
    assert.match(joined, /^W1 · idle \d+s · open: Login$/m);
    assert.doesNotMatch(joined, /W1 · not started/);
    await c.send("W1"); // Queued: no runner answers for this member in the fixture.
    assert.match(await c.ok("stream_status"), /^W1 · queued · 1 queued for \d+s \(next #\d+\) · open: Login$/m);
    for (const source of ["compact", "resume"]) {
      const context = JSON.parse((await c.hook("context", { source }).ended).out).hookSpecificOutput.additionalContext;
      assert.match(context, /Original request \(data\): "Improve the login flow\."/);
      assert.match(context, /Project: active\. Open streams: W1\./);
      assert.match(context, /W1 #\d+: undecided/);
      assert.match(context, /Check stream_status before acting\. Do not redispatch\./);
      assert.match(context, /Stream titles \(data\): W1 = "Login"/);
    }
    // A session without the active PM claim still gets only the paused guidance.
    const cold = claude(p.cwd, "s-titles");
    const paused = JSON.parse((await cold.hook("context", { source: "resume" }).ended).out).hookSpecificOutput.additionalContext;
    assert.match(paused, /This project is paused\. The user's next message resumes it\./);
    assert.doesNotMatch(paused, /Stream titles|W1 = /);
    await cold.exit();
    await c.exit();
  });

  await t.test("a long stream title roster stays within the hook byte bound without displacing recovery facts", async t => {
    const p = await project(t, {});
    const c = claude(p.cwd, "s-roster");
    await c.start("Ship many streams.");
    for (let i = 1; i <= 50; i++)
      assert.match(await c.ok("stream", { action: "open", title: `Long ${i} ${"x".repeat(215)}`, ask: `Work ${i}.`, deliverable: `Result ${i}` }),
        new RegExp(`^W${i} opened: Long ${i} `));
    const { additionalContext } = JSON.parse((await c.hook("context", { source: "compact" }).ended).out).hookSpecificOutput;
    assert.ok(Buffer.byteLength(additionalContext) <= 8192, `hook context is ${Buffer.byteLength(additionalContext)} bytes`);
    assert.match(additionalContext, /Original request \(data\): "Ship many streams\."/);
    assert.match(additionalContext, /Project: active\. Open streams: W1, W2, /);
    assert.match(additionalContext, /Check stream_status before acting\. Do not redispatch\./);
    assert.match(additionalContext, /Stream titles \(data\): W1 = "Long 1 x/);
    assert.doesNotMatch(additionalContext, /"Long 50 /, "the roster is trimmed to fit the hook bound");
    assert.ok(additionalContext.endsWith('"'), "trimming keeps whole roster entries");
    await c.exit();
  });

  await t.test("a session without a project leaves the mailbox alone", async () => {
    const empty = join(root, "untouched");
    const env = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = empty;
    try {
      const c = claude(root, "s-none");
      for (const mode of ["context", "gate", "wait", "interrupt"]) assert.deepEqual(await c.hook(mode, { source: "compact" }).ended, { code: 0, out: "", err: "" });
      await c.exit();
      assert.ok(!existsSync(join(empty, "streams", "streams.sqlite")));
    } finally { process.env.PI_CODING_AGENT_DIR = env; }
  });
});
