/** What opening, starting and ending a stream means. The Pi PM and the Claude Code PM share it. */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { resolvePiAgentDir } from "../session-supervisor/tasks.ts";
import { running, type Launch } from "./launch.ts";
import type { Owner, Store } from "./store.ts";
import { streamName } from "./ui.ts";

const MAX_RUNNING = 10;
export const rules = [
  "A stream is one piece of work with its own result: a hypothesis, a training run, a feature, an ad hoc table. Open one when the user's message starts such work, one per independent result. Answer what needs only a sentence or known results yourself. Send later requests about the same work to its existing stream, even a finished one; its session keeps the context.",
  "Default names are W1, W2, …; set name only if the user chose one, e.g. H1. The session opens by itself on the first stream_send, runs while work is due, exits 10 quiet minutes after its final acceptance unless a scheduled task is pending, and reopens on the next contract; online only means it hasn't exited yet. To end finished sessions sooner, use close. Never close panes, kill processes, or ask the user to start or assign sessions. If a run was interrupted, read its result and the stream file, then send a new handoff for the remaining work that says what to check first; the same text only returns the old receipt.",
  "Streams share your folder by default: data, artifacts and uncommitted changes stay visible. If two streams must change the same code at once, queue one, or create a detached Git worktree and pass it as folder; then its contract must say who brings the changes back, and it is finished only once they are integrated and verified. For work in another repository pass that folder.",
  "To continue unfinished work from an earlier Pi session, e.g. one named in a handover, pass its ID as session; use one session for one stream. Its first handoff must say that this contract replaces every earlier role, assignment and tool name in that conversation, and to check files and running jobs before continuing. Open finished or muddled work without session.",
  "Write every authored stream artifact, record, deliverable, handoff, contract and conclusion in English, even when the user writes another language, and carry that requirement into handoffs; reply to the user in their language. Keep the user's exact words, including the stored ask, as quoted data, unedited.",
];
export const fields = { action: { type: "string", enum: ["open", "drop", "close"] }, name: { type: "string", description: "open: only a name the user chose. drop: the stream to end. close: omit for all finished." },
  title: { type: "string", maxLength: 80, description: "open: short title." }, ask: { type: "string", description: "open: the user's exact words for this work, unedited." },
  deliverable: { type: "string", description: "open: the result the user will get." }, folder: { type: "string", description: "open: existing folder to work in. Omit for this one." },
  session: { type: "string", description: "open: ID or .jsonl path of an earlier Pi session to continue, only when the user or a handover names it. Uses that session's folder." },
  reason: { type: "string", description: "drop: why, in one sentence." } };
export type Fields = { action: "open" | "drop" | "close"; name?: string; title?: string; ask?: string; deliverable?: string; folder?: string; session?: string; reason?: string };

const expand = (path: string, cwd: string) => resolve(cwd, path.replace(/^@/, "").replace(/^~(?=\/)/, homedir()));
function plain(v: string | undefined, label: string, limit: number) {
  if (!v?.trim() || v.includes("\0") || Buffer.byteLength(v) > limit) throw Error(`Supply ${label} (${limit} bytes max).`);
  return v.trim();
}

/** drop and close. Returns nothing for open. */
export function endStream(store: Store, o: Owner, request: string, args: Fields): string | undefined {
  if (args.action === "drop") {
    const name = streamName(args.name ?? "");
    store.dropStream(o, request, name, plain(args.reason, "a reason", 500));
    return `${name} dropped.`;
  }
  if (args.action !== "close") return;
  const names = store.closeSessions(o, args.name?.trim() ? streamName(args.name) : undefined);
  return names.length ? `Closing ${names.join(", ")}. Each exits by itself within a minute, unless someone is using it or it has a scheduled task.` : "No finished session is open.";
}

/** Check everything that can refuse a new stream. Records nothing. */
export async function planStream(store: Store, o: Owner, args: Fields, cwd: string, near?: string, isRunning = running) {
  const title = plain(args.title, "a title", 240).replace(/\s+/g, " "), ask = plain(args.ask, "the user's words", 4096), deliverable = plain(args.deliverable, "a deliverable", 1024);
  const saved = args.session?.trim() ? savedSession(args.session.trim(), cwd, near) : undefined;
  const folder = realpathSync(args.folder?.trim() ? expand(args.folder.trim(), cwd) : saved?.cwd ?? cwd);
  if (!statSync(folder).isDirectory()) throw Error("folder must be an existing directory.");
  if (saved) {
    if (folder !== realpathSync(saved.cwd)) throw Error(`That session works in ${saved.cwd}. Omit folder, or open the stream without session.`);
    const holder = store.lookup(saved.file);
    if (holder) throw Error(`That session already belongs to ${holder.stream}${holder.group === o.group ? "" : " in another project"}.`);
    if (await isRunning(saved.id)) throw Error(`Session ${saved.id} is still open in Pi Web. Ask the user to close it or restart Pi Web, then try again.`);
  }
  const name = args.name?.trim() ? streamName(args.name) : store.nextName(o.group);
  if (store.stream(o.group, name)) throw Error(`${name} already exists. Continue it with stream_send, or choose another name.`);
  return { name, title, ask, deliverable, folder, session: saved?.file, id: saved?.id };
}
export const describePlan = (s: Awaited<ReturnType<typeof planStream>>, cwd: string) => `You said: ${s.ask}\n\nResult: ${s.deliverable}` +
  (s.folder === realpathSync(cwd) ? "" : `\n\nFolder: ${s.folder}`) +
  (s.session ? `\n\nContinues session ${s.id}, last used ${new Date(statSync(s.session).mtimeMs).toLocaleString()}. Close it everywhere else first.` : "");

/** An earlier Pi conversation, by ID or file, that a new stream continues. */
function savedSession(ref: string, cwd: string, near?: string) {
  let file = expand(ref, cwd);
  if (!ref.includes("/")) {
    const all = join(resolvePiAgentDir(), "sessions");
    const dirs = existsSync(all) ? readdirSync(all, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => join(all, d.name)) : [];
    const found = [...new Set([...(near ? [near] : []), ...dirs])].filter(existsSync)
      .flatMap(d => readdirSync(d).filter(f => f.endsWith(`_${ref}.jsonl`)).map(f => join(d, f)));
    if (found.length !== 1) throw Error(`${found.length || "No"} saved sessions have the ID ${ref}. Use the full ID or the .jsonl path.`);
    file = found[0];
  }
  let head: any;
  try { head = JSON.parse(readFileSync(file, "utf8").split("\n", 1)[0]); } catch { /* Reported below. */ }
  if (head?.type !== "session" || typeof head.id !== "string" || typeof head.cwd !== "string") throw Error(`${file} is not a saved Pi session.`);
  return { file, id: head.id as string, cwd: head.cwd as string };
}

type Opening = { starting: Map<string, number>; cwd: string; open: (l: Launch) => unknown; owned?: () => boolean; startMs?: number; signal?: AbortSignal };
/** Open the stream's own session if it is closed. Never a second one while the first may still be starting. */
export async function ready(store: Store, o: Owner, name: string, { starting, cwd, open, owned = () => true, startMs: wait = 30_000, signal }: Opening) {
  const retry = Math.min(120_000, wait * 4), s = store.stream(o.group, name);
  if (!s) throw Error(`No stream named ${name}. Open it first with stream({action:"open"}).`);
  store.streamFile(o.group, name);
  const opening = [...starting].filter(([, at]) => Date.now() - at < retry).map(([n]) => n);
  const busy = [...new Set([...store.busyStreams(o.group), ...opening])].filter(n => n !== name);
  if (busy.length >= MAX_RUNNING) throw Error(`${MAX_RUNNING} streams are running (${busy.join(", ")}). ${name} stays open; dispatch it when a result arrives.`);
  const row = store.statusOf(o.group, name);
  if (s.launched === 1) store.launched(o.group, name, Date.now()); // New work cancels an earlier close request.
  if (row?.live) return;
  if (opening.includes(name)) throw Error(`${name}'s session may still be starting. Check stream_status before trying again.`);
  starting.set(name, Date.now());
  try { await open({ group: o.group, name, folder: s.folder || cwd, session: row?.session }); }
  catch (e) { starting.delete(name); throw e; } // Nothing was opened.
  for (const end = Date.now() + wait; ;) {
    await delay(100, undefined, { signal });
    if (!owned()) throw Error("PM changed while the session was opening.");
    const now = store.statusOf(o.group, name);
    // A reopened session first settles the work that its exit interrupted.
    if (now?.live && (!now.active || now.state === "busy")) { store.launched(o.group, name, Date.now()); starting.delete(name); return; }
    if (Date.now() > end) throw Error(`${name}'s session did not join within ${Math.round(wait / 1000)} s. Look at it before trying again; it may be asking whether to trust ${s.folder || cwd}.`);
  }
}
