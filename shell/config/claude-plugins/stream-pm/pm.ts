/** Shared by the MCP server and the hooks: private state files and "what in the ledger still needs the PM". */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultStreamRoot, OVERDUE, type Goal, type Owner, type Store } from "../../pi/extensions/streams/store.ts";

/** The user's own command, captured by the `capture` hook. The model never writes it. */
export type Request = { command: "start" | "resume" | "stop"; args: string; id: string; cwd: string };
/** Written only by the MCP server. `goal` is the verbatim start command of the open project. */
export type Saved = { owner: Owner; pid: number; cwd: string; goal?: { text: string; request: string } };

export const address = (session: string) => `claude-code:${session}`;
export const sha = (value: string) => createHash("sha256").update(value).digest("hex");
export function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code !== "ESRCH"; }
}

function file(name: string) {
  if (!/^[\w-]+\.\w+$/.test(name)) throw Error("Invalid Claude session id.");
  const dir = join(defaultStreamRoot(), "claude");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(dir, name);
}
export function read<T>(session: string, kind: string): T | undefined {
  try { return JSON.parse(readFileSync(file(`${session}.${kind}`), "utf8")) as T; }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
}
/** One writer per file; rename keeps readers from seeing half a document. */
export function write(session: string, kind: string, value: unknown) {
  const path = file(`${session}.${kind}`), next = `${path}.${process.pid}`;
  writeFileSync(next, JSON.stringify(value), { mode: 0o600 });
  renameSync(next, path);
}
export const paused = (session: string) => read<boolean>(session, "paused") === true;

/** The open project as the Store records it. A goal from an earlier start in this session does not count. */
export function project(store: Store, saved: Saved): Goal | undefined {
  const g = saved.goal && store.goal(saved.owner);
  if (!g || g.request !== saved.goal!.request) return;
  if (g.hash !== sha(saved.goal!.text)) throw Error("Saved original goal does not match the project. Check it before acting.");
  return g;
}

export function ledger(store: Store, saved: Saved) {
  const g = project(store, saved);
  // coordination() carries questions but only serves a live project.
  const tasks = !g ? [] : g.status === "active" ? store.coordination(saved.owner, g.coordination) :
    store.overview(saved.owner, g.id).map(r => ({ stream: String(r.stream), dispatch: Number(r.dispatch), state: String(r.state),
      result: Number(r.result) || undefined, disposition: r.disposition as string | null,
      question: undefined as unknown, gap: r.gap ? String(r.gap) : undefined }));
  const open = g ? store.streams(saved.owner.group).filter(s => s.status === "open").map(s => s.name) : [];
  return {
    goal: g, tasks, open,
    pending: tasks.filter(t => open.includes(t.stream) && t.disposition !== "accepted" && t.disposition !== "continued"),
  };
}

/** Level-triggered: derived from durable state, so a missed wake, compaction or restart loses nothing. */
export function attention(store: Store, saved: Saved) {
  const items: { key: string; line: string }[] = [];
  const { goal, pending } = ledger(store, saved);
  if (goal?.status !== "active") return { items, running: false };
  const rows = store.status(saved.owner.group);
  let running = false;
  for (const t of pending) {
    const name = `${t.stream} #${t.dispatch}`;
    if (t.result) {
      if (!t.disposition) items.push({ key: `result:${t.result}`, line: `${name}: result ${t.result} ready. Read it with stream_result, then accept, continue or record the gap.` });
      continue;
    }
    running = true;
    const row = rows.find(r => r.stream === t.stream);
    if (t.question && store.card(saved.owner, t.dispatch, t.stream)?.card.answerIndex === undefined)
      items.push({ key: `question:${t.question}`, line: `${name}: asks a project decision (replyTo=${t.question}). See stream_status.` });
    if (!row?.live || row.heartbeatAgeMs > OVERDUE || (row.oldestUnconfirmedAgeMs ?? 0) > OVERDUE)
      items.push({ key: `offline:${t.dispatch}`, line: `${name}: stream offline or delivery unconfirmed. Inspect; never resend.` });
    else if (row.active === t.dispatch && row.stalled)
      items.push({ key: `stall:${t.dispatch}`, line: `${name}: possible stall. Inspect before acting.` });
  }
  return { items, running };
}
