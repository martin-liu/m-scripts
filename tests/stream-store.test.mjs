// Real local SQLite and real processes; never attach to an existing Pi, Zellij or stream root.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { defaultStreamRoot, openReadOnlyStore, openStore } from "../shell/config/pi/extensions/streams/store.ts";

const storeUrl = new URL("../shell/config/pi/extensions/streams/store.ts", import.meta.url).href;
const cli = fileURLToPath(new URL("../bin/pi-stream-status.mjs", import.meta.url));
const loc = { pid: process.pid, pane: "terminal_7", zellij: "isolated-fixture" };
function temp(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pi-stream-store-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function fixture(t) {
  const dir = temp(t), root = join(dir, "private"), store = openStore(root);
  t.after(() => store.close());
  const group = store.ensureGroup(dir), pm = store.register(group, "pm", "session-pm", loc);
  const api = store.register(group, "api", "session-api", loc), docs = store.register(group, "docs", "session-docs", loc);
  return { dir, root, store, group, pm, api, docs };
}

test("project addressing, current-session restore, and live-owner fencing", t => {
  const { dir, root, store: s, group: g, pm: m, api: a, docs: d } = fixture(t);
  assert.equal(s.ensureGroup(join(dir, ".")), g);
  const g2 = s.ensureGroup(join(dir, "other"));
  assert.notEqual(g2, g);
  assert.deepEqual(s.groups().map(({ id, project }) => [id, project]), [[g, dir], [g2, join(dir, "other")]]);
  const s2 = openStore(root); t.after(() => s2.close());
  assert.throws(() => s2.register(g, "api", "competitor", loc), /live owner.*another stream name/);
  assert.throws(() => s2.register(g, "pm", "competitor", loc), /live owner.*Join an existing group/);
  assert.throws(() => s2.register(g2, "elsewhere", a.session, loc), /live owner.*different Pi conversation/);
  s.release(a);
  assert.deepEqual({ ...s.lookup(a.session) }, { group: g, stream: "api" });
  const resumed = s2.register(g, "api", a.session, loc);
  assert.notEqual(a.token, resumed.token); assert.ok(!("paused" in s.member(resumed)));
  s.update(a, "stale"); s.release(a); s.event(a, "old", "must not arrive");
  assert.equal(s.claim(m), undefined); assert.equal(s.member(a), undefined);
  assert.equal(s.statusOf(g, "api").session, resumed.session);
  assert.equal(s.statusOf(g2, "api"), undefined); assert.equal(s.statusOf(g, "missing"), undefined);
  assert.equal(s.unconfirmed(a), undefined); assert.equal(s.claim(a), undefined);
  assert.equal(s.member(resumed).state, "idle");
  s2.release(resumed);
  const replacement = s.register(g, "api", "new-session", loc);
  assert.equal(s.lookup(a.session), undefined); assert.ok(s.member(replacement).live);
  s.release(d); const moved = s.register(g2, "docs", d.session, loc);
  assert.deepEqual({ ...s.lookup(d.session) }, { group: g2, stream: "docs" });
  assert.equal(s.status(g).find(r => r.stream === "docs").live, false); assert.ok(s.member(moved).live);
  assert.equal(statSync(root).mode & 0o777, 0o700);
  for (const name of readdirSync(root)) assert.equal(statSync(join(root, name)).mode & 0o077, 0);
});

test("PM footer lists only live streams in order without reading full status", t => {
  const { store: s, group, api } = fixture(t);
  s.register(s.ensureGroup("elsewhere"), "other", "other-session", loc);
  t.mock.method(s, "rows", () => assert.fail("unexpected roster query"));
  assert.deepEqual(s.onlineStreams(group), ["api", "docs"]);
  s.release(api); assert.deepEqual(s.onlineStreams(group), ["docs"]);
});

test("explicit leave unbinds only the fenced owner and preserves pending, claimed, and received mail", t => {
  const { store: s, group: g, pm: m, api: a } = fixture(t);
  const done = s.send(m, "api", "finished", "inline"); s.receipt(a, s.claim(a).batch);
  const uncertain = s.send(m, "api", "uncertain", "inline"), claim = s.claim(a);
  const waiting = s.send(m, "api", "still queued", "inline");
  s.forget(a); assert.equal(s.lookup(a.session), undefined); assert.equal(s.member(a), undefined);
  const row = s.status(g).find(r => r.stream === "api");
  assert.deepEqual([row.live, row.state, row.pending, row.unconfirmed], [false, "left", 1, 1]);
  const replacement = s.register(g, "api", "next", loc); s.forget(a);
  assert.ok(s.member(replacement)); assert.ok(s.member(m));
  assert.deepEqual([done, uncertain, waiting].map(r => s.detail(g, r.id).state), ["received", "claimed", "pending"]);
  assert.deepEqual(s.unconfirmed(replacement), { batch: claim.batch, session: a.session, ids: [uncertain.id] });
});

test("pm dispatch freezes file versions, deduplicates retries, and stays strictly target-scoped", t => {
  const { dir, root, store: s, group: g, pm: m, api: a, docs: d } = fixture(t);
  const file = join(dir, "SEND_api_stream.md"); writeFileSync(file, "first revision");
  const handoff = () => s.send(m, "api", readFileSync(file, "utf8"), file);
  const v1 = handoff(); assert.equal(v1.state, "pending"); assert.deepEqual(handoff(), v1);
  writeFileSync(file, "second revision"); // File changes alone are never dispatches.
  assert.equal(s.member(a).pending, 1); assert.equal(s.detail(g, v1.id).body, "first revision");
  const v2 = handoff(); assert.notEqual(v2.id, v1.id);
  assert.throws(() => s.send(a, "docs", "no", "inline"), /PM/);
  assert.throws(() => s.send(m, "pm", "no", "inline"), /registered stream/);
  assert.throws(() => s.send(m, "unknown", "no", "inline"), /registered/);
  assert.equal(s.claim(d), undefined); assert.equal(s.claim(m), undefined);
  assert.equal(s.member(a).pending, 2);
  const first = s.claim(a); assert.equal(first.messages.length, 1);
  assert.deepEqual({ ...first.messages[0] }, { id: v1.id, from: "pm", body: "first revision", source: file });
  assert.equal(s.claim(a), undefined); assert.equal(s.member(a).unconfirmed, 1);
  s.receipt(d, first.batch); s.resolve(m, first.batch, "retry"); s.receipt(a, "wrong-batch");
  assert.equal(s.detail(g, v1.id).state, "claimed");
  s.receipt(a, first.batch); s.receipt(a, first.batch);
  assert.equal(s.send(m, "api", "first revision", file).state, "received");
  const second = s.claim(a); assert.equal(second.messages[0].id, v2.id); s.receipt(a, second.batch);
  const repeat = s.send(m, "api", "second revision", file, "explicit-rerun");
  assert.notEqual(repeat.id, v2.id); assert.deepEqual(s.send(m, "api", "second revision", file, "explicit-rerun"), repeat);
  assert.notEqual(s.send(m, "docs", "second revision", file).id, repeat.id);
  // A scanner that missed every file hint still sees authoritative pending messages.
  const scanner = openStore(root); t.after(() => scanner.close());
  assert.equal(scanner.claim(a).messages[0].id, repeat.id); assert.equal(scanner.claim(d).messages[0].body, "second revision");
  s.release(m); assert.throws(() => s.send(m, "api", "stale", file), /current PM/);
});

test("recovery accepts proof for the exact bound session only; human retry is explicit and batch-scoped", t => {
  const { store: s, group: g, pm: m, api: old } = fixture(t);
  const one = s.send(m, "api", "one", "inline"), two = s.send(m, "api", "two", "inline");
  const ambiguous = s.claim(old); s.release(old);
  const other = s.register(g, "api", "different", loc);
  assert.deepEqual(s.unconfirmed(other), { batch: ambiguous.batch, session: old.session, ids: [one.id] });
  assert.equal(s.claim(other), undefined); assert.equal(s.detail(g, one.id).body, "one");
  s.receipt(other, ambiguous.batch); s.receipt(old, ambiguous.batch); s.resolve(old, ambiguous.batch, "retry");
  assert.equal(s.detail(g, one.id).state, "claimed");
  s.resolve(other, ambiguous.batch, "retry"); const retry = s.claim(other);
  assert.notEqual(retry.batch, ambiguous.batch); assert.equal(retry.messages[0].id, one.id);
  s.receipt(other, ambiguous.batch); assert.equal(s.claim(other), undefined);
  s.release(other); const restored = s.register(g, "api", other.session, loc); s.receipt(restored, retry.batch);
  assert.equal(s.detail(g, one.id).state, "received");
  const final = s.claim(restored); assert.equal(final.messages[0].id, two.id);
  s.release(restored); const newest = s.register(g, "api", "newest", loc);
  s.resolve(newest, final.batch, "received"); assert.equal(s.claim(newest), undefined); assert.equal(s.detail(g, two.id).state, "received");
});

test("team events are idempotent; the pm drains bounded ordered summaries without self-wake or lost events", t => {
  const { store: s, pm: m, api: a, docs: d } = fixture(t);
  s.event(m, "self", "no self-wake");
  const expected = Array.from({ length: 45 }, (_, i) => `change ${i}`);
  expected.forEach((body, i) => { const team = i % 2 ? a : d; s.event(team, String(i), body); s.event(team, String(i), "stale duplicate"); });
  const received = []; let first = true;
  for (;;) {
    const c = s.claim(m); if (!c) break;
    assert.ok(c.messages.length <= 16); if (first) { assert.ok(c.messages.length > 1); first = false; }
    assert.equal(s.claim(m), undefined); assert.deepEqual(s.unconfirmed(m).ids, c.messages.map(msg => msg.id));
    for (const msg of c.messages) { assert.equal(msg.from, received.length % 2 ? "api" : "docs"); received.push(msg.body); }
    s.receipt(m, c.batch); s.event(m, `self-${received.length}`, "no self-wake");
  }
  assert.deepEqual(received, expected); assert.equal(s.member(m).pending + s.member(m).unconfirmed, 0);
});

test("a returning PM compacts idle turns and resolved dialogs before the first bounded claim", t => {
  const { store: s, pm: m, api: a, docs, group } = fixture(t);
  s.release(m);
  for (let i = 0; i < 100; i++) s.event(a, `turn-${i}`, "idle", undefined, "idle");
  s.update(docs, "waiting"); s.event(docs, "dialog:1", "waiting for a human in the original pane");
  s.update(docs, "idle");
  const pm = s.register(group, "pm", m.session, loc);
  const mail = s.claim(pm);
  assert.deepEqual(mail.messages.map(x => x.id), [100]);
  assert.equal(s.detail(group, 1).state, "withdrawn"); assert.equal(s.detail(group, 101).state, "withdrawn");
  s.event(a, "turn-100", "idle", undefined, "idle"); s.scan(pm);
  assert.equal(s.detail(group, 100).state, "claimed"); assert.equal(s.claim(pm), undefined);
  s.receipt(pm, mail.batch); assert.equal(s.claim(pm).messages[0].id, 102);
});

test("recovered offline, heartbeat and dialog hints do not wake or consume a real blocker", t => {
  const { store: s, pm: m, api: a, group, root } = fixture(t);
  const raw = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => raw.close());
  raw.exec("UPDATE members SET heartbeat=1 WHERE stream='api'"); s.scan(m);
  s.update(a, "waiting"); s.event(a, "dialog:1", "waiting for a human in the original pane");
  s.event(a, `exit:${a.token}`, "offline (quit)"); s.release(a);
  const next = s.register(group, "api", a.session, loc);
  s.event(next, "problem", "blocked", undefined, "blocked");
  s.scan(m); s.scan(m);
  assert.equal(s.member(m).pending, 1);
  assert.deepEqual(s.claim(m).messages.map(x => x.body), ["blocked"]);
});

test("pre-claim revalidation fences stale PMs and groups, and rearms a recovered heartbeat", t => {
  const { store: s, pm: m, api: a, group, root, dir } = fixture(t);
  const other = s.ensureGroup(join(dir, "other")), peer = s.register(other, "api", "other-api", loc);
  const db = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => db.close());
  const late = () => db.prepare("UPDATE members SET heartbeat=1 WHERE gid=? AND stream='api'").run(group);
  late(); s.scan(m); s.update(a);
  s.event(peer, "dialog:old", "waiting for a human in the original pane");
  s.release(m); const next = s.register(group, "pm", m.session, loc);
  s.scan(m); assert.equal(s.claim(m), undefined); assert.equal(s.member(next).pending, 1);
  assert.equal(s.claim(next), undefined); assert.equal(s.member(next).pending, 0);
  assert.equal(s.detail(other, 2).state, "pending");
  late(); s.scan(next); assert.match(s.claim(next).messages[0].body, /heartbeat overdue/);
});

test("a closed goal cannot silently clear an outstanding claim or its warning", t => {
  const { store: s, pm: m, api: a, root, dir } = fixture(t);
  const id = openProject(s, m, a);
  const { batch } = s.claim(a); assert.ok(s.start(a, id, batch));
  const db = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => db.close());
  db.prepare("UPDATE messages SET claimed_at=1 WHERE id=?").run(id);
  s.scan(m); s.closeGoal(m, project.id, "replaced"); s.scan(m);
  assert.equal(s.unconfirmed(a).batch, batch); assert.equal(s.claim(a), undefined);
  assert.match(s.claim(m).messages[0].body, /unconfirmed; check delivery, not resent/);
});

test("a newer delivery cannot resolve a previous unknown start", t => {
  const { store: s, pm: m, api: a, root } = fixture(t);
  const db = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => db.close());
  const id = s.send(m, "api", "first", "prompt").id;
  s.receipt(a, s.claim(a).batch); db.prepare("UPDATE messages SET claimed_at=1 WHERE id=?").run(id); s.scan(m);
  const second = s.send(m, "api", "second", "prompt").id, { batch } = s.claim(a);
  s.start(a, second, batch); s.receipt(a, batch); s.scan(m);
  assert.match(s.claim(m).messages[0].body, new RegExp(`^#${id} received but start unknown`));
});

test("actionable commits signal, but heartbeats, duplicate sends and read-only inspection never do", t => {
  const { dir, root, store: s, group: g, pm: m, api: a } = fixture(t);
  const signal = join(root, "signal"), old = () => { utimesSync(signal, 1, 1); return statSync(signal).mtimeMs; };
  const when = old(); s.update(a); s.update(a, "idle"); assert.equal(statSync(signal).mtimeMs, when);
  s.update(a, "waiting-for-approval"); assert.ok(statSync(signal).mtimeMs > when);
  old(); s.send(m, "api", "approval?", "inline"); assert.ok(statSync(signal).mtimeMs > when);
  old(); s.send(m, "api", "approval?", "inline"); assert.equal(statSync(signal).mtimeMs, when);
  s.claim(a); s.send(m, "api", "later", "inline"); s.release(a);
  const dbFile = join(root, "streams.sqlite"), before = [statSync(dbFile).mtimeMs, statSync(signal).mtimeMs, readdirSync(root)];
  const run = (args, env = {}) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", env: { ...process.env, ...env } });
  const view = JSON.parse(run(["--root", root, "--group", g, "--json"]));
  assert.equal(view.length, 1); const api = view[0].streams.find(r => r.stream === "api");
  assert.equal(api.role, "stream"); assert.equal(view[0].streams.find(r => r.stream === "pm").role, "pm");
  assert.equal(api.live, false); assert.equal(api.state, "waiting-for-approval");
  assert.equal(api.activity, "offline"); assert.equal(api.idleMs, undefined);
  assert.equal(api.pid, process.pid); assert.equal(api.pane, loc.pane); assert.equal(api.zellij, loc.zellij);
  assert.equal(api.unconfirmed, 1); assert.equal(api.pending, 1);
  for (const key of ["stateAgeMs", "heartbeatAgeMs", "oldestPendingAgeMs", "oldestUnconfirmedAgeMs"]) assert.ok(api[key] >= 0);
  const text = run(["--root", root]); assert.match(text, /offline.*waiting-for-approval/); assert.match(text, /unconfirmed 1.*not resent/);
  assert.match(text, /^ *api:/m); assert.match(text, /PM:/);
  assert.deepEqual([statSync(dbFile).mtimeMs, statSync(signal).mtimeMs, readdirSync(root)], before);
  const empty = join(dir, "no-such-root"); assert.deepEqual(JSON.parse(run(["--json"], { PI_CODING_AGENT_DIR: empty })), []);
  assert.equal(existsSync(empty), false); assert.equal(typeof defaultStreamRoot(), "string");
});

test("the reserved PM address cannot be joined as a stream", async t => {
  const { streamName } = await import("../shell/config/pi/extensions/streams/ui.ts");
  const { store, group } = fixture(t);
  for (const address of ["pm", " PM "]) {
    assert.throws(() => streamName(address), /reserved/);
    if (address !== "pm") assert.throws(() => store.register(group, address, "other", loc), /Reserved/);
  }
  assert.equal(streamName(" Api "), "api");
});

test("attempt-bound reports commit with the notification, not with delivery; reads and waits are precise", t => {
  const { store: s, root, group: g, pm: m, api: a, docs } = fixture(t);
  const raw = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => raw.close());
  const send = body => s.send(m, "api", body, "prompt", undefined, "goal").id;
  const id = send("first"), { batch } = s.claim(a);
  assert.equal(s.start(docs, id, batch), false);
  assert.equal(s.start(a, id, "wrong"), false);
  assert.equal(s.watchDispatch(m, id, "goal"), false);
  assert.equal(s.start(a, id, batch), true); s.receipt(a, batch);
  assert.equal(s.waiting(m, "goal"), false, "a simple relay requires explicit opt-in");
  assert.equal(s.watchDispatch(m, id, "other"), false);
  assert.equal(s.watchDispatch(m, id, "goal"), true);
  assert.equal(s.member(a).active, id); assert.equal(s.member(a).latest, undefined);
  assert.throws(() => s.result(m, "api", id), /running/);
  const first = { dispatch: id, batch, outcome: "idle", declared: "DONE", body: "证据".repeat(9000), created: Date.now() };
  raw.exec("CREATE TRIGGER fail BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'rollback'); END");
  assert.throws(() => s.finish(a, first), /rollback/);
  assert.equal(s.member(a).active, id); assert.equal(s.member(a).unread, 0);
  raw.exec("DROP TRIGGER fail");
  s.finish(a, first); s.finish(a, { ...first, body: "overwrite" });
  assert.equal(s.waiting(m, "goal"), true);
  const notice = s.claim(m); assert.equal(notice.messages.length, 1);
  assert.equal(s.waiting(m, "goal", notice.messages.map(x => x.id)), true);
  s.receipt(m, notice.batch); assert.equal(s.waiting(m, "goal"), false);
  const old = s.result(m, "api", id); assert.equal(old.assignment, "first"); assert.ok(old.truncated);
  assert.equal(Buffer.byteLength(old.body), 48 * 1024); assert.equal(old.body, "证据".repeat(8192));
  const next = send("second"), c = s.claim(a); s.start(a, next, c.batch); s.receipt(a, c.batch);
  assert.equal(s.member(a).active, next); assert.equal(s.member(a).latest.dispatch, id);
  s.finish(a, { ...first, dispatch: next, batch: c.batch, body: "new" });
  assert.equal(s.member(a).unread, 2); assert.equal(s.result(m, "api").body, "new");
  assert.throws(() => s.result(a, "api"), /PM/); assert.throws(() => s.result(m, "docs", undefined, old.id), /No/);
  assert.throws(() => s.result(m, "api", next, old.id), /No/);
  s.view(m, old.id); s.view(m, old.id); assert.equal(s.member(a).unread, 1);
  assert.equal(s.member(m).pending, 1);
  s.release(a); const replacement = s.register(g, "api", "replacement", loc);
  assert.equal(s.member(replacement).latest.previous, true);
  s.release(m); assert.throws(() => s.result(m, "api"), /PM/);
});

test("manual retry fences a late attempt; explicit shares are not dispatch reports", t => {
  const { store: s, group: g, pm: m, api: a } = fixture(t);
  const dispatch = s.send(m, "api", "check", "prompt").id, c = s.claim(a);
  s.start(a, dispatch, c.batch); s.resolve(a, c.batch, "retry");
  const retry = s.claim(a); s.start(a, dispatch, retry.batch); s.receipt(a, retry.batch);
  const result = { dispatch, batch: c.batch, outcome: "idle", body: "late", created: Date.now() };
  s.finish(a, result); assert.equal(s.member(m).pending, 0);
  s.finish(a, { ...result, batch: retry.batch, body: "actual" });
  const exact = s.member(a).latest.id;
  assert.throws(() => s.result(m, "api", dispatch), /attempts/);
  assert.equal(s.result(m, "api", dispatch, exact).body, "actual");
  s.share(a, "entry", "selected"); s.share(a, "entry", "different");
  assert.equal(s.member(m).pending, 2); assert.equal(s.result(m, "api").dispatch, null);
  assert.equal(s.result(m, "api").body, "selected");
  const group = s.ensureGroup(join(g, "other")), other = s.register(group, "pm", "other", loc);
  assert.throws(() => s.result(other, "api", undefined, exact), /No/);
});

test("an explicit retry starts a fresh card without changing the first frozen result", t => {
  const { store: s, pm: m, api: a } = fixture(t);
  const dispatch = s.send(m, "api", "work", "prompt", undefined, "req", { contract }).id;
  const { batch } = s.claim(a); assert.ok(s.start(a, dispatch, batch));
  s.checkpoint(a, batch, 0, "check", { evidence: ["first proof"] });
  s.finish(a, { dispatch, batch, body: "first", outcome: "idle", created: Date.now() });
  const first = s.member(a).latest.id;
  s.resolve(a, batch, "retry"); const retry = s.claim(a); assert.ok(s.start(a, dispatch, retry.batch));
  assert.equal(s.card(a, dispatch).card.rev, 0);
  s.checkpoint(a, retry.batch, 0, "check", { evidence: ["second proof"] });
  assert.deepEqual(s.result(m, "api", dispatch, first).card.evidence, ["first proof"]);
  assert.deepEqual(s.card(m, dispatch, "api").card.evidence, ["second proof"]);
  s.receipt(a, retry.batch);
  s.finish(a, { dispatch, batch: retry.batch, outcome: "idle", body: "second", created: Date.now() });
  s.view(m, first);
  assert.throws(() => s.send(m, "api", "", "continuation", undefined, "req",
    { afterResult: first, basis: "older proof" }), /result/);
  assert.equal(s.member(a).pending, 0);
});

test("same-session recovery and explicit leave distinguish a live watch from a stale owner", t => {
  const { store: s, group: g, pm: m, api: a } = fixture(t);
  const dispatch = s.send(m, a.stream, "work", "prompt", undefined, "goal").id, { batch } = s.claim(a);
  assert.ok(s.start(a, dispatch, batch)); s.receipt(a, batch); s.park(a, batch, "team goal");
  assert.ok(s.watchDispatch(m, dispatch, "goal")); s.release(a);
  const resumed = s.register(g, "api", a.session, loc);
  assert.equal(s.active(resumed).request, "team goal"); assert.ok(s.waiting(m, "goal"));
  s.finish(a, { dispatch, batch, body: "stale", outcome: "idle", created: Date.now() });
  assert.equal(s.member(m).pending, 0);
  s.forget(m); const pm = s.register(g, "pm", m.session, loc);
  assert.equal(s.waiting(pm, "goal"), false);
  s.finish(resumed, { dispatch, batch, body: "current", outcome: "blocked", created: Date.now() });
  assert.equal(s.result(pm, "api", dispatch).body, "current");
  s.release(resumed); const again = s.register(g, "api", a.session, loc);
  assert.equal(s.member(again).state, "blocked"); assert.equal(s.member(pm).pending, 1);
});

test("health scans persist each incident once, rearm on recovery, never retry or infer death from silence", t => {
  const { store: s, root, group: g, pm: m, api: a } = fixture(t);
  const raw = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => raw.close());
  const scan = () => { s.scan(m); s.scan(m); return s.member(m).pending; };
  assert.equal(scan(), 0);
  raw.exec("UPDATE members SET heartbeat=1 WHERE stream='api'"); assert.equal(scan(), 1);
  assert.ok(s.member(a).live); s.update(a); assert.equal(scan(), 0);
  raw.exec("UPDATE members SET heartbeat=1 WHERE stream='api'"); assert.equal(scan(), 1);
  s.update(a); const id = s.send(m, "api", "job", "prompt").id;
  raw.exec(`UPDATE messages SET created=1 WHERE id=${id}`); assert.equal(scan(), 1);
  const claim = s.claim(a); raw.exec(`UPDATE messages SET claimed_at=1 WHERE id=${id}`);
  assert.equal(scan(), 1); assert.equal(s.claim(a), undefined); assert.equal(s.unconfirmed(a).batch, claim.batch);
  s.receipt(a, claim.batch); assert.equal(scan(), 1, "delivery without a known start remains uncertain");
  s.release(a); assert.equal(scan(), 1);
  const resumed = s.register(g, "api", a.session, loc); s.event(resumed, `exit:${resumed.token}`, "offline (quit)"); s.release(resumed);
  assert.equal(scan(), 2);
  assert.deepEqual(s.claim(m).messages.map(x => x.body), [`#${id} received but start unknown; check the original pane`, "offline (quit)"]);
});

const contract = { goal: "Ship login", deliverable: "API", scope: "API tests only", accept: ["regression passes"] };
function autonomous(s, m, a, anchor) {
  const send = c => s.send(m, a.stream, "own this", "prompt", undefined, "request", { contract: c }, [], anchor);
  assert.throws(() => send({ ...contract, scope: "" }), /scope/);
  assert.throws(() => send({ ...contract, current: 3 }), /current/);
  const { id } = send(contract); assert.equal(send(contract).id, id);
  assert.throws(() => send({ ...contract, goal: "other" }), /writer/);
  const { batch } = s.claim(a); assert.ok(s.start(a, id, batch)); s.receipt(a, batch);
  return { batch, dispatch: id };
}

const project = { id: "project", uuid: "uuid", entry: "entry", hash: "hash", request: "request", cwd: "fixture" };
function openProject(s, m, a) {
  return s.send(m, a.stream, "own this", "prompt", undefined, project.request, { contract }, [], project).id;
}

test("project silence follows exact participants, not heartbeats, unrelated work or a replacement stream", async t => {
  const { store: s, root, group, pm, api, docs } = fixture(t);
  const { describeProject } = await import("../shell/config/pi/extensions/streams/ui.ts");
  const db = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => db.close());
  const summary = () => s.projectStatus(group);
  assert.equal(summary().status, "no project");
  const id = openProject(s, pm, api);
  s.update(docs, "busy");
  db.prepare("UPDATE members SET state_at=? WHERE stream='pm'").run(Date.now() - 620_000);
  db.prepare("UPDATE members SET state_at=? WHERE stream='api'").run(Date.now() - 310_000);
  s.update(api); s.update(pm);
  const queued = summary();
  assert.deepEqual(queued.participants.map(p => p.stream), ["pm", "api"]);
  assert.ok(queued.participants[0].idleMs >= 620_000); assert.equal(queued.participants[1].state, "queued");
  assert.ok(queued.quietMs >= 310_000 && queued.quietMs < 320_000);
  const run = (...args) => execFileSync(process.execPath, [cli, "--root", root, "--group", group, ...args], { encoding: "utf8" });
  const { goal: json, streams } = JSON.parse(run("--json"))[0];
  assert.ok(streams.find(r => r.stream === "pm").idleMs >= 620_000);
  const team = streams.find(r => r.stream === "api");
  assert.equal(team.activity, "queued"); assert.equal(team.idleMs, undefined);
  const text = run();
  assert.equal(describeProject(json), describeProject(queued)); assert.ok(text.includes(describeProject(json)));
  assert.match(text, /\bapi: queued/); assert.doesNotMatch(text, /\bapi: .*idle/);
  assert.doesNotMatch(JSON.stringify(json), /own this|session-api|Ship login|request|token|contract/);
  const { batch } = s.claim(api);
  assert.equal(summary().uncertain, true); assert.equal(summary().participants[1].idleMs, undefined);
  s.start(api, id, batch); s.receipt(api, batch, true);
  assert.equal(summary().quietMs, undefined);
  db.prepare("UPDATE members SET heartbeat=? WHERE stream='api'").run(Date.now() - 500_000);
  assert.equal(summary().uncertain, true); assert.equal(summary().participants[1].state, "heartbeat overdue");
  s.update(api, "busy"); assert.equal(summary().quietMs, undefined);
  s.release(api); const other = s.register(group, "api", "other", loc); s.update(other, "busy");
  assert.equal(summary().participants[1].state, "session changed"); assert.equal(summary().uncertain, true);
  assert.equal(s.waiting(pm, project.request), false);
  s.closeGoal(pm, project.id, "closed"); assert.equal(summary().status, "closed");
});

for (const mode of ["initial", "resumed", "stopped"]) test(`late start: ${mode} contract binds only its live PM request`, t => {
  const { store: s, pm, api } = fixture(t);
  const dispatch = openProject(s, pm, api), request = mode === "resumed" ? "next" : "request";
  if (mode === "resumed") s.resume(pm, s.goal(pm), request);
  if (mode === "stopped") s.closeGoal(pm, project.id, "stop");
  assert.equal(s.waiting(pm, request), false);
  const { batch } = s.claim(api);
  assert.equal(s.watchDispatch(pm, dispatch, request), false);
  assert.equal(s.start(api, dispatch, "wrong"), false);
  assert.equal(s.waiting(pm, request), false);
  assert.ok(s.start(api, dispatch, batch)); s.receipt(api, batch, true);
  const bound = mode !== "stopped";
  assert.equal(s.waiting(pm, request), bound);
  assert.equal(s.waiting(pm, request === "next" ? "request" : "next"), false);
  s.checkpoint(api, batch, 0, "ask", { coordinate: "Schema version?" });
  const question = s.claim(pm);
  if (bound) assert.equal(s.coordination(pm, request)[0].question, question.messages[0].id);
  assert.equal(s.waiting(pm, request, [question.messages[0].id]), bound);
  s.receipt(pm, question.batch);
  s.finish(api, { dispatch, batch, outcome: "blocked", body: "need schema", created: Date.now() });
  assert.equal(s.waiting(pm, request), bound);
  const report = s.claim(pm);
  assert.equal(s.waiting(pm, request, [question.messages[0].id]), false);
  assert.equal(s.waiting(pm, request, [report.messages[0].id]), bound);
  s.receipt(pm, report.batch); assert.equal(s.waiting(pm, request), false);
});

function participants(t) {
  const { store: s, pm, api, docs, root, group } = fixture(t);
  const db = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => db.close());
  const start = (o, id) => {
    const { batch } = s.claim(o); assert.ok(s.start(o, id, batch)); s.receipt(o, batch, true);
    return { dispatch: id, batch };
  };
  const a = start(api, openProject(s, pm, api));
  const d = start(docs, s.send(pm, "docs", "docs", "prompt", undefined, "request", { contract }).id);
  const send = (o, n) => s.message(o, o === pm ? "request" : o.stream === "api" ? a.batch : d.batch, n, o === pm ? "request" : o.stream);
  return { s, pm, api, docs, group, a, d, send, db };
}

test("live watches: a claimed ID must belong to this dispatch, even with other pending mail", t => {
  const { s, pm, api, docs, a, d, db } = participants(t);
  s.event(api, "one", "one", a.batch); s.event(docs, "two", "two", d.batch); s.share(docs, "manual", "share");
  const mail = s.claim(pm), [one, two, share] = mail.messages.map(m => m.id);
  s.event(docs, "three", "three", d.batch);
  assert.ok(s.waiting(pm, "request", [two], d.dispatch));
  assert.equal(s.waiting(pm, "request", [one, share], d.dispatch), false);
  assert.equal(s.waiting(pm, "request", []), false);
  s.receipt(pm, mail.batch); s.update(docs, "waiting");
  assert.equal(s.waiting(pm, "request", [two]), false);
  assert.ok(s.waiting(pm, "request", undefined, d.dispatch));
  s.receipt(pm, s.claim(pm).batch); assert.equal(s.waiting(pm, "request", undefined, d.dispatch), false);
  db.exec("BEGIN IMMEDIATE");
  try { assert.ok(s.watchDispatch(pm, a.dispatch, "request")); } finally { db.exec("ROLLBACK"); }
});

test("peer facts: quiet contexts stay read-only and duplicate facts do not re-signal", t => {
  const { s, api, docs, a, d, db, send } = participants(t);
  const fact = { action: "inform", target: "docs", text: "v2" }, answer = { action: "reply", target: "Q2", text: "yes" };
  const signals = t.mock.method(s, "signal", () => {}).mock;
  send(api, fact); send(api, fact); assert.equal(signals.callCount(), 1);
  send(api, { action: "ask", target: "docs", text: "updated?" }); assert.match(s.notes(docs, d.batch), /v2.*\n.*updated/);
  send(docs, answer); send(docs, answer); assert.equal(signals.callCount(), 3);
  assert.match(s.notes(api, a.batch), /yes/);
  db.exec("BEGIN IMMEDIATE");
  try { assert.equal(s.notes(api, a.batch), ""); assert.equal(s.notes(docs, d.batch), ""); }
  finally { db.exec("ROLLBACK"); }
  send(api, { action: "inform", target: "docs", text: "v3" }); s.release(docs);
  assert.match(s.notes(api, a.batch), /notice 3: unavailable/); assert.equal(s.notes(api, a.batch), "");
});

test("peer facts: only the addressed participant can answer; no changes to work, receipts or decisions", t => {
  const { s, pm, api, docs, group, a, d, send, db } = participants(t);
  const privateTeam = s.register(group, "other", "session-other", loc);
  const tables = ["messages", "dispatches", "attempts", "reports", "goals", "assignments", "cards", "notices", "decisions", "corrections", "streams", "oracle_runs", "allowances"];
  const state = () => tables.map(name => db.prepare(`SELECT * FROM ${name}`).all());
  const before = state(), ask = { action: "ask", target: "docs", text: "Which field?" }, answer = { action: "reply", target: "Q1", text: "column 3" };
  const roster = s.contacts(api, a.batch);
  assert.match(roster, /\bpm\b/); assert.match(roster, /\bdocs\b/); assert.match(roster, /other \(unavailable\)/);
  assert.doesNotMatch(s.contacts(api, a.batch, true), /session-|terminal_|fixture/);
  for (const n of [{}, { ...ask, inform: "yes" }, { ...ask, file: "x" }, { ...ask, sender: "pm" }, { ...ask, command: "x" },
    { ...ask, contract }, { ...ask, action: "dispatch" }, { action: "ask", target: "docs" }, { ...ask, text: "  " }, { ...ask, text: "界".repeat(342) },
    { action: "wait", target: 1 }, { action: "wait", target: "Q0" }, { action: "wait", target: "Q1", text: "extra" },
    { ...answer, target: "docs" }, { ...ask, target: "api" }, { ...ask, target: "other" }])
    assert.throws(() => send(api, n));
  assert.equal(db.prepare("SELECT count(*) AS n FROM exchanges").get().n, 0);
  assert.throws(() => send(privateTeam, ask)); assert.throws(() => s.message(api, d.batch, ask, "api"));
  assert.match(send(api, ask).text, /Q1: saved/); assert.match(send(api, ask).text, /Q1: saved/);
  assert.throws(() => send(api, { action: "wait", target: "Q1", text: "extra" }), /Omit text/);
  assert.equal(s.questionWait(api, a.batch, "api"), undefined);
  assert.throws(() => send(docs, answer)); assert.equal(s.notes(pm, "request"), "");
  assert.match(s.notes(docs, d.batch), /api asks Q1/); assert.match(send(api, ask).text, /presented/);
  assert.throws(() => send(pm, answer)); assert.throws(() => send(api, answer)); assert.throws(() => send(docs, { action: "wait", target: "Q1" }));
  assert.deepEqual(send(docs, answer), send(docs, answer)); assert.throws(() => send(docs, { ...answer, text: "changed" }));
  assert.match(send(api, { action: "wait", target: "Q1" }).text, /column 3/); assert.equal(s.questionWait(api, a.batch, "api"), undefined);
  assert.equal(s.notes(api, a.batch), ""); assert.equal(s.notes(docs, d.batch), "");
  assert.match(send(pm, { action: "inform", target: "docs", text: "published" }).text, /saved/);
  assert.match(s.notes(docs, d.batch), /published/); assert.equal(s.notes(docs, d.batch), "");
  assert.deepEqual(state(), before); assert.equal(s.claim(pm), undefined); assert.equal(s.claim(docs), undefined);
});

test("peer facts: an empty passive inbox never contends with a writer, including in a different project", t => {
  const { s, pm, api, docs, a, d, send, db } = participants(t);
  const group = s.ensureGroup("another-project"), otherPM = s.register(group, "pm", "other-pm", loc);
  const other = s.register(group, "docs", "other-docs", loc);
  const dispatch = s.send(otherPM, "docs", "own this", "prompt", undefined, "r2", { contract }, [], { ...project, id: "p2", request: "r2" }).id;
  const { batch } = s.claim(other); assert.ok(s.start(other, dispatch, batch)); s.receipt(other, batch, true);
  send(api, { action: "ask", target: "docs", text: "schema" });
  assert.match(s.notes(docs, d.batch), /schema/); assert.equal(s.notes(other, batch), "");
  assert.throws(() => s.message(other, batch, { action: "reply", target: "Q1", text: "wrong project" }, "docs"), /No matching/);
  s.finish(api, { ...a, created: Date.now(), outcome: "idle", declared: "DONE", body: "done" });
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const receiver of [pm, api, other]) assert.equal(s.reserveQuestion(receiver, () => true), undefined);
  } finally { db.exec("ROLLBACK"); }
});

test("peer facts: only one wait, no mutual waits, exactly one consumption after a same-session reload", t => {
  const { s, api, docs, group, a, d, send } = participants(t);
  send(api, { action: "ask", target: "docs", text: "schema" }); send(docs, { action: "ask", target: "api", text: "version" }); send(api, { action: "ask", target: "pm", text: "path" });
  assert.ok(send(api, { action: "wait", target: "Q1" }).parked);
  assert.throws(() => send(docs, { action: "wait", target: "Q2" }), /mutual/); assert.throws(() => send(api, { action: "wait", target: "Q3" }), /waiting/);
  assert.equal(s.questionWait(api, a.batch, "api", 1), undefined);
  s.release(api); const same = s.register(group, api.stream, api.session, loc);
  assert.equal(s.questionWait(api, a.batch, "api"), undefined); assert.equal(s.questionWait(same, a.batch, "other"), undefined);
  assert.match(s.notes(docs, d.batch), /schema/); send(docs, { action: "reply", target: "Q1", text: "v3" });
  assert.ok(s.questionWait(same, a.batch, "api").ready); assert.equal(s.questionWait(same, a.batch, "api", 2), undefined);
  assert.doesNotMatch(s.notes(same, a.batch), /v3/);
  assert.ok(s.questionWait(same, a.batch, "api", 1)); assert.equal(s.questionWait(same, a.batch, "api", 1), undefined);
  assert.match(s.notes(same, a.batch), /v3/); assert.doesNotMatch(s.notes(same, a.batch), /v3/);
});

for (const cause of ["expired", "replaced", "heartbeat", "review"]) test(`peer facts: ${cause} ends only the exact question wait`, t => {
  const { s, api, docs, group, a, d, send, db } = participants(t);
  send(api, { action: "ask", target: "docs", text: "schema" }); assert.ok(send(api, { action: "wait", target: "Q1" }).parked);
  if (cause === "expired") db.exec("UPDATE exchanges SET deadline=1");
  if (cause === "heartbeat") db.exec("UPDATE members SET heartbeat=1 WHERE stream='docs'");
  if (cause === "review") s.update(docs, "needs review");
  if (cause === "replaced") {
    s.release(docs); const other = s.register(group, "docs", "another-session", loc);
    assert.equal(s.notes(other, d.batch), ""); assert.throws(() => send(other, { action: "reply", target: "Q1", text: "false" }));
  }
  assert.equal(s.notes(docs, d.batch), ""); assert.throws(() => send(docs, { action: "reply", target: "Q1", text: "late" }));
  assert.ok(s.questionWait(api, a.batch, "api", 1)); assert.match(s.notes(api, a.batch), /no answer/);
  assert.equal(s.active(api).batch, a.batch); assert.equal(s.questionWait(api, a.batch, "api"), undefined);
});

test("peer facts: a project decision and generation replacement cannot be satisfied by a note", t => {
  const { s, pm, api, docs, a, d, send, db } = participants(t);
  s.checkpoint(api, a.batch, 0, "conflict", { coordinate: "schema conflict", waitingFor: "PM decision" });
  const original = s.card(api, a.dispatch);
  send(api, { action: "ask", target: "pm", text: "manifest?" }); s.notes(pm, "request"); send(pm, { action: "reply", target: "Q1", text: "v3" });
  assert.match(s.notes(api, a.batch), /v3/); assert.deepEqual(s.card(api, a.dispatch), original);
  assert.ok(original.card.pmWait); assert.equal(original.reply, undefined);
  send(api, { action: "ask", target: "docs", text: "old" });
  s.suspend(pm, s.goal(pm)); assert.equal(s.notes(docs, d.batch), ""); assert.throws(() => send(api, { action: "wait", target: "Q2" }));
  s.resume(pm, s.goal(pm), "fresh"); assert.equal(s.notes(docs, d.batch), ""); assert.throws(() => send(api, { action: "wait", target: "Q2" }));
  assert.throws(() => send(pm, { action: "ask", target: "docs", text: "old request" }));
  s.closeGoal(pm, project.id, "stop"); assert.throws(() => send(api, { action: "ask", target: "docs", text: "closed" }));
});

test("peer facts: a highly escaped note cannot block a whole page, and a published fact survives sender settlement", t => {
  const { s, api, docs, a, d, send } = participants(t);
  assert.throws(() => send(api, { action: "ask", target: "docs", text: "a" + "\x01".repeat(1023) }), /1 KiB/);
  send(api, { action: "inform", target: "docs", text: "Manifest v3 ready" });
  s.finish(api, { ...a, created: Date.now(), outcome: "idle", declared: "DONE", body: "done" });
  assert.match(s.notes(docs, d.batch), /Manifest v3 ready/); assert.equal(s.notes(docs, d.batch), "");
});

for (const cause of ["reload", "expired", "closed", "suspended", "fresh"]) test(`peer facts: PM ${cause} during a stream wait`, t => {
  const { s, pm, group, api, a, send, db } = participants(t);
  send(api, { action: "ask", target: "pm", text: "Version?" }); send(api, { action: "wait", target: "Q1" }); s.park(api, a.batch, "api");
  const wait = id => s.questionWait(api, a.batch, "api", id);
  if (cause === "reload" || cause === "expired") {
    s.release(pm); assert.equal(wait().ready, false);
    if (cause === "reload") {
      const again = s.register(group, "pm", pm.session, { ...loc, reload: pm.token });
      assert.match(s.notes(again, "request"), /Version/); s.message(again, "request", { action: "reply", target: "Q1", text: "v3" }, "request");
      assert.equal(wait(1).ready, true); return;
    }
    db.exec("UPDATE exchanges SET deadline=1");
  } else if (cause === "closed") s.closeGoal(pm, project.id, "stopped");
  else if (cause === "suspended") s.suspend(pm, s.goal(pm));
  else s.resume(pm, s.goal(pm), "new");
  assert.ok(wait().retired); assert.equal(wait(1), undefined); assert.equal(s.notes(api, a.batch), "");
});

test("peer facts: bounded whole notices, no work for a settled recipient or late replies to a settled sender", t => {
  const { s, api, docs, a, d, send, db } = participants(t);
  for (let i = 1; i <= 8; i++) send(api, { action: "inform", target: "docs", text: `${i}${"界".repeat(341)}` });
  const pages = [1,2,3].map(() => s.notes(docs, d.batch));
  assert.ok(pages.every(p => Buffer.byteLength(p) <= 4096)); assert.equal(pages.join("").split("界".repeat(341)).length, 9);
  assert.equal(s.notes(docs, d.batch), "");
  send(api, { action: "ask", target: "docs", text: "one" }); send(api, { action: "ask", target: "docs", text: "two" });
  s.finish(docs, { ...d, created: Date.now(), outcome: "idle", declared: "DONE", body: "done" });
  assert.throws(() => send(api, { action: "inform", target: "docs", text: "late" }), /Not delivered/);
  assert.throws(() => send(docs, { action: "ask", target: "api", text: "new" }));
  const pick = () => s.reserveQuestion(docs, () => true);
  assert.equal(pick().id, 9); assert.equal(pick().id, 10); assert.equal(pick(), undefined);
  assert.match(s.notes(docs, d.batch, 9), /one/); assert.doesNotMatch(s.notes(docs, d.batch, 9), /two/);
  s.unanswered(docs, 9); assert.match(send(api, { action: "wait", target: "Q9" }).text, /no answer/);
  s.finish(api, { ...a, created: Date.now(), outcome: "idle", declared: "DONE", body: "done" });
  assert.throws(() => s.message(docs, d.batch, { action: "reply", target: "Q10", text: "late" }, "docs", 10));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM attempts").get().n, 2);
});

test("project resume checks every receipt atomically and preserves one live writer", t => {
  const { store: s, pm: m, api: a, docs, root } = fixture(t);
  const first = openProject(s, m, a), api = s.claim(a);
  s.start(a, first, api.batch); s.receipt(a, api.batch);
  const second = s.send(m, docs.stream, "docs", "prompt", undefined, "request", { contract }).id;
  const uncertain = s.claim(docs);
  s.suspend(m, s.goal(m)); const suspended = s.goal(m);
  assert.equal(suspended.status, "suspended");
  const correct = request => s.correct(m, a.stream, first, request, "v3 verified");
  assert.throws(() => correct("request"), /authority/);
  const db = new DatabaseSync(join(root, "streams.sqlite"), { readOnly: true }); t.after(() => db.close());
  const watches = () => db.prepare("SELECT watching FROM dispatches ORDER BY id").all().map(r => r.watching);
  assert.throws(() => s.checkResume(m, project.id), /ownership and receipt/);
  assert.throws(() => s.resume(m, suspended, "fresh"), /ownership and receipt/);
  assert.deepEqual(watches(), [null, null]); assert.deepEqual(s.goal(m), suspended);
  assert.ok(s.start(docs, second, uncertain.batch)); s.receipt(docs, uncertain.batch);
  s.checkResume(m, project.id); assert.deepEqual(watches(), [null, null]);
  const fresh = s.resume(m, suspended, "fresh");
  assert.equal(fresh.coordination, "fresh"); assert.equal(fresh.request, "request");
  assert.deepEqual(watches(), [api.batch, uncertain.batch]); assert.ok(s.waiting(m, "fresh")); assert.ok(!s.waiting(m, "request"));
  assert.throws(() => s.resume(m, suspended, "again"), /changed/);
  assert.throws(() => s.send(m, "api", "other", "prompt", undefined, "fresh", { contract }), /writer/);
  assert.throws(() => s.send(m, "api", "other", "prompt", undefined, "request", { contract }), /authority/);
  assert.throws(() => correct("request"), /authority/);
  assert.equal(correct("fresh"), "saved");
  s.checkpoint(a, api.batch, 0, "proof", { evidence: ["new evidence"] });
  s.closeGoal(m, project.id, "stop");
  assert.throws(() => correct("fresh"), /outside the active project/);
});

test("a pending PM gap follows the active goal, not its old request or the next project", t => {
  const { store: s, pm, api, docs } = fixture(t);
  const dispatch = openProject(s, pm, api), { batch } = s.claim(api);
  s.start(api, dispatch, batch); s.receipt(api, batch);
  s.finish(api, { dispatch, batch, body: "partial", outcome: "blocked", created: Date.now() });
  const result = s.result(pm, "api").id; s.view(pm, result);
  s.decide(pm, "request", { result, disposition: "pending", basis: "reviewed", gap: "missing v3" });
  s.suspend(pm, s.goal(pm)); assert.deepEqual(s.coordination(pm, "request"), []);
  s.resume(pm, s.goal(pm), "fresh");
  assert.deepEqual(s.coordination(pm, "request"), []);
  assert.equal(s.coordination(pm, "fresh")[0].gap, "missing v3");
  s.closeGoal(pm, project.id, "stop");
  s.send(pm, docs.stream, "other", "prompt", undefined, "next", { contract }, [], { ...project, id: "other", request: "next" });
  assert.deepEqual(s.coordination(pm, "fresh"), []);
  assert.deepEqual(s.coordination(pm, "next").map(t => [t.stream, t.gap]), [["docs", undefined]]);
});

test("project resume refuses a replacement stream and a replacement PM cannot reclaim suspension", t => {
  const { store: s, pm: m, api: a, group } = fixture(t);
  const dispatch = openProject(s, m, a), { batch } = s.claim(a);
  s.start(a, dispatch, batch); s.receipt(a, batch);
  s.finish(a, { dispatch, batch, body: "waiting", outcome: "blocked", created: Date.now() });
  s.suspend(m, s.goal(m)); const prior = s.goal(m); s.release(m);
  const reopened = s.register(group, "pm", m.session, loc); assert.equal(s.goal(reopened).status, "suspended");
  assert.throws(() => s.resume(m, prior, "old-owner"), /changed/);
  s.release(a); s.register(group, a.stream, "other", loc);
  assert.throws(() => s.resume(reopened, s.goal(reopened), "fresh"), /ownership and receipt/);
  s.release(reopened); const replacement = s.register(group, "pm", "different-session", loc);
  assert.equal(s.goal(replacement), undefined); s.release(replacement);
  assert.equal(s.goal(s.register(group, "pm", m.session, loc)).status, "closed");
});

test("only a settled decision retires the exact result wake, not shares or coordination requests", t => {
  const { store: s, pm: m, api: a } = fixture(t);
  const job = autonomous(s, m, a);
  s.checkpoint(a, job.batch, 0, "ask", { evidence: ["proof"], done: [1], coordinate: "Choose release window" });
  s.finish(a, { ...job, outcome: "idle", declared: "DONE", body: "idle", created: Date.now() });
  const result = s.result(m, "api").id;
  s.share(a, "entry", "offline (quit)"); s.view(m, result); s.scan(m);
  assert.equal(s.member(m).pending, 3);
  s.decide(m, "request", { result, disposition: "pending", basis: "reviewed", gap: "confirm proof" });
  s.scan(m); assert.equal(s.member(m).pending, 3);
  s.decide(m, "request", { result, disposition: "accepted", basis: "proof verified", conclusion: "Finished." });
  const messages = s.claim(m).messages;
  assert.equal(messages.length, 2); assert.match(messages[0].body, /coordination needed/); assert.match(messages[1].body, /human-selected share/);
  assert.equal(s.result(m, "api", job.dispatch).body, "idle");
});

test("a resolved dialog cannot keep the PM parked after acceptance", t => {
  const { store: s, pm: m, api: a } = fixture(t);
  const job = autonomous(s, m, a); assert.ok(s.watchDispatch(m, job.dispatch, "request"));
  s.update(a, "waiting"); s.event(a, "dialog:ask", "waiting for a human in the original pane", job.batch);
  s.checkpoint(a, job.batch, 0, "proof", { done: [1], evidence: ["proof"] });
  s.finish(a, { ...job, outcome: "idle", declared: "DONE", body: "tested", created: Date.now() });
  const result = s.result(m, "api").id; s.view(m, result);
  s.decide(m, "request", { result, disposition: "accepted", basis: "verified", conclusion: "Finished." });
  assert.equal(s.waiting(m, "request"), false); assert.equal(s.claim(m), undefined);
});

test("closed goal withdraws transient alerts, not an outstanding decision or a late delivery", t => {
  const { store: s, pm: m, api: a, dir } = fixture(t);
  const job = autonomous(s, m, a, project);
  s.update(a, "waiting"); s.event(a, "dialog:1", "waiting for a human in the original pane", job.batch);
  s.checkpoint(a, job.batch, 0, "ask", { waitingFor: "API revision", coordinate: "Decide revision" });
  s.closeGoal(m, project.id, "replaced"); s.scan(m);
  assert.equal(s.member(m).pending, 1);
  s.finish(a, { ...job, outcome: "blocked", body: "Need revision", created: Date.now() });
  const messages = s.claim(m).messages;
  assert.equal(messages.length, 2); assert.match(messages[0].body, /Decide revision/); assert.match(messages[1].body, /Need revision/);
});

test("a live autonomous writer fences ordinary nudges, including before start, not other streams", t => {
  const { store: s, pm: m, api: a } = fixture(t);
  const send = () => s.send(m, "api", "own it", "prompt", undefined, "req", { contract });
  const { id } = send();
  const nudge = () => s.send(m, "api", "progress?", "prompt", "repeat", "req");
  assert.throws(nudge, /writer/); assert.equal(send().id, id);
  const { batch } = s.claim(a); assert.ok(s.start(a, id, batch)); s.receipt(a, batch);
  assert.throws(nudge, /writer/); assert.equal(s.member(a).pending, 0);
  assert.ok(s.send(m, "docs", "independent", "prompt").id);
  s.finish(a, { batch, dispatch: id, outcome: "idle", created: Date.now(), body: "done" });
  assert.ok(nudge().id);
});

test("a revoked attempt is not a writer, even without a report; an actual reload keeps the writer", t => {
  const { store: s, group, pm: m, api: a } = fixture(t);
  const job = autonomous(s, m, a);
  const send = () => s.send(m, a.stream, "new work", "prompt", undefined, "next", { contract });
  s.release(a);
  const resumed = s.register(group, a.stream, a.session, loc);
  assert.throws(send, /writer/);
  s.release(resumed);
  const next = s.register(group, a.stream, "replacement", loc);
  const sent = send();
  assert.deepEqual(send(), sent);
  assert.equal(s.member(next).pending, 1);
  const { batch, messages } = s.claim(next);
  assert.equal(messages[0].id, sent.id);
  s.finish(resumed, { ...job, outcome: "idle", body: "late", created: Date.now() });
  assert.throws(() => s.result(m, a.stream, job.dispatch), /No matching report/);
  assert.equal(s.detail(group, job.dispatch).state, "received");
  assert.equal(s.member(next).latest, undefined);
  // Even with a clean latest result, scanning all history used to rediscover the older revoked writer.
  assert.ok(s.start(next, sent.id, batch)); s.receipt(next, batch);
  s.finish(next, { dispatch: sent.id, batch, outcome: "idle", declared: "DONE", body: "verified", created: Date.now() });
  s.release(next);
  const fresh = s.register(group, a.stream, "fresh", loc);
  assert.equal(s.member(fresh).latest.dispatch, sent.id);
  const third = s.send(m, a.stream, "independent work", "prompt", undefined, "third", { contract });
  assert.equal(s.claim(fresh).messages[0].id, third.id);
});

test("an old recipient's unclaimed contract cannot strand the next session or replay later", t => {
  const { store: s, group, pm: m, api: a } = fixture(t);
  const old = s.send(m, a.stream, "old work", "prompt", undefined, "old", { contract });
  s.release(a);
  const next = s.register(group, a.stream, "replacement", loc);
  assert.equal(s.claim(next), undefined);
  const duplicate = () => s.send(m, a.stream, "old work", "prompt", undefined, "new", { contract });
  assert.deepEqual(duplicate(), { id: old.id, state: "pending", previous: true });
  const update = () => s.correct(m, a.stream, old.id, "old", "v3 verified");
  assert.throws(update, /stream session changed/);
  const sent = s.send(m, a.stream, "new task", "prompt", undefined, "new", { contract });
  assert.deepEqual(duplicate(), { id: old.id, state: "held", previous: true });
  assert.throws(update, /held.*do not resend/i);
  assert.equal(s.detail(group, old.id).state, "held");
  assert.equal(s.member(next).pending, 1);
  const { batch, messages } = s.claim(next);
  assert.equal(messages[0].id, sent.id); assert.ok(s.start(next, sent.id, batch)); s.receipt(next, batch);
  s.finish(next, { dispatch: sent.id, batch, outcome: "idle", body: "finished", created: Date.now() });
  s.release(next);
  const restored = s.register(group, a.stream, a.session, loc);
  assert.equal(s.claim(restored), undefined);
  assert.equal(s.result(m, a.stream).dispatch, sent.id);
});

test("a replacement cannot bypass an unconfirmed claim or a genuinely unknown start", t => {
  const { store: s, group, pm: m, api: a, docs } = fixture(t);
  const send = body => s.send(m, a.stream, body, "prompt", undefined, "new", { contract });
  const old = send("old work"); s.claim(a);
  s.release(a); const next = s.register(group, a.stream, "replacement", loc);
  assert.throws(() => send("new work"), /writer.*#1.*unconfirmed.*\/streams/i);
  assert.equal(s.detail(group, old.id).state, "claimed");
  assert.equal(s.claim(next), undefined);
  const id = s.send(m, "docs", "new docs", "prompt").id;
  s.receipt(docs, s.claim(docs).batch);
  assert.throws(() => s.send(m, "docs", "write", "prompt", undefined, "new", { contract }), /writer.*#2.*unknown/i);
  assert.equal(s.member(docs).unknown, id);
});

test("an unconfirmed contract can only be retried in its original session, not silently requeued elsewhere", async t => {
  const { streamsMenu } = await import("../shell/config/pi/extensions/streams/ui.ts");
  const { store: s, group, pm: m, api: a } = fixture(t);
  const old = s.send(m, a.stream, "old", "prompt", undefined, "old", { contract });
  const { batch } = s.claim(a);
  s.release(a); const next = s.register(group, a.stream, "replacement", loc);
  assert.throws(() => s.resolve(next, batch, "retry"), /original session/);
  let confirmed = false;
  const ui = {
    select: async (_, options) => options.find(label => label === "Check unconfirmed delivery" || label === "Verified not run (do not retry)"),
    confirm: async () => confirmed,
  };
  const repair = () => streamsMenu({}, { ui, isIdle: () => true }, s, next, { args: "" });
  await repair(); assert.equal(s.detail(group, old.id).state, "claimed");
  confirmed = true; await repair();
  assert.equal(s.detail(group, old.id).state, "held");
  assert.equal(s.claim(next), undefined);
  const sent = s.send(m, a.stream, "new", "prompt", undefined, "new", { contract });
  assert.equal(s.claim(next).messages[0].id, sent.id);
});

test("a committed start cannot be set aside as never run, even after replacement", t => {
  const { store: s, group, pm: m, api: a } = fixture(t);
  const { id } = s.send(m, a.stream, "old", "prompt", undefined, "old", { contract });
  const { batch } = s.claim(a); assert.ok(s.start(a, id, batch));
  s.release(a); const next = s.register(group, a.stream, "replacement", loc);
  assert.equal(s.repairOption(next, s.unconfirmed(next)), undefined);
  assert.throws(() => s.resolve(next, batch, "held"), /started/);
  assert.equal(s.detail(group, id).state, "claimed");
  s.resolve(next, batch, "received");
  assert.ok(s.send(m, a.stream, "new", "prompt", undefined, "new", { contract }).id);
  assert.equal(s.member(next).latest, undefined);
});

test("an explicit retry still in the queue when Data changes sessions cannot strand the next task", t => {
  const { store: s, group, pm: m, api: a } = fixture(t);
  const old = s.send(m, a.stream, "old", "prompt", undefined, "old", { contract });
  const { batch } = s.claim(a);
  s.resolve(a, batch, "retry");
  s.release(a); const next = s.register(group, a.stream, "replacement", loc);
  assert.equal(s.claim(next), undefined);
  const sent = s.send(m, a.stream, "new", "prompt", undefined, "new", { contract });
  assert.equal(s.detail(group, old.id).state, "held");
  assert.equal(s.claim(next).messages[0].id, sent.id);
});

test("acceptance needs a current exact report; only a conclusion finishes the stream", t => {
  const { store: s, group, pm: m, api: a } = fixture(t);
  const j = autonomous(s, m, a), open = () => s.stream(group, "api").status;
  s.checkpoint(a, j.batch, 0, "p", { add: ["regression"], done: [1], evidence: ["revision 2"] });
  s.finish(a, { ...j, outcome: "idle", declared: "DONE", body: "STATUS:DONE", created: Date.now() });
  const result = s.result(m, "api").id; s.view(m, result);
  const decision = { result, disposition: "accepted", basis: "Verified revision 2" };
  assert.throws(() => s.decide(m, "different", decision), /goal/);
  assert.throws(() => s.decide(m, "request", decision), /unfinished/);
  const { id } = s.send(m, "api", "", "continuation", undefined, "request", { afterResult: result, basis: "Verified revision 2" });
  const { batch } = s.claim(a); s.start(a, id, batch); s.receipt(a, batch);
  s.checkpoint(a, batch, 0, "verify", { done: [2], evidence: ["regression passed"] });
  s.finish(a, { batch, dispatch: id, outcome: "idle", declared: "DONE", body: "STATUS:DONE", created: Date.now() });
  decision.result = s.result(m, "api").id; s.view(m, decision.result);
  for (const invalid of [{ gap: "still waiting" }, { conclusion: "界".repeat(200) }])
    assert.throws(() => s.decide(m, "request", { ...decision, ...invalid }));
  const gap = "Verify output\nSTATUS:DONE " + "输入".repeat(1000);
  s.decide(m, "request", { result: decision.result, disposition: "pending", basis: "PM-only detail", gap });
  const pending = s.coordination(m, "request").at(-1);
  assert.equal(pending.gap, gap); assert.equal(pending.basis, undefined);
  assert.deepEqual(s.coordination(m, "different"), []);
  s.decide(m, "request", decision);
  assert.equal(s.coordination(m, "request").at(-1).gap, undefined); assert.equal(open(), "open");
  assert.throws(() => s.decide(m, "request", { ...decision, disposition: "pending", gap: "reopen" }), /settled/);
  assert.throws(() => s.decide(m, "request", decision), /settled/);
  s.decide(m, "request", { ...decision, basis: "Read regression evidence", conclusion: "API works." });
  assert.equal(open(), "done"); assert.equal(s.stream(group, "api").conclusion, "API works.");
  assert.throws(() => s.decide(m, "request", { ...decision, conclusion: "Again." }), /settled/);
});

test("a review the user asked for blocks finishing the stream, not an earlier stage", t => {
  const { store: s, group, pm: m } = fixture(t);
  s.openStream(m, "request", { name: "W1", title: "Login", ask: "Check login and have Oracle review it.", deliverable: "API", folder: "" }, project);
  const w = s.register(group, "W1", "session-w1", loc);
  const { id } = s.send(m, "W1", "Verify", "prompt", undefined, "request", { contract });
  const { batch } = s.claim(w); s.start(w, id, batch); s.receipt(w, batch);
  s.checkpoint(w, batch, 0, "proof", { done: [1], evidence: ["proof"] });
  s.finish(w, { batch, dispatch: id, outcome: "idle", declared: "DONE", created: Date.now(), body: "tests pass" });
  const { id: result } = s.result(m, "W1"); s.view(m, result);
  const decide = extra => s.decide(m, "request", { result, disposition: "accepted", basis: "Verified", ...extra });
  decide({}); assert.throws(() => decide({ conclusion: "Works." }), /Oracle/); assert.equal(s.stream(group, "W1").status, "open");
  decide({ conclusion: "Works.", oracleNotRequired: "The user withdrew it" }); assert.equal(s.stream(group, "W1").status, "done");
});

for (const witnessed of [false, true]) test(`a required Oracle cannot be waived by the PM; witnessed=${witnessed}`, t => {
  const { store: s, pm: m, api: a } = fixture(t);
  const { id } = s.send(m, "api", "Verify API", "prompt", undefined, "req", { contract: { ...contract, oracle: true } });
  const { batch } = s.claim(a); s.start(a, id, batch); s.receipt(a, batch);
  s.checkpoint(a, batch, 0, "proof", { done: [1], evidence: ["reviewed"] });
  s.finish(a, { batch, dispatch: id, outcome: "idle", declared: "DONE", created: Date.now(), body: "Oracle passed", oracleRun: witnessed ? "run-1" : undefined });
  const report = s.result(m, "api"); s.view(m, report.id);
  const decide = () => s.decide(m, "req", { result: report.id, disposition: "accepted", basis: "Verified", conclusion: "Finished.", oracleNotRequired: "unnecessary" });
  if (witnessed) { assert.equal(report.oracleRun, "run-1"); decide(); }
  else assert.throws(decide, /Oracle/);
});

test("registered read allowance is shared across a request, never reissued per assignment", t => {
  const { store: s, pm: m, api: a, docs, root } = fixture(t);
  const other = openStore(root); t.after(() => other.close());
  s.budget(m, "request", "previous.json", 1, "*");
  s.charge(m, "request", "previous.json");
  const j = autonomous(s, m, a);
  s.budget(m, "request", "previous.json", 1, "*");
  assert.throws(() => s.budget(m, "request", "previous.json", 2, "*"));
  assert.throws(() => other.charge(a, j.batch, "previous.json"), /exhausted/);
  assert.throws(() => other.charge(docs, j.batch, "previous.json"), /assignment/);
  other.charge(a, j.batch, "unrelated.csv");
  assert.deepEqual(s.allowances(a, j.batch), [{ path: "previous.json", owner: "*", cap: 1, used: 1, remaining: 0 }]);
  assert.deepEqual(s.allowances(m, "new"), []);
});

test("contract delivery is bound to the original session", t => {
  const { store: s, root, group, pm: m, api: a, docs } = fixture(t);
  const db = new DatabaseSync(join(root, "streams.sqlite")); t.after(() => db.close());
  const job = autonomous(s, m, a);
  const queued = s.send(m, "docs", "verify", "prompt", undefined, "request", { contract });
  s.release(docs);
  const replacement = s.register(group, "docs", "another session", loc);
  assert.equal(s.claim(replacement), undefined);
  assert.equal(s.detail(group, queued.id).state, "pending");
});

test("a stream finishes ready work without its PM and resumes every frozen open item on one fact", t => {
  t.mock.timers.enable({ apis: ["Date"] });
  const { store: s, group, pm: m, api: a } = fixture(t);
  const j = autonomous(s, m, a);
  s.release(m);
  s.checkpoint(a, j.batch, 0, "work", { add: ["verify v1", "verify v2"], current: 2 });
  t.mock.timers.tick(3_600_000); s.update(a);
  s.checkpoint(a, j.batch, 1, "progress", { done: [2], evidence: ["v1 passed"], waitingFor: "schema" });
  assert.equal(s.status(group).find(r => r.stream === m.stream).pending, 0);
  s.finish(a, { ...j, outcome: "blocked", declared: "BLOCKED", body: "missing schema", created: Date.now() });
  const owner = s.register(group, m.stream, m.session, loc), r = s.result(owner, a.stream);
  s.view(owner, r.id);
  const resume = extra => s.send(owner, a.stream, "", "continuation", undefined, "request",
    { afterResult: r.id, basis: "Schema v2 verified", ...extra });
  assert.throws(() => resume({ gap: "different outcome" }), /DONE/);
  assert.throws(() => resume({ remaining: [1] }), /remaining/);
  const next = resume();
  assert.match(s.detail(group, next.id).body, /1,3.*Schema v2 verified/s);
  const { card } = s.card(owner, next.id, a.stream);
  assert.deepEqual(card.todo, ["API", "verify v1", "verify v2"]);
  assert.deepEqual(card.done, [2]); assert.equal(card.current, 1);
  assert.deepEqual(card.evidence, ["v1 passed"]);
});

test("an evidenced integration gap returns only the unaccepted deliverable and needs new proof", t => {
  const { store: s, group, pm: m, api: a } = fixture(t);
  const finish = (job, proof) => {
    s.checkpoint(a, job.batch, 0, "verified", { add: ["local regression"], done: [1, 2], evidence: [proof] });
    s.finish(a, { ...job, outcome: "idle", declared: "DONE", body: "local tests pass", created: Date.now() });
    return s.result(m, a.stream);
  };
  const first = finish(autonomous(s, m, a), "local v1");
  const fact = { gap: "Login returns 500 instead of 200", basis: "integration run 28" };
  const fix = (r, args = fact) => s.send(m, a.stream, "", "continuation", undefined, "request", { afterResult: r.id, ...args });
  assert.throws(() => fix(first), /result/); s.view(m, first.id);
  s.decide(m, "request", { result: first.id, disposition: "pending", gap: fact.gap, basis: "PM-only detail" });
  assert.equal(s.coordination(m, "request")[0].gap, fact.gap);
  assert.throws(() => fix(first, { basis: fact.basis }), /gap/);
  assert.throws(() => fix(first, { ...fact, basis: "" }), /basis/);
  const next = fix(first);
  assert.equal(fix(first).id, next.id); assert.equal(s.member(a).pending, 1);
  assert.throws(() => fix(first, { ...fact, gap: "different" }), /Conflicting/);
  const body = s.detail(group, next.id).body;
  assert.ok(body.includes(fact.gap) && body.includes(fact.basis)); assert.doesNotMatch(body, /PM-only detail/);
  assert.equal(s.coordination(m, "request")[0].disposition, "continued");
  assert.ok(s.coordination(m, "request").every(task => task.gap === undefined));
  const { batch } = s.claim(a); s.start(a, next.id, batch); s.receipt(a, batch);
  const { contract: original, card } = s.card(a, next.id);
  assert.deepEqual(original, first.contract); assert.deepEqual(card.todo, [contract.deliverable]);
  assert.deepEqual(card.done, []); assert.deepEqual(card.evidence, []);
  assert.deepEqual(s.result(m, a.stream, undefined, first.id).card, first.card);
  const second = finish({ dispatch: next.id, batch }, "local v2"); s.view(m, second.id);
  assert.throws(() => fix(second), /unchanged/i);
  s.decide(m, "request", { result: second.id, disposition: "accepted", basis: "run 29 passed", conclusion: "Finished." });
  assert.throws(() => fix(second, { ...fact, basis: "run 30" }), /result/);
  assert.equal(s.member(a).pending, 0);
});

for (const scenario of ["truncated", "replaced", "superseded", "other request", "unconfirmed"]) test(`DONE cannot open another writer: ${scenario}`, t => {
  const { store: s, pm, api, group } = fixture(t);
  const id = s.send(pm, "api", "deliver", "prompt", undefined, "request", { contract }).id;
  const { batch } = s.claim(api); s.start(api, id, batch);
  if (scenario !== "unconfirmed") s.receipt(api, batch);
  s.checkpoint(api, batch, 0, "proof", { done: [1], evidence: ["v1"] });
  s.finish(api, { batch, dispatch: id, outcome: "idle", declared: "DONE", body: "ready", truncated: scenario === "truncated", created: Date.now() });
  const r = s.result(pm, "api"); s.view(pm, r.id);
  if (scenario === "replaced") { s.release(api); s.register(group, "api", "other", loc); }
  if (scenario === "superseded") {
    const newer = autonomous(s, pm, api);
    s.finish(api, { ...newer, outcome: "idle", declared: "DONE", body: "v2", created: Date.now() });
  }
  assert.throws(() => s.send(pm, "api", "", "continuation", undefined, scenario === "other request" ? "other" : "request",
    { afterResult: r.id, basis: "replay 1", gap: "duplicate" }), /result/);
  assert.equal(s.coordination(pm, "request")[0].disposition, null);
  assert.equal(s.status(group).find(row => row.stream === "api").pending, 0);
});

test("PM updates: distinguish a wrong address, a queued contract and a claim without a start", t => {
  const { store: s, pm, api, docs } = fixture(t);
  const id = openProject(s, pm, api), update = (stream = "api", fact = "v3 is ready") => s.correct(pm, stream, id, "request", fact);
  assert.throws(() => update("docs"), /docs #1.*update not sent.*dispatch.*stream_status/i);
  assert.throws(() => update("api", "x\0y"), /fact.*NUL/);
  assert.throws(() => update(), /api #1.*update not sent.*queued.*do not resend/i);
  assert.equal(s.member(api).pending, 1); assert.equal(s.member(docs).pending, 0);
  const { batch } = s.claim(api);
  assert.throws(() => update(), /unconfirmed.*original.*do not resend/i);
  assert.deepEqual(s.card(pm, id, "api").card.updates, []);
  assert.ok(s.start(api, id, batch));
  assert.equal(update(), "saved"); // A native start may precede the journal receipt.
  s.receipt(api, batch); assert.equal(update(), "saved");
  assert.deepEqual(s.card(api, id).card.updates, ["v3 is ready"]);
  assert.equal(s.member(api).pending, 0);
});

test("PM updates: a receipt without a start and a stale heartbeat prove no terminal result", t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1 });
  const { store: s, pm, api, docs } = fixture(t);
  const id = openProject(s, pm, api);
  s.receipt(api, s.claim(api).batch);
  assert.throws(() => s.correct(pm, "api", id, "request", "fact"), /receipt without.*original.*do not resend/i);
  const { dispatch } = autonomous(s, pm, docs);
  t.mock.timers.tick(121_000);
  const update = () => s.correct(pm, "docs", dispatch, "request", "fact");
  assert.throws(update, /ownership uncertain.*do not replace/i);
  assert.deepEqual(s.card(pm, dispatch, "docs").card.updates, []);
  s.update(docs); assert.equal(update(), "saved");
  assert.equal(s.member(docs).active, dispatch);
});

test("PM updates: never route a fact through a relay, another request or a replacement session", t => {
  const { store: s, pm, api, docs, group } = fixture(t);
  const relay = s.send(pm, "docs", "relay", "prompt", undefined, "request");
  assert.throws(() => s.correct(pm, "docs", relay.id, "request", "fact"), /relay.*contract/);
  const { dispatch } = autonomous(s, pm, api);
  assert.throws(() => s.correct(pm, "api", dispatch, "other", "fact"), /original PM request/);
  s.release(api); const replacement = s.register(group, "api", "replacement", loc);
  assert.throws(() => s.correct(pm, "api", dispatch, "request", "fact"), /stream session.*original.*writer/);
  assert.equal(s.member(replacement).pending, 0);
  assert.deepEqual(s.card(pm, dispatch, "api").card.updates, []);
});

test("PM questions: bind a reply to one live assignment and the current question, not a stale notice", t => {
  const { store: s, pm: m, api: a, group } = fixture(t);
  const job = autonomous(s, m, a), ask = (rev, coordinate) => s.checkpoint(a, job.batch, rev, `q${rev}`, { coordinate, waitingFor: "PM decision" });
  const first = ask(0, "Scope?").question;
  assert.ok(first); assert.equal(ask(1, "Scope?").question, first);
  const second = ask(2, "Scope and target?").question;
  assert.notEqual(first, second); assert.equal(s.member(m).pending, 2);
  const correct = (id, fact = "Existing scope covers larger samples.", pm = m) => s.correct(pm, "api", job.dispatch, "request", fact, id);
  assert.throws(() => correct(first), /current question/);
  assert.throws(() => correct(undefined), /replyTo/);
  assert.throws(() => s.correct(m, "api", job.dispatch, "another", "fact", second), /original/);
  assert.equal(correct(second), "saved"); assert.equal(correct(second), "saved");
  assert.throws(() => correct(second, "Replace that decision"), /already answered/);
  const { card, reply } = s.card(m, job.dispatch, "api");
  assert.equal(card.updates.length, 1); assert.equal(reply.status, "saved"); assert.equal(reply.question, second);
  assert.equal(s.member(a).pending, 0);
  s.presented(a, job.batch, card); assert.equal(correct(second), "presented");
  s.release(m); const pm = s.register(group, "pm", m.session, loc);
  assert.throws(() => correct(second), /original/);
  s.finish(a, { ...job, outcome: "blocked", body: "PM decision", created: Date.now() });
  const report = s.result(pm, "api"); assert.equal(report.reply.status, "presented");
  s.view(pm, report.id); s.release(a); s.register(group, "api", "replacement", loc);
  assert.throws(() => s.send(pm, "api", "", "continuation", undefined, "request", { afterResult: report.id, basis: "verified" }), /previous stream/);
});

test("PM questions: progress and waiting do not request the same decision twice or carry stale handback intent", t => {
  const { store: s, pm: m, api: a } = fixture(t);
  const job = autonomous(s, m, a), coordinate = "Which schema applies?", waitingFor = "PM decision";
  const write = (rev, patch) => s.checkpoint(a, job.batch, rev, `c${rev}`, patch);
  const first = write(0, { coordinate });
  assert.ok(first.question); assert.equal(first.current, 1); assert.ok(!first.pmWait);
  const answer = q => s.correct(m, "api", job.dispatch, "request", "Use the published schema.", q);
  assert.equal(answer(first.question), "saved");
  const blocked = write(1, { coordinate, waitingFor, evidence: ["Independent checks passed"] });
  assert.equal(blocked.question, first.question); assert.ok(blocked.pmWait); assert.equal(s.member(m).pending, 1);
  s.presented(a, job.batch, blocked); assert.equal(answer(first.question), "presented");
  assert.ok(!write(2, { add: ["Separate check"] }).pmWait);
  const next = write(3, { coordinate: "Which schema for the other API?" });
  assert.notEqual(next.question, first.question); assert.equal(next.waitingFor, undefined); assert.equal(next.current, 1);
  assert.equal(answer(next.question), "saved");
  s.presented(a, job.batch, blocked); assert.equal(answer(next.question), "saved");
  const { card } = s.card(m, job.dispatch, "api"); assert.equal(card.updates.length, 1);
  s.presented(a, job.batch, card); assert.equal(answer(next.question), "presented");
});

test("PM questions: a final coordination notice cannot inherit a different question's reply", t => {
  const { store: s, pm: m, api: a } = fixture(t);
  const job = autonomous(s, m, a);
  const { question } = s.checkpoint(a, job.batch, 0, "ask", { coordinate: "Which API revision?" });
  const reply = () => s.correct(m, "api", job.dispatch, "request", "v2", question);
  assert.equal(reply(), "saved");
  s.checkpoint(a, job.batch, 1, "finish", { done: [1], evidence: ["v2 tests passed"], coordinate: "Coordinate release window" });
  const notice = s.card(m, job.dispatch, "api");
  assert.equal(notice.card.coordinate, "Coordinate release window");
  assert.equal(notice.card.question, undefined); assert.equal(notice.reply, undefined);
  assert.throws(reply, /current question/);
});

test("a blocked dispatch rejects live corrections and resumes only its unfinished items", t => {
  const { store: s, pm: m, api: a } = fixture(t);
  const job = autonomous(s, m, a);
  s.checkpoint(a, job.batch, 0, "wait", { waitingFor: "Waiting for schema v2" });
  s.finish(a, { ...job, outcome: "blocked", declared: "BLOCKED", body: "Missing schema", created: Date.now() });
  const { id: result } = s.result(m, "api", job.dispatch); s.view(m, result);
  const basis = "Verified schema v2 is now available";
  s.share(a, "other", "An unrelated newer report");
  assert.throws(() => s.correct(m, "api", job.dispatch, "request", basis), /Dispatch ended.*stream_result\(\{stream:"api",result:1\}\).*continue.*basis/);
  assert.throws(() => s.decide(m, "request", { result, disposition: "accepted", basis, conclusion: "Finished." }), /blocked/);
  assert.equal(s.member(a).pending, 0);
  s.send(m, "api", "", "continuation", undefined, "request", { afterResult: result, basis });
  assert.equal(s.coordination(m, "request")[0].disposition, "continued");
  assert.equal(s.member(a).pending, 1);
});

test("no continuation from an interrupted or unverified execution", t => {
  for (const outcome of ["interrupted", "needs review", "error"]) {
    const { store: s, pm: m, api: a } = fixture(t);
    const job = autonomous(s, m, a);
    s.finish(a, { ...job, outcome, body: "", created: Date.now() });
    const report = s.result(m, "api", job.dispatch); s.view(m, report.id);
    assert.throws(() => s.send(m, "api", "", "continuation", undefined, "request",
      { afterResult: report.id, basis: "read status" }), /result/);
    assert.equal(s.member(a).pending, 0);
  }
});

test("checkpoints keep obligations, revisions and evidence; corrections never queue another dispatch", t => {
  const { store: s, pm: m, api: a, docs } = fixture(t);
  const job = autonomous(s, m, a), patch = { add: ["regression"], done: [1], current: 2, evidence: ["check-1 passed"] };
  const write = (team, rev, key, data) => s.checkpoint(team, job.batch, rev, key, data);
  assert.throws(() => write(docs, 0, "first", patch));
  assert.throws(() => write(a, 0, "first", { done: [1], current: 1 }));
  assert.equal(write(a, 0, "first", patch).rev, 1); assert.equal(write(a, 0, "first", patch).rev, 1);
  assert.throws(() => write(a, 0, "late", { next: "stale" }), /revision/);
  assert.throws(() => write(a, 1, "overflow", { evidence: ["证".repeat(4000)] }), /KiB/);
  const update = () => s.correct(m, "api", job.dispatch, "request", "revision 2 verified");
  assert.equal(update(), "saved"); assert.equal(update(), "saved");
  assert.equal(s.member(a).pending, 0); assert.equal(s.member(m).pending, 0);
  s.finish(a, { ...job, outcome: "idle", declared: "DONE", body: "STATUS:DONE", created: Date.now() });
  assert.equal(update(), "settled unseen"); assert.throws(() => write(a, 2, "late", patch));
  const report = s.result(m, "api", job.dispatch);
  assert.deepEqual(report.card.evidence, patch.evidence); assert.deepEqual(report.card.done, [1]);
  assert.equal(report.contract.goal, contract.goal); assert.match(report.gaps.join(" "), /unfinished/);
  assert.doesNotMatch(JSON.stringify(s.status(m.group)), /check-1|Ship login|verified/);
});

test("one stall per evidence cycle, progress withdraws undelivered alerts and heartbeat alone isn't progress", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { store: s, pm: m, api: a, docs } = fixture(t);
  const { batch } = autonomous(s, m, a);
  const advance = (minutes, activity = false) => {
    for (let i = 0; i < minutes * 2; ++i) {
      t.mock.timers.tick(30000); s.update(a); s.update(docs); if (activity) s.activity(a, batch, Date.now()); s.scan(m);
    }
    return s.member(m).pending;
  };
  assert.equal(advance(14), 0); assert.equal(advance(1), 1); assert.equal(advance(31), 1);
  s.checkpoint(a, batch, 0, "e", { evidence: ["test succeeded"] }); assert.equal(s.claim(m), undefined);
  assert.equal(advance(40, true), 0);
  s.checkpoint(a, batch, 1, "same", { next: "wording", evidence: ["test succeeded"] });
  assert.equal(advance(5, true), 1); assert.match(s.claim(m).messages[0].body, /progress/);
});

test("a closed goal retires its pending stall and cannot regenerate it", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { store: s, pm: m, api: a, docs, dir } = fixture(t);
  const job = autonomous(s, m, a, project);
  const tick = () => { t.mock.timers.tick(30_000); s.update(a); s.update(docs); s.scan(m); };
  for (let i = 0; i < 30; ++i) tick();
  assert.equal(s.member(m).pending, 1); assert.ok(s.member(a).stalled);
  s.closeGoal(m, project.id, "replaced"); assert.equal(s.claim(m), undefined);
  tick(); tick(); assert.equal(s.member(m).pending, 0); assert.equal(s.member(a).stalled, false);
  assert.equal(s.member(a).active, job.dispatch);
});

test("verified ETA gets two scans of grace; dialogs and sleep restart observation, never the job", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { store: s, pm: m, api: a, docs } = fixture(t);
  const { batch } = autonomous(s, m, a);
  const scan = (n, ms = 30000) => {
    for (let i = 0; i < n; i++) { t.mock.timers.tick(ms); s.update(a); s.update(docs); s.scan(m); }
    return s.member(m).pending;
  };
  s.checkpoint(a, batch, 0, "run", { evidence: ["run #8"], checkAt: Date.now() + 1_800_000 });
  assert.throws(() => s.checkpoint(a, batch, 1, "delay", { checkAt: Date.now() + 3_600_000 }), /checkAt/);
  s.activity(a, batch, undefined, { kind: "scheduled", due: Date.now() + 1_200_000 });
  assert.equal(scan(41), 0); assert.equal(scan(1), 1);
  s.update(a, "waiting"); assert.equal(scan(2), 0); assert.equal(s.member(a).stalled, false);
  s.update(a, "busy"); s.activity(a, batch);
  s.checkpoint(a, batch, 1, "run2", { evidence: ["run #9"] });
  assert.equal(scan(25), 0); assert.equal(scan(1, 3_600_000), 0);
  assert.equal(scan(29), 0); assert.equal(scan(1), 1);
  s.activity(a, batch, Date.now()); assert.equal(s.claim(m), undefined);
  assert.equal(s.member(a).stalled, false); assert.equal(s.member(a).active, 1);
});

// Interactive subprocesses deliberately remain alive after a registration reply, so a loser
// cannot mistake a winner who has already exited for a crashed owner it is allowed to replace.
const childScript = `import { openStore } from ${JSON.stringify(storeUrl)};
let db; process.on('message', ({op,args}) => { try {
  const value = op === 'open' ? (db = openStore(...args), true) : db[op](...args);
  process.send({value});
} catch(e) { process.send({error:e.message}); } });`;
function worker(t) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", childScript], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  const exited = new Promise(resolve => child.once("exit", resolve));
  const stop = async () => { if (child.exitCode === null && !child.signalCode) child.kill(); await exited; };
  t.after(stop);
  return { pid: child.pid, stop, call: (op, ...args) => new Promise((resolve, reject) => {
    const exit = () => reject(Error(`SQLite worker exited during ${op}`)); child.once("exit", exit);
    child.once("message", reply => { child.off("exit", exit); resolve(reply); }); child.send({ op, args });
  }) };
}

test("simultaneous SQLite writers elect one live owner; concurrent claims and crash recovery never replay", { timeout: 15_000 }, async t => {
  const dir = temp(t), root = join(dir, "private");
  const workers = Array.from({ length: 4 }, () => worker(t));
  const ok = reply => { assert.equal(reply.error, undefined); return reply.value; };
  (await Promise.all(workers.map(w => w.call("open", root)))).forEach(ok);
  const groups = (await Promise.all(workers.map(w => w.call("ensureGroup", dir)))).map(ok);
  assert.equal(new Set(groups).size, 1); const group = groups[0];
  const races = await Promise.all(workers.map((w, i) => w.call("register", group, "pm", `racing-${i}`, { pid: w.pid })));
  const winners = races.flatMap((r, i) => r.value ? [i] : []); assert.equal(winners.length, 1);
  races.filter(r => !r.value).forEach(r => assert.match(r.error, /live owner/));
  const i = winners[0], owner = races[i].value;
  const store = openStore(root); t.after(() => store.close());
  const team = store.register(group, "api", "local-team", loc);
  const sent = (await Promise.all(workers.map(w => w.call("send", owner, "api", "same handoff", "inline")))).map(ok);
  assert.equal(new Set(sent.map(r => r.id)).size, 1); assert.equal(store.member(team).pending, 1);
  store.event(team, "real", "work ended");
  const claims = (await Promise.all(workers.map(w => w.call("claim", owner)))).map(ok).filter(Boolean);
  assert.equal(claims.length, 1); assert.equal(claims[0].messages.length, 1);
  await workers[i].stop(); // No store.release: simulate an unclean owner exit.
  assert.equal(store.status(group).find(r => r.stream === "pm").live, false);
  const next = store.register(group, "pm", owner.session, loc);
  assert.equal(store.member(owner), undefined); assert.equal(store.claim(next), undefined);
  store.receipt(owner, claims[0].batch); assert.equal(store.unconfirmed(next).batch, claims[0].batch);
  store.receipt(next, claims[0].batch); assert.equal(store.unconfirmed(next), undefined); assert.equal(store.claim(next), undefined);
  const others = workers.filter((_, j) => i !== j), dead = others.shift();
  ok(await dead.call("register", group, "other", "dead-peer", { pid: dead.pid })); await dead.stop();
  (await Promise.all(others.map(w => w.call("scan", next)))).forEach(ok);
  const death = store.claim(next); assert.equal(death.messages.length, 1); assert.match(death.messages[0].body, /process exited/);
  store.receipt(next, death.batch); store.scan(next); assert.equal(store.claim(next), undefined);
});
