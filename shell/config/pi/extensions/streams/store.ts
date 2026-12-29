/** Local Pi stream mailboxes. SQLite is authoritative; `signal` is only a wake hint. */
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, basename, dirname, join, resolve as resolvePath } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolvePiAgentDir } from "../session-supervisor/tasks.ts";
import { PM } from "./role.ts";
import { assignment, gaps, merge, remaining, text, validateCard, validateNote, type Assignment, type Card, type Decision, type Note, type Patch, type SendOptions } from "./contract.ts";

type Participant = Attempt & { settled: boolean };
type Channel = { goal: string; generation: string; me: Participant; peers: Map<string, Participant> };
const unavailable = "unavailable or unconfirmed; no answer";
type Exchange = { id: number; goal: string; generation: string; sender: string; origin: string; target: string; recipient: string;
  body: string; ask: number; shown: number; picked: number; answer: string | null; reason: string | null; seen: number; waiting: string | null; deadline: number | null };

export type Anchor = { id: string; uuid: string; entry: string; hash: string; request: string; cwd: string };
export type Goal = Anchor & { owner: string; status: string; reason: string; coordination: string; session: string };
type Location = { pid: number; pane?: string; zellij?: string; reload?: string };
/** One piece of work. Its name is also its mailbox address and the name of the session that carries it out. */
export type Stream = { name: string; title: string; ask: string; deliverable: string; file: string; folder: string;
  status: "new" | "open" | "done" | "dropped"; conclusion: string; launched: number };
type Health = { activityAgeMs?: number; progressAgeMs?: number; item?: number; wait?: string; due?: number; stalled?: boolean };

export type Owner = { group: string; stream: string; session: string; token: string };
export type StatusRow = Health & {
  stream: string; session: string; state: string; pid: number; pane: string | null; zellij: string | null;
  live: boolean; pending: number; unconfirmed: number; heartbeatAgeMs: number; stateAgeMs: number;
  oldestPendingAgeMs: number | null; oldestUnconfirmedAgeMs: number | null;
  active?: number; queued?: number; claimed?: number; unknown?: number; unread: number; firstUnread?: number;
  unstarted?: number;
  latest?: { id: number; dispatch: number | null; created: number; outcome: string; declared: string | null; previous: boolean };
};
export type Attempt = { dispatch: number; batch: string };
export type Settlement = Attempt & { outcome: string; declared?: string; body: string; created: number; truncated?: boolean; oracleRun?: string };
type Report = Omit<Settlement, "dispatch" | "batch"> & Partial<Assignment> & { gaps?: ReturnType<typeof gaps>; id: number; dispatch: number | null; session: string; previous: boolean; assignment?: string; source?: string };
export const MAX_BYTES = 48 * 1024;
export const OVERDUE = 120_000;
/** Keep the recorded state for history, but don't advertise uncertain or queued work as idle. */
export function memberState(r: StatusRow) {
  if (!r.live) return "offline";
  if (r.heartbeatAgeMs > OVERDUE) return "heartbeat overdue";
  if (r.state !== "idle") return r.state;
  return r.unconfirmed || r.unknown ? "check delivery" : r.active ? "started" : r.pending ? "queued" : "idle";
}
/** Avoid splitting a UTF-8 code point at a storage or page boundary. */
export function bounded(text: string, bytes = MAX_BYTES) {
  const data = Buffer.from(text);
  if (data.length <= bytes) return text;
  while ((data[bytes] & 0xc0) === 0x80) bytes--;
  return data.subarray(0, bytes).toString();
}
type Message = { id: number; from: string; body: string; source: string };
type Detail = Message & { stream: string; state: string; batch: string | null; session: string | null };
type Binding = { gid: string; stream: string; session: string; token: string | null; pid: number };
const DB_NAME = "streams.sqlite";
const PM_BATCH_SIZE = 16;
export function defaultStreamRoot(): string { return join(resolvePiAgentDir(), "streams"); }

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (err) { return (err as NodeJS.ErrnoException).code !== "ESRCH"; } // EPERM is not proof of death.
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const eventKey = (session: string, key: string) => digest(JSON.stringify([session, key]));
const correctionKey = (fact: string, question?: number) => question ? digest(`reply:${question}\0${fact}`) : digest(fact);
// Dispatch d retains the original account; only its current goal owner can use the live generation.
const forRequest = `(CASE WHEN x.goal IS NULL THEN d.request WHEN g.status='active' AND g.owner=? THEN g.coordination END)=?`;
const liveTarget = (m: Record<string, unknown>) => !!m.token && m.state !== "waiting" && Date.now() - Number(m.heartbeat) <= OVERDUE && alive(Number(m.pid));

class Reader {
  protected db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }
  close(): void { this.db.close(); }
  groups(): { id: string; project: string }[] {
    return this.db.prepare("SELECT id,project FROM groups ORDER BY project").all() as { id: string; project: string }[];
  }
  lookup(session: string): { group: string; stream: string } | undefined {
    return this.db.prepare(`SELECT gid AS "group",stream FROM members WHERE session=? AND session<>''`).get(session) as { group: string; stream: string } | undefined;
  }
  detail(group: string, id: number): Detail | undefined {
    return this.db.prepare(`SELECT id,sender AS "from",target AS stream,body,source,state,batch,claim_session AS session
      FROM messages WHERE gid=? AND id=?`).get(group, id) as Detail | undefined;
  }
  onlineStreams(group: string) {
    return this.db.prepare("SELECT stream,pid FROM members WHERE gid=? AND stream<>? AND token IS NOT NULL ORDER BY stream")
      .all(group, PM).filter(r => alive(Number(r.pid))).map(r => String(r.stream));
  }
  status(group: string): StatusRow[] { return this.rows(group); }
  /** Metadata only. Silence is a reason to inspect, never evidence that a writer stopped. */
  projectStatus(group: string, rows = this.status(group)) {
    const g = this.db.prepare(`SELECT id,status,reason,session,EXISTS(SELECT 1 FROM members m WHERE m.gid=g.gid
      AND m.stream='${PM}' AND m.session=g.session AND m.token=g.owner) AS owned FROM goals g WHERE gid=? ORDER BY rowid DESC LIMIT 1`).get(group);
    const participants: { stream: string; state: string; idleMs?: number; quietMs?: number }[] = [];
    if (!g) return { status: "no project", participants };
    if (g.status !== "active") {
      const status = g.status === "suspended" ? (g.reason === "blocked" ? "awaiting user" : "paused") : g.status !== "closed" ? String(g.status) :
        ["delivered", "failed", "stopped", "replaced", "disabled"].includes(String(g.reason)) ? String(g.reason) : "closed";
      return { status, participants };
    }
    const tasks = this.db.prepare(`SELECT q.target,x.recipient,q.state,a.started,a.ended,r.id AS result,b.disposition,d.watching=a.batch AS watched
      FROM assignments x JOIN messages q ON q.id=x.dispatch JOIN dispatches d ON d.id=q.id
      LEFT JOIN attempts a ON a.batch=q.batch AND a.dispatch=q.id AND a.session=x.recipient
      LEFT JOIN reports r ON r.batch=a.batch LEFT JOIN decisions b ON b.result=r.id
      WHERE x.goal=? AND x.autonomous=1 ORDER BY q.id`).all(g.id);
    const latest = new Map(tasks.map(t => [String(t.target), t]));
    let hold = "", uncertain = false, quietMs = Infinity;
    const inspect = (stream: string, session: unknown, t?: typeof tasks[number]) => {
      const row = rows.find(r => r.stream === stream && r.session === session);
      const stale = row && row.heartbeatAgeMs > OVERDUE;
      const unknown = t && !t.result && (t.state !== "pending" && (!t.started || t.ended || t.state !== "received"));
      const offline = !row?.live || stale;
      const state = !row ? "session changed" : !offline && unknown && row.state === "idle" ? "check delivery" : memberState(row);
      let silence = row?.stateAgeMs;
      if (!t && (!g.owned || offline || row?.pending || row?.unconfirmed)) hold = "check PM ownership or inbox";
      if (offline || unknown) {
        uncertain = true;
        if (row && offline) silence = Math.min(row.stateAgeMs, Math.max(0, row.heartbeatAgeMs - (row.live ? OVERDUE : 0)));
      }
      if (row && !offline && (row.state === "busy" || row.state.startsWith("waiting") || (t?.started && !t.ended && t.watched))) {
        hold = `${stream}: ${row.state === "idle" ? "watch active" : row.state}`;
        silence = undefined;
      }
      quietMs = Math.min(quietMs, silence ?? Infinity);
      participants.push({ stream, state, idleMs: state === "idle" ? silence : undefined, quietMs: silence });
    };
    inspect(PM, g.session);
    for (const [stream, t] of latest) inspect(stream, t.recipient, t);
    const status = tasks.length && tasks.every(t => t.disposition === "accepted" || t.disposition === "continued")
      ? "awaiting PM integration/delivery" : "in progress";
    return { status, participants, uncertain, hold: hold || undefined, quietMs: hold ? undefined : quietMs };
  }
  statusOf(group: string, stream: string): StatusRow | undefined { return stream ? this.rows(group, stream)[0] : undefined; }
  member(o: Owner): StatusRow | undefined { return this.rows(o.group, o.stream, o)[0]; }
  private rows(group: string, stream?: string, o?: Owner): StatusRow[] {
    const now = Date.now(), age = (at: number) => Math.max(0, now - at);
    const rows = this.db.prepare(`SELECT m.stream,m.session,m.state,m.pid,m.pane,m.zellij,m.token IS NOT NULL AS owned,
      r.id AS result,r.dispatch,r.created,r.declared,r.outcome,r.session<>m.session AS previous,
      (SELECT COUNT(*) FROM reports WHERE gid=m.gid AND stream=m.stream AND viewed IS NULL) AS unread,
      (SELECT MIN(id) FROM reports WHERE gid=m.gid AND stream=m.stream AND viewed IS NULL) AS firstUnread,
      (SELECT a.dispatch FROM attempts a JOIN messages j ON j.id=a.dispatch AND j.batch=a.batch
        WHERE a.session=m.session AND j.gid=m.gid AND j.target=m.stream AND a.started IS NOT NULL AND a.ended IS NULL) AS active,
      CASE WHEN last.sender='${PM}' AND NOT EXISTS(SELECT 1 FROM reports WHERE batch=last.batch)
        AND NOT EXISTS(SELECT 1 FROM attempts WHERE batch=last.batch AND dispatch=last.id AND session=last.claim_session
          AND (ended IS NOT NULL OR (session=m.session AND started IS NOT NULL)))
        THEN last.id END AS unknown,
      (SELECT dispatch FROM attempts WHERE batch=last.batch AND started IS NULL AND ended IS NULL
        AND last.claimed_at < ?) AS unstarted,
      MIN(q.id) FILTER (WHERE q.state='pending') AS queued, MIN(q.id) FILTER (WHERE q.state='claimed') AS claimed,
      m.heartbeat,m.state_at,COUNT(q.id) FILTER (WHERE q.state='pending') AS pending,
      COUNT(q.id) FILTER (WHERE q.state='claimed') AS unconfirmed, MIN(q.created) FILTER (WHERE q.state='pending') AS oldest,
      MIN(q.claimed_at) FILTER (WHERE q.state='claimed') AS earliest_claim
      FROM members m LEFT JOIN messages q ON q.gid=m.gid AND q.target=m.stream AND q.state IN ('pending','claimed')
      LEFT JOIN reports r ON r.id=(SELECT MAX(id) FROM reports WHERE gid=m.gid AND stream=m.stream)
        LEFT JOIN messages last ON last.id=(SELECT MAX(id) FROM messages WHERE gid=m.gid AND target=m.stream AND state='received')
      WHERE m.gid=? ${stream !== undefined ? "AND m.stream=?" : ""} ${o ? "AND m.session=? AND m.token=?" : ""}
      GROUP BY m.gid,m.stream ORDER BY m.stream`).all(now - OVERDUE, group, ...(stream !== undefined ? [stream] : []), ...(o ? [o.session, o.token] : []));
    const health = (stream: string, active: number): Health => {
      if (stream === PM) return {};
      const c = active && this.db.prepare(`SELECT activity,progress,wait,COALESCE(due,json_extract(snapshot,'$.checkAt')) AS due,
        json_extract(snapshot,'$.current') AS item,alert FROM cards c JOIN messages m ON m.batch=c.batch WHERE m.id=?`).get(active);
      return !c ? {} : { item: Number(c.item) || undefined, stalled: !!c.alert,
        activityAgeMs: age(Number(c.activity)), progressAgeMs: age(Number(c.progress)), wait: c.wait ? String(c.wait) : undefined, due: Number(c.due) || undefined };
    };
    return rows.map(r => ({ ...health(String(r.stream), Number(r.active)), stream: String(r.stream), session: String(r.session), state: String(r.state),
      pid: Number(r.pid), pane: r.pane as string | null, zellij: r.zellij as string | null, live: !!r.owned && alive(Number(r.pid)),
      active: Number(r.active) || undefined, queued: Number(r.queued) || undefined, claimed: Number(r.claimed) || undefined,
      unknown: Number(r.unknown) || undefined, unstarted: Number(r.unstarted) || undefined,
      unread: Number(r.unread) || 0, firstUnread: Number(r.firstUnread) || undefined,
      latest: !r.result ? undefined : { id: Number(r.result), dispatch: r.dispatch as number | null, created: Number(r.created),
        outcome: String(r.outcome), declared: r.declared as string | null, previous: !!r.previous },
      pending: Number(r.pending), unconfirmed: Number(r.unconfirmed), heartbeatAgeMs: age(Number(r.heartbeat)), stateAgeMs: age(Number(r.state_at)),
      oldestPendingAgeMs: r.oldest === null ? null : age(Number(r.oldest)), oldestUnconfirmedAgeMs: r.earliest_claim === null ? null : age(Number(r.earliest_claim)) }));
  }
}

/** Does not create a directory, initialize a database, or update any heartbeat. */
export function openReadOnlyStore(root: string): Reader | undefined {
  const file = join(root, DB_NAME);
  if (!existsSync(file)) return;
  return new Reader(new DatabaseSync(file, { readOnly: true, timeout: 250 }));
}

/** One private database across the user's groups; short transactions serialize competing processes. */
export function openStore(root: string): Store {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (statSync(root).mode & 0o077) throw Error(`Stream store directory must be private (mode 0700): ${root}`);
  const file = join(root, DB_NAME);
  closeSync(openSync(file, "a", 0o600));
  const db = new DatabaseSync(file, { timeout: 250 });
  try {
    // Use SQLite's default rollback journal: the read-only inspector needs neither WAL nor SHM files.
    db.exec("BEGIN IMMEDIATE");
    db.exec(`CREATE TABLE IF NOT EXISTS groups(id TEXT PRIMARY KEY, project TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS members(gid TEXT NOT NULL REFERENCES groups(id), stream TEXT NOT NULL,
        session TEXT NOT NULL, token TEXT, pid INTEGER NOT NULL, pane TEXT, zellij TEXT,
        state TEXT NOT NULL, state_at INTEGER NOT NULL, heartbeat INTEGER NOT NULL, PRIMARY KEY(gid,stream));
      CREATE TABLE IF NOT EXISTS streams(gid TEXT NOT NULL REFERENCES groups(id), name TEXT NOT NULL, title TEXT NOT NULL,
        ask TEXT NOT NULL DEFAULT '', deliverable TEXT NOT NULL DEFAULT '', file TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'new', conclusion TEXT NOT NULL DEFAULT '', launched INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(gid,name));
      CREATE UNIQUE INDEX IF NOT EXISTS bound_session ON members(session) WHERE session<>'';
      CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, gid TEXT NOT NULL REFERENCES groups(id),
        sender TEXT NOT NULL,target TEXT NOT NULL,dedupe TEXT NOT NULL,body TEXT NOT NULL,source TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending', created INTEGER NOT NULL,batch TEXT,claim_session TEXT,claimed_at INTEGER,
        UNIQUE(gid,sender,target,dedupe));
      CREATE INDEX IF NOT EXISTS inbox ON messages(gid,target,state,id);
      CREATE TABLE IF NOT EXISTS dispatches(id INTEGER PRIMARY KEY REFERENCES messages(id), pm_session TEXT NOT NULL,
        request TEXT, watching TEXT);
      CREATE INDEX IF NOT EXISTS waits ON dispatches(pm_session,request) WHERE watching IS NOT NULL;
      CREATE TABLE IF NOT EXISTS attempts(batch TEXT PRIMARY KEY, dispatch INTEGER NOT NULL REFERENCES messages(id),
        session TEXT NOT NULL, started INTEGER, request TEXT, ended INTEGER);
      CREATE INDEX IF NOT EXISTS by_dispatch ON attempts(dispatch);
      CREATE INDEX IF NOT EXISTS unfinished ON attempts(session) WHERE ended IS NULL AND started IS NOT NULL;
      CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY, gid TEXT NOT NULL, stream TEXT NOT NULL, session TEXT NOT NULL,
        dispatch INTEGER REFERENCES messages(id), batch TEXT UNIQUE REFERENCES attempts(batch), entry TEXT, created INTEGER NOT NULL,
        outcome TEXT NOT NULL, declared TEXT, body TEXT NOT NULL, truncated INTEGER NOT NULL, viewed INTEGER,
        UNIQUE(gid,stream,session,entry));
      CREATE INDEX IF NOT EXISTS latest ON reports(gid,stream,id);
      CREATE INDEX IF NOT EXISTS for_dispatch ON reports(dispatch);
      CREATE INDEX IF NOT EXISTS unread ON reports(gid,stream,id) WHERE viewed IS NULL;
      CREATE TABLE IF NOT EXISTS notices(message INTEGER PRIMARY KEY REFERENCES messages(id), batch TEXT NOT NULL REFERENCES attempts(batch));
      CREATE INDEX IF NOT EXISTS by_batch ON notices(batch);
      CREATE TABLE IF NOT EXISTS incidents(gid TEXT NOT NULL, stream TEXT NOT NULL, token TEXT NOT NULL, kind TEXT NOT NULL,
        PRIMARY KEY(gid,stream,kind));
      CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY,gid TEXT NOT NULL,session TEXT NOT NULL,owner TEXT NOT NULL,
        uuid TEXT NOT NULL,entry TEXT NOT NULL,hash TEXT NOT NULL,request TEXT NOT NULL,cwd TEXT NOT NULL,
        coordination TEXT NOT NULL,status TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '');
      CREATE UNIQUE INDEX IF NOT EXISTS open_goal ON goals(gid) WHERE status='active';
      CREATE TABLE IF NOT EXISTS exchanges(id INTEGER PRIMARY KEY, goal TEXT NOT NULL REFERENCES goals(id),generation TEXT NOT NULL,
        sender TEXT NOT NULL,origin TEXT NOT NULL,target TEXT NOT NULL,recipient TEXT NOT NULL,ask INTEGER NOT NULL,body TEXT NOT NULL,
        shown INTEGER NOT NULL DEFAULT 0,picked INTEGER NOT NULL DEFAULT 0,answer TEXT,reason TEXT,seen INTEGER NOT NULL DEFAULT 0,
        waiting TEXT,deadline INTEGER,UNIQUE(goal,generation,sender,origin,target,recipient,ask,body));
      CREATE INDEX IF NOT EXISTS incoming ON exchanges(target,recipient,id) WHERE answer IS NULL AND reason IS NULL AND (ask=1 OR shown=0);
      CREATE INDEX IF NOT EXISTS outgoing ON exchanges(sender,origin,id) WHERE seen=0 AND waiting IS NULL AND (ask=1 OR shown=0);
      CREATE UNIQUE INDEX IF NOT EXISTS question_wait ON exchanges(origin,waiting) WHERE waiting IS NOT NULL;
      CREATE TABLE IF NOT EXISTS assignments(dispatch INTEGER PRIMARY KEY REFERENCES dispatches(id),goal TEXT REFERENCES goals(id),
        autonomous INTEGER NOT NULL,recipient TEXT,contract TEXT NOT NULL,initial TEXT NOT NULL,prior INTEGER REFERENCES reports(id),payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS by_goal ON assignments(goal);
      CREATE TABLE IF NOT EXISTS cards(batch TEXT PRIMARY KEY REFERENCES attempts(batch),snapshot TEXT NOT NULL,
        activity INTEGER NOT NULL,progress INTEGER NOT NULL,observed INTEGER NOT NULL,baseline INTEGER NOT NULL,
        wait TEXT,due INTEGER,alert INTEGER REFERENCES messages(id));
      CREATE TABLE IF NOT EXISTS checkpoints(batch TEXT,call TEXT,hash TEXT NOT NULL,PRIMARY KEY(batch,call));
      CREATE TABLE IF NOT EXISTS corrections(batch TEXT,hash TEXT,shown INTEGER,PRIMARY KEY(batch,hash));
      CREATE TABLE IF NOT EXISTS decisions(result INTEGER PRIMARY KEY REFERENCES reports(id),disposition TEXT NOT NULL,basis TEXT NOT NULL,gap TEXT);
      CREATE TABLE IF NOT EXISTS oracle_runs(batch TEXT PRIMARY KEY REFERENCES attempts(batch),run TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS allowances(gid TEXT,pm_session TEXT,request TEXT,path TEXT,owner TEXT NOT NULL,cap INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(gid,pm_session,request,path));`);
    closeSync(openSync(join(root, "signal"), "a", 0o600));
    db.exec("COMMIT");
    // Allow a burst of simultaneous writers to serialize, but keep live UI waits short.
    db.exec("PRAGMA busy_timeout=100");
    return new Store(db, root);
  } catch (err) { db.close(); throw err; }
}

export class Store extends Reader {
  readonly root: string;
  constructor(db: DatabaseSync, root: string) { super(db); this.root = root; }
  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); this.db.exec("COMMIT"); return result; }
    catch (err) { this.db.exec("ROLLBACK"); throw err; }
  }
  private signal(): void {
    try { writeFileSync(join(this.root, "signal"), "", { mode: 0o600 }); }
    catch { /* The transaction is already committed. Periodic inbox scans cover a lost wake. */ }
  }
  private owns(o: Owner): boolean {
    return !!this.db.prepare("SELECT 1 FROM members WHERE gid=? AND stream=? AND session=? AND token=?").get(o.group, o.stream, o.session, o.token);
  }
  ensureGroup(project: string): string {
    if (!project) throw Error("A project path is required");
    const path = existsSync(project) ? realpathSync(project) : resolvePath(project);
    // A resumed Pi can still have unsent journal entries for this project in an older mailbox.
    if (this.db.prepare("INSERT INTO groups(id,project) VALUES(?,?) ON CONFLICT(project) DO NOTHING").run(randomUUID(), path).changes) this.signal();
    return String(this.db.prepare("SELECT id FROM groups WHERE project=?").get(path)!.id);
  }
  goal(o: Owner): Goal | undefined {
    if (o.stream !== PM || !this.owns(o)) return;
    return this.db.prepare("SELECT * FROM goals WHERE gid=? AND session=? ORDER BY rowid DESC LIMIT 1").get(o.group, o.session) as Goal | undefined;
  }
  private openProject(o: Owner, g: Anchor) {
    if (!g.request || this.goal(o)?.status === "suspended") throw Error("Check the original project before dispatch.");
    this.db.prepare(`INSERT INTO goals(id,gid,session,owner,uuid,entry,hash,request,cwd,coordination,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,'active')`).run(g.id, o.group, o.session, o.token, g.uuid, g.entry, g.hash, g.request, g.cwd, g.request);
  }
  suspend(o: Owner, g: Goal, reason = "blocked") {
    this.tx(() => {
      if (!this.owns(o) || !this.db.prepare(`UPDATE goals SET status='suspended',reason=?
        WHERE id=? AND owner=? AND coordination=? AND status='active'`).run(reason, g.id, o.token, g.coordination).changes)
        throw Error("Cannot verify project suspension.");
      this.db.prepare("UPDATE dispatches SET watching=NULL WHERE id IN (SELECT dispatch FROM assignments WHERE goal=?)").run(g.id);
    });
    this.signal();
  }
  /** Replace execution authority, never the project account or any stream receipt. */
  resume(o: Owner, g: Goal, request: string) {
    const next = this.tx(() => {
      const saved = this.goal(o);
      if (!request || request === g.coordination || saved?.id !== g.id || saved.owner !== o.token || saved.coordination !== g.coordination ||
          saved.request !== g.request || saved.status !== g.status || !["active", "suspended"].includes(saved.status))
        throw Error("The original PM project changed. Check /streams.");
      this.db.prepare("UPDATE dispatches SET watching=NULL WHERE id IN (SELECT dispatch FROM assignments WHERE goal=?)").run(g.id);
      this.rebind(o, g.id, "resume");
      this.db.prepare(`UPDATE goals SET coordination=?,status='active',reason='' WHERE id=?`).run(request, g.id);
      return this.goal(o)!;
    });
    this.signal(); return next;
  }
  reviewGoal(goal: string, o: Owner, reason: string) {
    this.db.prepare(`UPDATE goals SET status='needs review',reason=? WHERE id=? AND owner=? AND status NOT IN ('closed','needs review')`).run(reason, goal, o.token);
  }
  dismissReview(o: Owner) {
    this.tx(() => {
      const g = this.goal(o);
      if (!g || g.status !== "needs review") throw Error("Check the current goal before closing it.");
      this.db.prepare("UPDATE goals SET status='closed',reason='disabled' WHERE id=?").run(g.id);
      this.db.prepare("UPDATE messages SET state='held' WHERE state='pending' AND id IN (SELECT dispatch FROM assignments WHERE goal=?)").run(g.id);
      this.dropOpen(o.group);
    });
    this.writeIndex(o.group);
  }
  private dropOpen(group: string) {
    this.db.prepare(`UPDATE streams SET status='dropped',conclusion='Project closed by the user' WHERE gid=? AND status='open'`).run(group);
  }
  /** Only the user's own close ends unfinished streams. Otherwise they stay open for the next PM. */
  closeGoal(o: Owner, goal: string, reason: string, drop = reason === "disabled") {
    this.tx(() => {
      if (!this.owns(o) || !this.db.prepare(`UPDATE goals SET status='closed',reason=? WHERE id=? AND owner=? AND status<>'closed'`)
        .run(reason, goal, o.token).changes) return;
      // Closed goals cannot wake a request. Preserve ordinary handoff receipts and queued work.
      if (drop) this.dropOpen(o.group);
    });
    if (drop) this.writeIndex(o.group);
    this.signal();
  }
  register(group: string, stream: string, session: string, loc: Location): Owner {
    if (stream !== PM && stream.trim().toLowerCase() === PM) throw Error("Reserved stream name.");
    if (!session || !stream.trim() || stream.length > 64 || /[\x00-\x1f\x7f]/.test(stream)) throw Error("Invalid stream name or empty Pi session identity");
    if (!Number.isSafeInteger(loc.pid) || loc.pid <= 0 || loc.pid > 2_147_483_647) throw Error("Invalid Pi process ID");
    const o = { group, stream, session, token: randomUUID() }, now = Date.now();
    this.tx(() => {
      if (!this.db.prepare("SELECT 1 FROM groups WHERE id=?").get(group)) throw Error("Unknown stream group");
      const conflicts = this.db.prepare("SELECT gid,stream,session,token,pid FROM members WHERE (gid=? AND stream=?) OR session=?").all(group, stream, session) as Binding[];
      for (const old of conflicts) {
        if (!old.token || !alive(old.pid)) continue;
        if (old.session === session) throw Error(`This conversation already has a live owner (${old.stream}, PID ${old.pid}). Join from a different Pi conversation.`);
        const hint = stream === PM ? "Choose Join an existing group instead." : "Choose another stream name.";
        throw Error(`Stream ${old.stream} already has a live owner (PID ${old.pid}). ${hint}`);
      }
      const prior = conflicts.find(c => c.gid === group && c.stream === stream && c.session === session);
      if (stream === PM && loc.reload && prior && !prior.token && prior.pid === loc.pid) {
        if (!this.db.prepare("UPDATE goals SET owner=? WHERE owner=? AND gid=? AND session=? AND status IN ('active','suspended')")
          .run(o.token, loc.reload, group, session).changes) throw Error("Cannot reattach the PM project on reload.");
      } else if (stream === PM) {
        // A crash or exit pauses the project in its own conversation. Only the user's next message resumes it.
        if (prior) this.db.prepare(`UPDATE goals SET owner=?,reason=CASE status WHEN 'active' THEN 'PM exited' ELSE reason END,status='suspended'
          WHERE gid=? AND session=? AND status IN ('active','suspended')`).run(o.token, group, session);
        this.db.prepare(`UPDATE goals SET status='closed',reason='PM changed' WHERE gid=? AND owner<>? AND status IN ('active','suspended')`).run(group, o.token);
      }
      for (const old of conflicts) {
        if (old.session === session && old.gid === group && old.stream === stream) continue;
        this.revoke(old.gid, old.stream);
      }
      // If a released/dead session is explicitly moved, never restore it into two roles.
      this.db.prepare(`UPDATE members SET session='',token=NULL WHERE session=? AND NOT(gid=? AND stream=?)`).run(session, group, stream);
      this.db.prepare(`INSERT INTO members(gid,stream,session,token,pid,pane,zellij,state,state_at,heartbeat)
        VALUES(?,?,?,?,?,?,?,'idle',?,?) ON CONFLICT(gid,stream) DO UPDATE SET
        session=excluded.session,
        token=excluded.token,pid=excluded.pid,pane=excluded.pane,zellij=excluded.zellij,
        state=CASE WHEN members.session=excluded.session AND members.state IN ('blocked','error','interrupted','needs review')
          THEN members.state ELSE 'idle' END,state_at=excluded.state_at,heartbeat=excluded.heartbeat`)
        .run(group, stream, session, o.token, loc.pid, loc.pane ?? null, loc.zellij ?? null, now, now);
      if (stream === PM) return;
      this.db.prepare("INSERT INTO streams(gid,name,title) VALUES(?,?,?) ON CONFLICT DO NOTHING").run(group, stream, stream);
      // Pi saves a conversation with its first reply, before any tool runs. If that file never appeared, no receipt ever will.
      const lost = loc.reload ? undefined : conflicts.find(c => c.gid === group && c.stream === stream && isAbsolute(c.session) && !existsSync(c.session));
      if (lost) for (const q of this.db.prepare("SELECT id,batch FROM messages WHERE gid=? AND target=? AND state='claimed' AND claim_session=?").all(group, stream, lost.session)) {
        const a = { dispatch: Number(q.id), batch: String(q.batch) };
        this.db.prepare("UPDATE messages SET state='received' WHERE id=?").run(a.dispatch);
        this.db.prepare("UPDATE attempts SET ended=? WHERE batch=?").run(now, a.batch);
        this.insertReport({ group, stream, session: lost.session, token: "" }, { outcome: "interrupted", created: now, body: "The session ended before its first reply was saved. No action was recorded." }, a);
      }
    });
    this.signal(); return o;
  }
  release(o: Owner): void {
    if (this.db.prepare("UPDATE members SET token=NULL,heartbeat=? WHERE gid=? AND stream=? AND session=? AND token=?")
      .run(Date.now(), o.group, o.stream, o.session, o.token).changes) this.signal();
  }
  private revoke(group: string, stream: string) {
    this.db.prepare(`UPDATE dispatches SET watching=NULL WHERE watching IS NOT NULL AND id IN
      (SELECT id FROM messages WHERE gid=? AND (target=? OR ?='${PM}'))`).run(group, stream, stream);
    if (stream !== PM) this.db.prepare(`UPDATE attempts SET ended=? WHERE ended IS NULL AND dispatch IN
      (SELECT id FROM messages WHERE gid=? AND target=?)`).run(Date.now(), group, stream);
  }
  /** Manual leave is distinct from shutdown: do not restore this Pi session on restart. */
  forget(o: Owner): void {
    const now = Date.now();
    this.tx(() => {
      if (!this.owns(o)) return;
      this.revoke(o.group, o.stream);
      this.db.prepare(`UPDATE members SET session='',token=NULL,pane=NULL,zellij=NULL,state='left',state_at=?,heartbeat=?
        WHERE gid=? AND stream=?`).run(now, now, o.group, o.stream);
    });
    this.signal();
  }
  update(o: Owner, state?: string): void {
    const now = Date.now(), where = [o.group, o.stream, o.session, o.token];
    if (state !== undefined && this.db.prepare("UPDATE members SET state=?,state_at=?,heartbeat=? WHERE gid=? AND stream=? AND session=? AND token=? AND state<>?")
      .run(state, now, now, ...where, state).changes) { this.signal(); return; }
    this.db.prepare("UPDATE members SET heartbeat=? WHERE gid=? AND stream=? AND session=? AND token=?").run(now, ...where);
  }
  private activeGoal(o: Owner, request?: string) {
    const g = this.goal(o);
    if (!g || g.status === "closed" || g.status === "needs review") return;
    if (g.status !== "active" || g.owner !== o.token || g.coordination !== request) throw Error("No active project authority.");
    return g;
  }
  send(o: Owner, stream: string, body: string, source: string, repeatKey?: string, request?: string, options: SendOptions = {}, pendingReads: string[] = [], anchor?: Anchor): { id: number; state: string; previous?: boolean; historical?: boolean } {
    let changed = false;
    const result = this.tx(() => {
      if (o.stream !== PM || !this.owns(o)) throw Error("Only the current PM can dispatch work");
      const target = this.statusOf(o.group, stream);
      if (stream === PM || !target) throw Error("Dispatch requires a registered stream");
      const goal = this.activeGoal(o, request), prior = options.afterResult;
      if ("remaining" in options) throw Error("Omit remaining. All unfinished items are derived from the frozen result.");
      let a = assignment(options.contract);
      const payload = digest(JSON.stringify([body, source, repeatKey ?? null, options.contract ? a.contract : undefined, prior, options.gap, options.basis]));
      const key = prior ? digest(JSON.stringify([goal?.id, prior])) : options.contract ? payload : digest(JSON.stringify([body, source, repeatKey ?? null]));
      const old = this.db.prepare(`SELECT q.id,q.state,x.payload,x.goal,COALESCE(x.recipient,q.claim_session) AS recipient
        FROM messages q LEFT JOIN assignments x ON x.dispatch=q.id
        WHERE q.gid=? AND q.sender=? AND q.target=? AND q.dedupe=?`).get(o.group, o.stream, stream, key);
      if (old) {
        if (old.payload && old.payload !== payload) throw Error("Conflicting payload for the same logical writer action.");
        const receipt = { id: Number(old.id), state: String(old.state) };
        if (old.recipient && old.recipient !== target.session) return { ...receipt, previous: true };
        return (options.contract || prior) && old.goal !== (goal?.id ?? anchor?.id ?? null) ? { ...receipt, historical: true } : receipt;
      }
      if (prior) {
        const r = this.result(o, stream, undefined, prior);
        const label = `${stream} result #${prior}`;
        if (repeatKey || body || options.contract) throw Error(`${label}: keep the original instructions. Omit repeat, prompt, file and contract.`);
        if (!text(options.basis)) throw Error(`${label}: supply a verified basis for continuation.`);
        if (!r.autonomous || !r.card || !r.contract) throw Error(`${label} has no frozen autonomous assignment.`);
        if (r.previous) throw Error(`${label} belongs to a previous stream session. Check the original writer.`);
        if (r.truncated || !["idle", "blocked"].includes(r.outcome)) throw Error(`${label} is ${r.truncated ? "truncated" : r.outcome}. Check what it already did, then send a new handoff for the remaining work.`);
        const proof = this.db.prepare(`SELECT d.pm_session,d.request,r.viewed,b.disposition,t.ended,
            (SELECT MIN(m.id) FROM messages m JOIN assignments x ON x.dispatch=m.id WHERE m.gid=q.gid
              AND m.target=q.target AND m.id>q.id AND x.autonomous=1 AND m.state<>'held') AS newer
          FROM reports r JOIN dispatches d ON d.id=r.dispatch LEFT JOIN decisions b ON b.result=r.id
          LEFT JOIN messages q ON q.id=d.id AND q.batch=r.batch AND q.state='received' AND q.claim_session=r.session
          LEFT JOIN attempts t ON t.batch=q.batch AND t.dispatch=d.id AND t.session=r.session AND t.started IS NOT NULL
          WHERE r.id=?`).get(prior);
        if (r.goal !== goal?.id || !proof || proof.pm_session !== o.session || !proof.request || proof.request !== (goal?.request ?? request))
          throw Error(`${label} belongs to another project or PM request. Do not redispatch it.`);
        if (proof.viewed == null) throw Error(`Read ${label} first with stream_result({stream:${JSON.stringify(stream)},result:${prior}}).`);
        if (proof.ended == null) throw Error(`${label}: check receipt, start and settlement in the original session. Do not resend.`);
        if (proof.disposition != null && !["pending", "waiting", "correct"].includes(String(proof.disposition))) throw Error(`${label} already ${proof.disposition}.`);
        if (proof.newer) throw Error(`${label} superseded by dispatch #${proof.newer}. Inspect that assignment.`);
        const open = remaining(r.card);
        a = assignment(r.contract);
        if (options.gap !== undefined) {
          if (!text(options.gap) || r.outcome !== "idle" || r.declared !== "DONE" || r.gaps?.length)
            throw Error("A gap requires a complete DONE result contradicted by integration evidence.");
          const repeated = this.db.prepare(`WITH RECURSIVE chain(id) AS (SELECT ? UNION
            SELECT x.prior FROM chain c JOIN reports r ON c.id=r.id JOIN assignments x ON x.dispatch=r.dispatch WHERE x.prior IS NOT NULL)
            SELECT 1 FROM chain JOIN decisions ON result=id WHERE disposition='continued' AND gap IS NOT NULL AND basis=?`)
            .get(prior, options.basis.trim());
          if (repeated) throw Error("Unchanged integration evidence. Do not repeat a handback.");
          body = `Recheck the original deliverable from result ${prior} within its existing scope. Provide fresh evidence and any required review.\nIntegration gap: ${options.gap}`;
        } else {
          if (!open.length) throw Error("No unfinished items. Only a verified integration gap can reopen an unaccepted DONE.");
          a.card = { rev: 0, current: open[0], todo: r.card.todo, done: r.card.done, lessons: r.card.lessons, evidence: r.card.evidence, updates: [] };
          validateCard(a);
          body = `Continue only unfinished IDs ${open.join(",")} from result ${prior} under the original contract. Recheck evidence; do not repeat completed actions.`;
        }
        body += `\nPM fact (not permission): ${options.basis}`;
        this.recordDecision(o, { result: prior, disposition: "continued", basis: options.basis.trim(), gap: options.gap });
      } else if (options.gap !== undefined || options.basis !== undefined) throw Error("Use the continue action with a reviewed result and verified basis.");
      if (a.autonomous && (!target.live || target.heartbeatAgeMs > OVERDUE)) throw Error("The stream's session is not live. Check it before dispatch.");
      // A pending contract (including an explicit retry) cannot follow its name to a new session.
      // Hold it only when committing a new handoff, never while a claim or attempt is open.
      if (target.live) this.db.prepare(`UPDATE messages SET state='held' WHERE gid=? AND target=? AND state='pending' AND batch IS NULL
        AND EXISTS (SELECT 1 FROM assignments WHERE dispatch=messages.id AND autonomous=1 AND recipient<>?)
        AND NOT EXISTS (SELECT 1 FROM attempts WHERE dispatch=messages.id AND ended IS NULL)`).run(o.group, stream, target.session);
      // Revocation ends the exact attempt without inventing a report. An unconfirmed
      // claim still needs a receipt, even when the original session has gone away.
      const writer = this.db.prepare(`SELECT q.id,q.state FROM messages q JOIN assignments x ON x.dispatch=q.id
        LEFT JOIN attempts a ON a.dispatch=q.id AND a.batch=q.batch AND a.session=q.claim_session
        WHERE q.gid=? AND q.target=? AND x.autonomous=1 AND
          (q.state IN ('pending','claimed') OR (q.state='received' AND a.ended IS NULL)) ORDER BY q.id LIMIT 1`).get(o.group, stream);
      const conflict = (a.autonomous && (target.claimed ?? target.active ?? target.unknown)) || writer?.id;
      if (conflict) {
        const reason = conflict === target.claimed ? "unconfirmed. Check unconfirmed delivery in the stream's /streams menu"
          : conflict === target.active ? "active. Use the update action only for new verified facts"
          : writer?.state === "pending" ? "queued, not started" : "start unknown. Check the original session";
        throw Error(`Existing or uncertain writer: ${stream} #${conflict} ${reason}. Do not resend.`);
      }
      // An unrelated dispatch may start before registration. Fence just the pending files
      // across all participants without guessing either a reader or a positive allowance.
      if (request) for (const path of pendingReads) {
        this.db.prepare("INSERT OR IGNORE INTO allowances VALUES(?,?,?,?,'',0,0)").run(o.group, o.session, goal?.request ?? request, path);
      }
      if (anchor) {
        if (goal || prior || !a.autonomous || anchor.request !== request) throw Error("Project changed before dispatch.");
        this.openProject(o, anchor);
      }
      changed = this.enqueue(o, stream, key, body, source);
      const id = Number(this.db.prepare("SELECT last_insert_rowid() AS id").get()!.id);
      this.db.prepare("INSERT INTO dispatches(id,pm_session,request) VALUES(?,?,?)").run(id, o.session, goal?.request ?? request ?? null);
      this.db.prepare("INSERT INTO assignments VALUES(?,?,?,?,?,?,?,?)").run(id, goal?.id ?? anchor?.id ?? null, Number(a.autonomous), a.autonomous ? target.session : null,
        JSON.stringify(a.contract), JSON.stringify(a.card), prior ?? null, payload);
      if (a.autonomous) this.db.prepare("UPDATE streams SET status='open',conclusion='' WHERE gid=? AND name=?").run(o.group, stream);
      return { id, state: "pending" };
    });
    if (changed) this.signal(); return result;
  }
  private enqueue(o: Owner, stream: string, key: string, body: string, source: string): boolean {
    return !!this.db.prepare(`INSERT INTO messages(gid,sender,target,dedupe,body,source,created) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(gid,sender,target,dedupe) DO NOTHING`).run(o.group, o.stream, stream, key, body, source, Date.now()).changes;
  }
  private notify(o: Owner, key: string, body: string, batch?: string, source = "notice"): number | false {
    if (!this.enqueue(o, PM, eventKey(o.session, key), body, source)) return false;
    const id = Number(this.db.prepare("SELECT last_insert_rowid() AS id").get()!.id);
    if (batch) this.db.prepare("INSERT INTO notices(message,batch) VALUES(?,?)").run(id, batch);
    return id;
  }
  event(o: Owner, key: string, body: string, batch?: string, state?: string): void {
    if (o.stream === PM) return;
    const changed = this.tx(() => {
      const source = key.startsWith("exit:") ? "hint:dead" : key.startsWith("dialog:") ? "hint:dialog" : state === "idle" ? "hint:idle" : "notice";
      if (!this.owns(o)) return false;
      const now = Date.now();
      if (!this.notify(o, key, body, batch, source)) return false;
      if (state) this.setState(o, state, now);
      return true;
    });
    if (changed) this.signal();
  }
  private setState(o: Owner, state: string, now = Date.now()) {
    this.db.prepare("UPDATE members SET state=?,state_at=?,heartbeat=? WHERE gid=? AND stream=? AND token=?").run(state, now, now, o.group, o.stream, o.token);
  }
  /** A native delivery start, not a claim or a journal receipt, proves execution. */
  start(o: Owner, dispatch: number, batch: string): boolean {
    const changed = this.tx(() => {
      const now = Date.now();
      if (o.stream === PM || !this.owns(o) || !this.eligible(o, dispatch) || !this.db.prepare(`UPDATE attempts SET started=?
        WHERE dispatch=? AND batch=? AND session=? AND started IS NULL AND ended IS NULL AND EXISTS
          (SELECT 1 FROM messages WHERE id=? AND gid=? AND target=? AND claim_session=? AND batch=? AND state='claimed')`)
        .run(now, dispatch, batch, o.session, dispatch, o.group, o.stream, o.session, batch).changes) return false;
      this.db.prepare(`INSERT INTO cards(batch,snapshot,activity,progress,observed,baseline)
        SELECT ?,initial,?,?,?,? FROM assignments WHERE dispatch=?`).run(batch, now, now, now, now, dispatch);
      this.db.prepare(`UPDATE dispatches SET watching=? WHERE id=? AND EXISTS (SELECT 1 FROM assignments x JOIN goals g ON g.id=x.goal
        WHERE x.dispatch=dispatches.id AND x.autonomous=1 AND g.status='active' AND g.session=dispatches.pm_session
          AND g.request=dispatches.request)`).run(batch, dispatch);
      return true;
    });
    if (changed) this.signal(); return changed;
  }
  active(o: Owner): (Attempt & { request: string | null }) | undefined {
    if (!this.owns(o)) return;
    return this.db.prepare(`SELECT a.batch,a.dispatch,a.request FROM attempts a JOIN messages q ON q.id=a.dispatch AND q.batch=a.batch
      WHERE q.gid=? AND q.target=? AND a.session=? AND a.started IS NOT NULL AND a.ended IS NULL`)
      .get(o.group, o.stream, o.session) as (Attempt & { request: string | null }) | undefined;
  }
  park(o: Owner, batch: string, request: string) {
    this.tx(() => {
      if (this.active(o)?.batch === batch) this.db.prepare("UPDATE attempts SET request=? WHERE batch=? AND request IS NULL").run(request, batch);
    });
  }
  // Names are addresses, not grants. A stream's endpoint is its exact started batch;
  // the PM's is the live coordination generation, not the durable project request.
  private channel(o: Owner): Channel | undefined {
    if (!this.owns(o)) return;
    const g = this.db.prepare(`SELECT * FROM goals WHERE gid=? AND status='active'`).get(o.group) as Goal | undefined;
    if (!g) return;
    const peers = new Map<string, Participant>();
    const rows = this.db.prepare(`SELECT m.stream,m.pid,m.session,m.token,q.id,q.batch,a.ended,r.outcome,r.declared,c.snapshot
      FROM members m
      LEFT JOIN messages q ON q.id=(SELECT MAX(id) FROM messages WHERE gid=m.gid AND target=m.stream AND state<>'held' AND sender='pm')
      LEFT JOIN dispatches d ON d.id=q.id AND d.pm_session=? AND d.request=?
      LEFT JOIN assignments x ON x.dispatch=d.id AND x.autonomous=1 AND x.goal=? AND x.recipient=m.session
      LEFT JOIN attempts a ON a.dispatch=x.dispatch AND a.batch=q.batch AND a.session=m.session AND a.started IS NOT NULL
      LEFT JOIN cards c ON c.batch=a.batch
      LEFT JOIN reports r ON r.batch=a.batch AND r.session=m.session AND r.dispatch=q.id
      WHERE m.gid=? AND m.token IS NOT NULL AND m.heartbeat>=? AND m.state NOT IN ('interrupted','error','needs review')
        AND (m.stream='pm' OR (q.state='received' AND q.claim_session=m.session AND c.batch IS NOT NULL))`)
      .all(g.session, g.request, g.id, o.group, Date.now() - OVERDUE);
    for (const r of rows) {
      if (!alive(Number(r.pid))) continue;
      if (r.stream === PM) {
        if (r.session === g.session && r.token === g.owner) peers.set(PM, { batch: g.coordination, dispatch: 0, settled: false });
      } else if (r.ended == null || (r.outcome === "idle" && r.declared === "DONE") ||
          (r.outcome === "blocked" && !r.declared && JSON.parse(String(r.snapshot)).pmWait)) {
        peers.set(String(r.stream), { batch: String(r.batch), dispatch: Number(r.id), settled: r.ended != null });
      }
    }
    const me = peers.get(o.stream);
    if (me && peers.has(PM)) return { goal: g.id, generation: g.coordination, me, peers };
  }
  contacts(o: Owner, batch: string, full = false) {
    const c = this.channel(o);
    if (!c || c.me.batch !== batch || c.me.settled) return "";
    const names = this.db.prepare("SELECT stream FROM members WHERE gid=? AND stream<>? ORDER BY stream").all(o.group, o.stream).map(r => String(r.stream));
    const list = [...names.filter(t => c.peers.has(t)), ...names.filter(t => !c.peers.has(t)).map(t => `${t} (unavailable)`)];
    return `You: ${o.stream}. Contacts: ${full ? list.join(", ") : list.slice(0, 8).join(", ") + (list.length > 8 ? ` … see ${o.stream === PM ? "stream_status" : "stream_checkpoint"}({})` : "")}`;
  }
  private checkExchange(c: Channel, q: Exchange) {
    const from = c.peers.get(q.sender), to = c.peers.get(q.target);
    if (q.goal !== c.goal || q.generation !== c.generation || from?.batch !== q.origin || (q.ask && from.settled) || to?.batch !== q.recipient) return unavailable;
    if (!q.answer && q.deadline && Date.now() >= q.deadline) return "timed out; no answer";
    if (!q.ask && !q.shown && to.settled) return "not delivered; recipient settled";
    return q.reason;
  }
  message(o: Owner, batch: string, n: Note, request: string, passive?: number) {
    validateNote(n);
    let changed = false;
    const receipt = this.tx(() => {
      const c = this.channel(o);
      if (!c || c.me.batch !== batch || !request || (o.stream === PM && c.generation !== request) ||
          (c.me.settled && !passive) || (passive && n.action !== "reply")) throw Error("No current project channel.");
      if (n.action === "ask" || n.action === "inform") {
        const to = c.peers.get(n.target), ask = Number(n.action === "ask");
        if (!to || n.target === o.stream) throw Error("Choose another available project participant.");
        if (!ask && to.settled) throw Error("Not delivered: no active work context.");
        const args = [c.goal, c.generation, o.stream, batch, n.target, to.batch, ask, n.text];
        changed = !!this.db.prepare(`INSERT OR IGNORE INTO exchanges(goal,generation,sender,origin,target,recipient,ask,body) VALUES(?,?,?,?,?,?,?,?)`).run(...args).changes;
        const q = this.db.prepare(`SELECT * FROM exchanges WHERE goal=? AND generation=? AND sender=? AND origin=? AND target=? AND recipient=? AND ask=? AND body=?`).get(...args) as Exchange;
        if (!ask) return { text: `Notice ${q.id}: ${q.reason ?? (q.shown ? "presented" : changed ? "saved" : "already saved")}. One-way; no reply expected. Do not resend.` };
        return { text: `Q${q.id}: ${q.reason ?? (q.answer ? "answered" : q.shown ? "presented" : "saved, not confirmed")}` };
      }
      const id = Number(n.target.slice(1));
      const q = this.db.prepare("SELECT * FROM exchanges WHERE id=? AND ask=1 AND goal=? AND generation=?").get(id, c.goal, c.generation) as Exchange | undefined;
      if (!q) throw Error("No matching project question.");
      const reason = this.checkExchange(c, q);
      if (n.action === "reply") {
        if (reason || q.target !== o.stream || q.recipient !== batch || !q.shown || (q.picked ? passive !== id : !!passive) ||
            (q.answer && q.answer !== n.text)) throw Error("Not your open question or already answered.");
        changed = !!this.db.prepare("UPDATE exchanges SET answer=? WHERE id=? AND answer IS NULL").run(n.text, id).changes;
        return { text: `Q${id} answered.` };
      }
      if (q.sender !== o.stream || q.origin !== batch) throw Error("Wait only for your own question.");
      if (reason || q.answer) {
        this.db.prepare("UPDATE exchanges SET seen=1,reason=?,waiting=NULL WHERE id=?").run(reason, id);
        return { text: `Q${id} from ${q.target}: ${reason ?? JSON.stringify(q.answer)}` };
      }
      if (this.db.prepare(`SELECT 1 FROM exchanges WHERE goal=? AND generation=? AND waiting IS NOT NULL AND origin IN (?,?) AND id<>?`)
          .get(c.goal, c.generation, batch, q.recipient, id) || (q.waiting && q.waiting !== request)) throw Error("Already waiting; avoid mutual waits. Coordinate dependencies with PM.");
      this.db.prepare("UPDATE exchanges SET waiting=?,deadline=COALESCE(deadline,?) WHERE id=?").run(request, Date.now() + OVERDUE, id);
      return { text: `Q${id}`, parked: true };
    });
    if (changed || n.action === "wait") this.signal(); return receipt;
  }
  /** Check readiness without consuming. Only the matching live delivery can release the wait. */
  questionWait(o: Owner, batch: string, request: string, consume?: number) {
    const check = () => {
      const q = this.db.prepare(`SELECT e.*,g.status,g.coordination FROM exchanges e JOIN goals g ON g.id=e.goal
        WHERE e.origin=? AND e.waiting=? AND e.sender=? AND g.gid=?`).get(batch, request, o.stream, o.group) as
        (Exchange & Pick<Goal, "status" | "coordination">) | undefined;
      if (!q || (consume !== undefined && q.id !== consume) || !this.owns(o)) return;
      const c = this.channel(o);
      if (!c || c.generation !== q.generation || c.me.settled || c.me.batch !== batch) {
        // A PM reload can temporarily remove its token. Never wake a stream on retired authority.
        if (consume !== undefined || o.stream === PM || this.active(o)?.batch !== batch) return;
        const retired = q.coordination !== q.generation || q.status !== "active" || Date.now() >= q.deadline!;
        return { id: q.id, ready: false, retired };
      }
      const reason = this.checkExchange(c, q), ready = !!(reason || q.answer);
      if (consume !== undefined) {
        if (!ready) return;
        this.db.prepare("UPDATE exchanges SET waiting=NULL,reason=? WHERE id=?").run(reason, q.id);
      }
      return { id: q.id, ready, retired: false };
    };
    return consume === undefined ? check() : this.tx(check);
  }
  /** Project whole entries, unseen first. A passive reservation is never replayed. */
  notes(o: Owner, batch: string, passive?: number, priority?: number) {
    const incoming = `recipient=? AND target=? AND answer IS NULL AND reason IS NULL AND (ask=1 OR shown=0)`;
    const filter = passive ? `${incoming} AND picked=1 AND id=?` : `(${incoming} AND picked=0) OR
      (origin=? AND sender=? AND seen=0 AND waiting IS NULL AND (ask=1 OR shown=0))`;
    const args = [batch, o.stream, ...(passive ? [passive] : [batch, o.stream])];
    // Negative hint only. Recheck the channel, generation and projected rows under the write lock.
    if (!this.db.prepare(`SELECT 1 FROM exchanges WHERE ${filter} LIMIT 1`).get(...args)) return "";
    return this.tx(() => {
      const c = this.channel(o);
      if (!c || c.me.batch !== batch || (c.me.settled && !passive)) return "";
      // Both goal IDs are text. Unary + excludes SQLite's whole-project dedupe index, not the identity check.
      const rows = this.db.prepare(`SELECT * FROM exchanges WHERE +goal=? AND generation=? AND (${filter}) ORDER BY id=? DESC,shown,id`)
        .all(c.goal, c.generation, ...args, priority ?? -1) as Exchange[];
      let text = "";
      for (const q of rows) {
        const incoming = q.target === o.stream, reason = this.checkExchange(c, q);
        if (incoming ? reason : !reason && !q.answer) continue;
        const line = incoming ? `${q.sender} ${q.ask ? `asks Q${q.id}` : "informs"}: ${JSON.stringify(q.body)}` :
          `${q.target} ${q.ask ? `Q${q.id}` : `notice ${q.id}`}: ${reason ?? JSON.stringify(q.answer)}`;
        if (Buffer.byteLength(text + line) + 1 > 4096) break;
        text += `\n${line}`;
        this.db.prepare(incoming ? "UPDATE exchanges SET shown=1 WHERE id=?" : "UPDATE exchanges SET seen=1 WHERE id=?").run(q.id);
      }
      return text;
    });
  }
  reserveQuestion(o: Owner, valid: (a: Attempt) => boolean) {
    // Like claim(), leave the writer free on quiet scans. Recheck the exact endpoint inside the transaction.
    if (!this.db.prepare(`SELECT 1 FROM exchanges e JOIN goals g ON g.id=e.goal AND g.coordination=e.generation
      WHERE g.gid=? AND g.status='active' AND e.target=? AND e.ask=1 AND e.answer IS NULL AND e.reason IS NULL AND e.picked=0 LIMIT 1`)
      .get(o.group, o.stream)) return;
    return this.tx(() => {
      const c = this.channel(o);
      if (!c || !(o.stream === PM ? this.waiting(o, c.generation) : c.me.settled) || !valid(c.me)) return;
      const rows = this.db.prepare(`SELECT * FROM exchanges WHERE goal=? AND generation=? AND target=? AND recipient=? AND ask=1
        AND answer IS NULL AND reason IS NULL AND picked=0 ORDER BY id`).all(c.goal, c.generation, o.stream, c.me.batch) as Exchange[];
      const q = rows.find(row => !this.checkExchange(c, row));
      if (!q) return;
      this.db.prepare("UPDATE exchanges SET picked=1 WHERE id=?").run(q.id);
      return { id: q.id, batch: c.me.batch, dispatch: c.me.dispatch };
    });
  }
  questionFacts(o: Owner, id: number) {
    // The PM may quote only the asker's existing assignment; a stream sees its own shared evidence.
    const c = this.channel(o);
    const q = this.db.prepare("SELECT * FROM exchanges WHERE id=? AND target=? AND picked=1").get(id, o.stream) as Exchange | undefined;
    if (!q || !c || this.checkExchange(c, q)) return "";
    const worker = o.stream === PM ? q.sender : o.stream;
    const a = this.card(o, c.peers.get(worker)!.dispatch, worker);
    return a ? bounded(JSON.stringify({ deliverable: a.contract.deliverable, needs: a.contract.needs, evidence: a.card.evidence, updates: a.card.updates }), 2048) : "";
  }
  unanswered(o: Owner, id: number) {
    if (this.owns(o) && this.db.prepare(`UPDATE exchanges SET reason='no answer' WHERE id=? AND target=? AND picked=1 AND answer IS NULL
        AND goal IN (SELECT id FROM goals WHERE gid=?)`).run(id, o.stream, o.group).changes) this.signal();
  }
  // A committed handoff does not depend on PM liveness.
  private eligible(o: Owner, id: number) {
    const a = this.db.prepare("SELECT recipient FROM assignments WHERE dispatch=? AND autonomous=1").get(id);
    return !a || a.recipient === o.session;
  }
  card(o: Owner, dispatch: number, stream = o.stream, result?: number): Assignment | undefined {
    if (!this.owns(o) || (o.stream !== PM && o.stream !== stream)) return;
    const r = this.db.prepare(`SELECT x.contract,x.autonomous,x.goal,c.batch,COALESCE(c.snapshot,x.initial) AS snapshot
      FROM assignments x JOIN messages q ON q.id=x.dispatch LEFT JOIN reports r ON r.id=? AND r.dispatch=q.id
      LEFT JOIN cards c ON c.batch=COALESCE(r.batch,q.batch)
      WHERE q.gid=? AND q.target=? AND q.id=? AND (?='${PM}' OR (q.claim_session=? AND r.id IS NULL))`).get(result ?? null, o.group, stream, dispatch, o.stream, o.session);
    if (!r) return;
    const card: Card = JSON.parse(String(r.snapshot));
    const a: Assignment = { contract: JSON.parse(String(r.contract)), card, autonomous: !!r.autonomous, goal: r.goal ? String(r.goal) : undefined };
    if (card.question && card.answerIndex !== undefined) {
      const fact = card.updates[card.answerIndex];
      const status = this.correctionReceipt(String(r.batch), correctionKey(fact, card.question));
      if (status) a.reply = { question: card.question, fact, status };
    }
    return a;
  }
  private correctionReceipt(batch: string, hash: string): NonNullable<Assignment["reply"]>["status"] | undefined {
    const old = this.db.prepare("SELECT shown FROM corrections WHERE batch=? AND hash=?").get(batch, hash);
    if (old) return old.shown ? "presented" : this.db.prepare("SELECT 1 FROM reports WHERE batch=?").get(batch) ? "settled unseen" : "saved";
  }
  checkpoint(o: Owner, batch: string, rev: number, call: string, patch: Patch): Card {
    const card = this.tx(() => {
      const job = this.active(o);
      if (!job || job.batch !== batch) throw Error("Not the active dispatch.");
      const a = this.card(o, job.dispatch);
      if (!a) throw Error("Missing contract.");
      const hash = digest(JSON.stringify([rev, patch])), now = Date.now();
      const saved = this.db.prepare("SELECT hash FROM checkpoints WHERE batch=? AND call=?").get(batch, call);
      if (saved?.hash === hash) return a.card;
      if (saved || rev !== a.card.rev) throw Error(`Stale checkpoint; read current revision ${a.card.rev}.`);
      const prior = a.card.coordinate;
      const progress = merge(a, patch, now);
      // Progress or switching to an all-blocked wait must not invalidate an in-flight answer.
      if (patch.coordinate && (!a.card.question || prior !== a.card.coordinate)) {
        const body = `#${job.dispatch} coordination needed: ${bounded(a.card.coordinate!, 360)}`;
        a.card.answerIndex = undefined;
        if (a.autonomous && remaining(a.card).length) {
          const id = this.notify(o, `coordinate:${batch}:${a.card.rev}`, body, batch, "question");
          if (!id) throw Error("Conflicting coordination notice.");
          a.card.question = id;
          validateCard(a);
        } else {
          a.card.question = undefined;
          const key = digest(JSON.stringify([a.card.done, a.card.evidence, a.card.lessons, a.card.waitingFor]));
          this.notify(o, `coordinate:${batch}:${key}`, body, batch);
        }
      }
      this.db.prepare("INSERT INTO checkpoints VALUES(?,?,?)").run(batch, call, hash);
      this.db.prepare(`UPDATE cards SET snapshot=?,activity=? WHERE batch=?`).run(JSON.stringify(a.card), now, batch);
      if (progress) {
        this.dismissAlert(batch);
        this.db.prepare("UPDATE cards SET progress=?,alert=NULL WHERE batch=?").run(now, batch);
      }
      return a.card;
    });
    if (patch.coordinate) this.signal();
    return card;
  }
  correct(o: Owner, stream: string, dispatch: number, request: string, fact: string, replyTo?: number) {
    return this.tx(() => {
      const rejected = (reason: string) => Error(`${stream} #${dispatch} · update not sent: ${reason}`);
      if (o.stream !== PM || !this.owns(o)) throw rejected("Only the current owner of the original PM session can update work.");
      if (!text(fact)) throw rejected("Supply a nonblank fact without NUL characters.");
      const goal = this.activeGoal(o, request), a = this.card(o, dispatch, stream);
      if (!a)
        throw rejected(`No matching dispatch for this stream. Check its running contract with stream_status({stream:${JSON.stringify(stream)}}).`);
      if (goal?.id !== a.goal) throw rejected("Dispatch is outside the active project. Check the original goal.");
      if (!a.autonomous) throw rejected("A relay has no autonomous contract to update.");
      const q = this.db.prepare(`SELECT m.state,m.batch,m.claim_session,x.recipient FROM dispatches d
        JOIN messages m ON m.id=d.id JOIN assignments x ON x.dispatch=d.id
        WHERE d.id=? AND d.pm_session=? AND d.request=?`).get(dispatch, o.session, goal?.request ?? request);
      if (!q) throw rejected("Check the original PM request and session; this dispatch does not match.");
      if (q.state === "held") throw rejected("Delivery held. Check the original handoff; do not resend.");
      const target = this.statusOf(o.group, stream);
      if (!target || target.session !== q.recipient || (q.batch && target.session !== q.claim_session))
        throw rejected("stream session changed. Check the original receipt; never replace an uncertain writer.");
      if (q.state === "pending") throw rejected("Contract queued, not started. Check the original receipt; do not resend.");
      if (typeof q.batch !== "string" || !q.batch) throw rejected("Missing delivery receipt. Check the original session; do not resend.");
      const card = a.card, hash = correctionKey(fact, replyTo), old = this.correctionReceipt(q.batch, hash);
      if (!old && target.active !== dispatch) {
        const report = this.db.prepare("SELECT id FROM reports WHERE batch=? AND dispatch=?").get(q.batch, dispatch);
        if (report) throw rejected(`Dispatch ended. Read stream_result({stream:${JSON.stringify(stream)},result:${report.id}}). Only for verified, unblocked remaining work use continue with result and basis.`);
        const state = q.state === "claimed" ? "Claimed, start unconfirmed" : "Receipt without a confirmed live attempt or result";
        throw rejected(`${state}. Check the original delivery; do not resend or replace the writer.`);
      }
      if (replyTo !== undefined && replyTo !== card.question) throw rejected("Check the current question with stream_status before replying.");
      if (card.question && card.answerIndex === undefined && replyTo === undefined) throw rejected(`Answer the current question with replyTo=${card.question}.`);
      if (old) return old;
      if (replyTo && card.answerIndex !== undefined) throw rejected("Question already answered. Do not replace the decision.");
      if (!target.live || target.heartbeatAgeMs > OVERDUE) throw rejected("Live ownership uncertain. Check the original receipt; do not replace the writer.");
      if (!card.updates.includes(fact)) card.updates.push(fact);
      if (replyTo) card.answerIndex = card.updates.indexOf(fact);
      validateCard(a);
      this.db.prepare("INSERT INTO corrections(batch,hash) VALUES(?,?)").run(q.batch, hash);
      this.db.prepare("UPDATE cards SET snapshot=? WHERE batch=?").run(JSON.stringify(a.card), q.batch);
      return "saved";
    });
  }
  presented(o: Owner, batch: string, card: Card) {
    this.tx(() => {
      if (this.active(o)?.batch !== batch) return;
      const show = this.db.prepare("UPDATE corrections SET shown=? WHERE batch=? AND hash=? AND shown IS NULL");
      for (const fact of card.updates) show.run(Date.now(), batch, correctionKey(fact));
      if (card.question && card.answerIndex !== undefined)
        show.run(Date.now(), batch, correctionKey(card.updates[card.answerIndex], card.question));
    });
  }
  /** PM and live streams debit the same original request. */
  private account(o: Owner, key: string) {
    if (!this.owns(o)) throw Error("Stream owner changed.");
    if (o.stream === PM) {
      const g = this.goal(o);
      return [o.group, o.session, g?.status === "active" && g.coordination === key ? g.request : key];
    }
    const a = this.active(o);
    if (!a || a.batch !== key) throw Error("No live assignment for this allowance.");
    const d = this.db.prepare("SELECT pm_session,request FROM dispatches WHERE id=?").get(a.dispatch)!;
    return [o.group, d.pm_session, d.request];
  }
  budget(o: Owner, request: string, path: string, limit: number, owner: string, used = 0) {
    this.tx(() => {
      if (o.stream !== PM || !text(request) || !text(path) || !Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(used) || used < 0 ||
          (owner !== "*" && !this.statusOf(o.group, owner))) throw Error("Specify a shared read path, positive limit and owner (* or stream).");
      const goal = this.activeGoal(o, request);
      request = goal?.request ?? request;
      const key = [o.group, o.session, request, path];
      const old = this.db.prepare("SELECT owner,cap FROM allowances WHERE gid=? AND pm_session=? AND request=? AND path=?").get(...key);
      if (old?.owner === owner && old.cap === limit) return;
      if (old ? old.cap !== 0 : this.db.prepare("SELECT 1 FROM dispatches WHERE pm_session=? AND request=?").get(o.session, request))
        throw Error("Register once before dispatch. Do not reset or expand a shared allowance.");
      this.db.prepare(`INSERT INTO allowances VALUES(?,?,?,?,?,?,?) ON CONFLICT(gid,pm_session,request,path)
        DO UPDATE SET owner=excluded.owner,cap=excluded.cap,used=excluded.used WHERE cap=0`).run(...key, owner, limit, used);
    });
  }
  allowances(o: Owner, key: string) {
    return this.db.prepare(`SELECT path,owner,cap,used,MAX(0,cap-used) AS remaining FROM allowances WHERE gid=? AND pm_session=? AND request=?`)
      .all(...this.account(o, key)).map(row => ({ path: String(row.path), owner: String(row.owner), cap: Number(row.cap), used: Number(row.used), remaining: Number(row.remaining) }));
  }
  charge(o: Owner, key: string, path: string) {
    this.tx(() => {
      const args = [...this.account(o, key), path];
      const row = this.db.prepare("SELECT owner,used,cap FROM allowances WHERE gid=? AND pm_session=? AND request=? AND path=?").get(...args);
      if (!row) return;
      if (!row.owner) throw Error("Shared read pending PM registration. Continue unrelated work.");
      if (Number(row.used) >= Number(row.cap)) throw Error("Shared read allowance exhausted. Reuse verified facts; continue unrelated work.");
      if (row.owner !== "*" && row.owner !== o.stream) throw Error(`Shared read reserved for ${row.owner}. Continue unrelated work.`);
      this.db.prepare("UPDATE allowances SET used=used+1 WHERE gid=? AND pm_session=? AND request=? AND path=?").run(...args);
    });
  }
  private settledNotices(group: string) {
    return this.db.prepare(`SELECT q.id FROM messages q JOIN notices n ON n.message=q.id JOIN reports r ON r.batch=n.batch
      JOIN decisions b ON b.result=r.id WHERE q.gid=? AND q.target='${PM}' AND q.state='pending'
      AND q.source='result' AND b.disposition IN ('accepted','continued')`).all(group);
  }
  private recordDecision(o: Owner, d: Decision) {
    if (!text(d.basis) || Buffer.byteLength(JSON.stringify(d)) > 8192 || (d.disposition !== "accepted" && d.disposition !== "continued" && !text(d.gap)))
      throw Error("Supply verified basis and any remaining gap (8 KiB max).");
    this.db.prepare(`INSERT INTO decisions VALUES(?,?,?,?) ON CONFLICT(result) DO UPDATE SET disposition=excluded.disposition,basis=excluded.basis,gap=excluded.gap`)
      .run(d.result, d.disposition, d.basis, d.gap ?? null);
    // A resolved dialog must not leave a phantom wait after the result itself is handled.
    if (d.disposition === "accepted" || d.disposition === "continued") this.reconcileInbox(o, true);
  }
  coordination(o: Owner, request: string) {
    if (o.stream !== PM || !this.owns(o)) throw Error("PM changed.");
    return this.db.prepare(`SELECT q.target AS stream,q.id AS dispatch,q.state,r.id AS result,b.disposition,a.started,k.progress,(r.outcome='idle' AND r.declared='DONE') AS acceptable,
        CASE WHEN b.disposition IN ('pending','correct','waiting') THEN b.gap END AS gap,
        json_extract(k.snapshot,'$.question') AS question
      FROM dispatches d JOIN assignments x ON d.id=x.dispatch JOIN messages q ON q.id=d.id
      LEFT JOIN attempts a ON a.batch=q.batch AND a.dispatch=q.id LEFT JOIN cards k ON k.batch=a.batch
      LEFT JOIN reports r ON r.batch=q.batch LEFT JOIN decisions b ON b.result=r.id
      LEFT JOIN goals g ON g.id=x.goal WHERE q.gid=? AND d.pm_session=? AND x.autonomous=1 AND
      ${forRequest} ORDER BY q.id`)
      .all(o.group, o.session, o.token, request).map(row => ({ stream: String(row.stream), dispatch: Number(row.dispatch),
        state: String(row.state), started: row.started, progress: row.progress, question: row.question,
        result: Number(row.result) || undefined, disposition: row.disposition as string | null, acceptable: !!row.acceptable,
        gap: row.gap ? String(row.gap) : undefined }));
  }
  /** Accepting settles one result. Only a conclusion, or drop, ends the stream itself. */
  decide(o: Owner, request: string, d: Decision) {
    this.tx(() => {
      const goal = this.activeGoal(o, request);
      const r = this.db.prepare(`SELECT r.stream,r.dispatch,x.goal,b.disposition,b.basis FROM reports r JOIN assignments x ON r.dispatch=x.dispatch JOIN dispatches p ON p.id=x.dispatch
        JOIN messages q ON q.id=p.id AND q.batch=r.batch AND q.state='received' LEFT JOIN decisions b ON b.result=r.id
        WHERE r.gid=? AND r.id=? AND r.viewed IS NOT NULL AND p.pm_session=? AND (p.request=? OR x.goal IS NOT NULL)`)
        .get(o.group, d.result, o.session, request);
      if (o.stream !== PM || !this.owns(o) || !r || r.goal !== (goal?.id ?? null) || !["accepted", "pending"].includes(d.disposition))
        throw Error("Read the exact result for this goal before recording a disposition.");
      const name = String(r.stream), stream = this.stream(o.group, name)!, accepted = r.disposition === "accepted";
      if (r.disposition === "continued" || accepted && (d.disposition !== "accepted" || !text(d.conclusion) || stream.status !== "open"))
        throw Error("Result already settled. To finish its stream, accept it again with a conclusion.");
      if (d.disposition === "accepted") {
        const report = this.result(o, name, undefined, d.result);
        if (report.previous || report.outcome !== "idle" || report.declared !== "DONE" || report.truncated || text(d.gap))
          throw Error("Cannot accept an incomplete, blocked, truncated or superseded result.");
        if (report.autonomous && report.gaps?.length) throw Error(`Unresolved evidence: ${report.gaps.join("; ")}`);
        if (!report.oracleRun && (report.contract?.oracle || (!text(d.oracleNotRequired) && text(d.conclusion) && /oracle/i.test(stream.ask))))
          throw Error("No witnessed completed stream Oracle. Do not accept an unmet review requirement.");
        if (text(d.conclusion)) {
          if (Buffer.byteLength(d.conclusion) > 500) throw Error("Give the conclusion in one or two sentences (500 bytes max).");
          const newer = this.latestContract(o.group, name);
          if (newer !== r.dispatch) throw Error(`${name} has a newer contract #${newer}. Settle that result first.`);
          this.db.prepare("UPDATE streams SET status='done',conclusion=? WHERE gid=? AND name=?").run(d.conclusion.trim(), o.group, name);
        }
        d = { ...d, basis: [accepted && r.basis, d.basis, d.oracleNotRequired && `Oracle not required: ${d.oracleNotRequired}`].filter(Boolean).join("\n") };
      }
      this.recordDecision(o, d);
    });
    if (text(d.conclusion)) this.writeIndex(o.group);
  }
  private latestContract(group: string, name: string) {
    return this.db.prepare(`SELECT MAX(q.id) AS id FROM messages q JOIN assignments x ON x.dispatch=q.id
      WHERE q.gid=? AND q.target=? AND x.autonomous=1 AND q.state<>'held'`).get(group, name)?.id as number | null;
  }
  streams(group: string): Stream[] {
    return this.db.prepare("SELECT * FROM streams WHERE gid=? ORDER BY rowid").all(group) as unknown as Stream[];
  }
  stream(group: string, name: string): Stream | undefined {
    return this.db.prepare("SELECT * FROM streams WHERE gid=? AND name=?").get(group, name) as Stream | undefined;
  }
  /** Numbers are never reused, so an old W3 always means the same work. */
  nextName(group: string): string {
    const used = this.streams(group).map(s => Number(/^W(\d+)$/.exec(s.name)?.[1] ?? 0));
    return `W${Math.max(0, ...used) + 1}`;
  }
  openStream(o: Owner, request: string, s: Pick<Stream, "name" | "title" | "ask" | "deliverable" | "folder">, anchor?: Anchor, session?: string): Stream {
    this.tx(() => {
      if (o.stream !== PM || !this.owns(o)) throw Error("Only the current PM can open a stream.");
      const goal = this.activeGoal(o, request);
      if (this.stream(o.group, s.name)) throw Error(`${s.name} already exists. Continue it with stream_send, or choose another name.`);
      if (!goal) {
        if (!anchor || anchor.request !== request) throw Error("Cannot verify the original project request.");
        this.openProject(o, anchor);
      }
      this.db.prepare("INSERT INTO streams(gid,name,title,ask,deliverable,folder,status) VALUES(?,?,?,?,?,?,'open')")
        .run(o.group, s.name, s.title, s.ask, s.deliverable, s.folder);
      // Offline until the first contract reopens it, like any closed stream session.
      if (session) this.db.prepare("INSERT INTO members(gid,stream,session,pid,state,state_at,heartbeat) VALUES(?,?,?,0,'idle',?,?)").run(o.group, s.name, session, Date.now(), Date.now());
    });
    this.streamFile(o.group, s.name);
    this.writeIndex(o.group);
    return this.stream(o.group, s.name)!;
  }
  dropStream(o: Owner, request: string, name: string, reason: string) {
    this.tx(() => {
      if (o.stream !== PM || !this.owns(o) || !this.activeGoal(o, request)) throw Error("Only the active PM project can drop a stream.");
      if (this.stream(o.group, name)?.status !== "open") throw Error(`${name} is not an open stream.`);
      const row = this.statusOf(o.group, name);
      if (row?.active || row?.claimed) throw Error(`${name} #${row.active ?? row.claimed} is running or unconfirmed. Send it an update that the user cancelled the work, then drop it when it settles.`);
      this.db.prepare(`UPDATE messages SET state='held' WHERE gid=? AND target=? AND state='pending'`).run(o.group, name);
      this.db.prepare("UPDATE streams SET status='dropped',conclusion=? WHERE gid=? AND name=?").run(reason, o.group, name);
    });
    this.signal(); this.writeIndex(o.group);
  }
  /** Ask finished sessions the PM opened to exit now instead of after their quiet time. Each still exits by itself, once idle. */
  closeSessions(o: Owner, name?: string): string[] {
    if (o.stream !== PM || !this.owns(o)) throw Error("Only the PM can close stream sessions.");
    const s = name ? this.stream(o.group, name) : undefined, live = this.onlineStreams(o.group);
    if (name && !s) throw Error(`No stream named ${name}.`);
    if (s?.status === "open") throw Error(`${name} is unfinished. Accept its result with a conclusion, or drop it, then close it.`);
    if (s && live.includes(s.name) && !s.launched) throw Error(`The user opened ${name}'s session by hand; only they can close it.`);
    return live.filter(n => (!name || n === name) && this.db.prepare(
      "UPDATE streams SET launched=1 WHERE gid=? AND name=? AND launched>0 AND status IN ('done','dropped')").run(o.group, n).changes);
  }
  private streamDir(group: string) {
    return join(String(this.db.prepare("SELECT project FROM groups WHERE id=?").get(group)!.project), ".tmp", "streams");
  }
  /** The runtime writes only the header. The stream itself keeps the rest current. */
  streamFile(group: string, name: string): string {
    const s = this.stream(group, name);
    if (!s) throw Error(`No stream named ${name}. Open it first with stream({action:"open"}).`);
    const slug = s.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 48);
    const file = s.file || join(this.streamDir(group), `${slug && slug !== name.toLowerCase() ? `${name}-${slug}` : name}.md`);
    if (!existsSync(file)) {
      mkdirSync(dirname(file), { recursive: true });
      const quote = (v: string) => v.split("\n").map(line => `> ${line}`).join("\n");
      writeFileSync(file, `# ${name} · ${s.title}\n\nOpened: ${new Date().toISOString().slice(0, 10)}${s.folder ? `\nFolder: ${s.folder}` : ""}\n\n## Request (user's words)\n\n${s.ask ? quote(s.ask) : "See the contract."}\n\n## Deliverable\n\n${s.deliverable || "See the contract."}\n\n## Current conclusion\n\nNone yet.\n`, { flag: "wx" });
    }
    if (!s.file) this.db.prepare("UPDATE streams SET file=? WHERE gid=? AND name=?").run(file, group, name);
    return file;
  }
  /** A view of the table above, never a second source of truth. */
  private writeIndex(group: string) {
    const cell = (v: string) => v.replace(/\s+/g, " ").replaceAll("|", "\\|");
    const rows = this.streams(group).filter(s => s.status !== "new").map(s =>
      `| ${s.file ? `[${s.name}](<${basename(s.file)}>)` : s.name} | ${cell(s.title)} | ${s.status} | ${cell(s.conclusion)} |`);
    const file = join(this.streamDir(group), "index.md"), next = `${file}.${process.pid}`;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(next, `# Streams\n\nGenerated. Edit the stream files, not this list.\n\n| Stream | Work | Status | Conclusion |\n|---|---|---|---|\n${rows.join("\n")}\n`);
    renameSync(next, file);
  }
  /** Contracts that occupy a live session. A dead session does not hold a slot. */
  busyStreams(group: string): string[] {
    return this.db.prepare(`SELECT DISTINCT q.target,m.pid FROM messages q JOIN assignments x ON x.dispatch=q.id
      JOIN members m ON m.gid=q.gid AND m.stream=q.target AND m.token IS NOT NULL
      LEFT JOIN attempts a ON a.batch=q.batch WHERE q.gid=? AND x.autonomous=1 AND (q.state IN ('pending','claimed') OR
        (q.state='received' AND a.started IS NOT NULL AND a.ended IS NULL))`).all(group).filter(r => alive(Number(r.pid))).map(r => String(r.target));
  }
  /** The file of a contract that has not touched it since it started. */
  staleFile(o: Owner, batch: string): string | undefined {
    const file = this.streamFile(o.group, o.stream), started = this.db.prepare("SELECT started FROM attempts WHERE batch=?").get(batch)?.started;
    return statSync(file).mtimeMs < Number(started) ? file : undefined;
  }
  launched(group: string, name: string, at: number) {
    this.db.prepare("UPDATE streams SET launched=? WHERE gid=? AND name=?").run(at, group, name);
  }
  /** Finished work in a session the PM opened: "now" if the PM asked to close it. The conversation stays on disk and reopens with the next contract. */
  retired(o: Owner): "now" | "later" | undefined {
    const row = this.owns(o) && !this.active(o) && this.db.prepare(`SELECT s.launched FROM streams s WHERE s.gid=? AND s.name=? AND s.launched>0 AND s.status IN ('done','dropped')
      AND NOT EXISTS (SELECT 1 FROM messages q WHERE q.gid=s.gid AND q.target=s.name AND q.state IN ('pending','claimed'))`).get(o.group, o.stream);
    return row ? row.launched === 1 ? "now" : "later" : undefined;
  }
  private insertReport(o: Owner, r: Omit<Settlement, keyof Attempt>, attempt?: Attempt, entry?: string) {
    const text = bounded(r.body);
    const saved = this.db.prepare(`INSERT INTO reports(gid,stream,session,dispatch,batch,entry,created,outcome,declared,body,truncated)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(o.group, o.stream, o.session, attempt?.dispatch ?? null, attempt?.batch ?? null,
        entry ?? null, r.created, r.outcome, r.declared ?? null, text, Number(!!r.truncated || text !== r.body));
    if (!saved.changes) return false;
    const excerpt = bounded(text.replace(/\s*STATUS:DONE\s*$/, "").trim().replace(/\s+/g, " "), 360);
    const summary = `${r.outcome}${attempt ? ` (#${attempt.dispatch})` : ""} · new result ${saved.lastInsertRowid}${r.declared ? ` · declared ${r.declared}` : ""}`;
    return this.notify(o, `result:${saved.lastInsertRowid}`, summary + (excerpt ? ` · self-report: ${excerpt}` : ""), attempt?.batch, attempt ? "result" : "share");
  }
  finish(o: Owner, r: Settlement): void {
    const changed = this.tx(() => {
      const a = this.active(o);
      if (!a || a.dispatch !== r.dispatch || a.batch !== r.batch) return false;
      this.dismissAlert(a.batch);
      this.db.prepare("UPDATE attempts SET ended=? WHERE batch=?").run(r.created, a.batch);
      if (r.oracleRun) this.db.prepare("INSERT INTO oracle_runs VALUES(?,?)").run(a.batch, r.oracleRun);
      this.setState(o, r.outcome);
      return this.insertReport(o, r, a);
    });
    if (changed) this.signal();
  }
  share(o: Owner, entry: string, body: string, declared?: string): void {
    const changed = this.tx(() => {
      if (o.stream === PM || !this.owns(o)) throw Error("Not the current stream.");
      return this.insertReport(o, { outcome: "human-selected share", created: Date.now(), body, declared }, undefined, entry);
    });
    if (changed) this.signal();
  }
  result(o: Owner, stream: string, dispatch?: number, id?: number): Report {
    if (o.stream !== PM || !this.owns(o)) throw Error("Only the current PM can read reports.");
    if (dispatch !== undefined && id === undefined) {
      const attempts = this.db.prepare(`SELECT r.id FROM messages q JOIN attempts a ON a.dispatch=q.id LEFT JOIN reports r ON r.batch=a.batch
        WHERE q.gid=? AND q.target=? AND q.id=?`).all(o.group, stream, dispatch);
      if (attempts.length > 1) throw Error(`Multiple attempts; specify result: ${attempts.map(a => a.id ?? "unavailable").join(", ")}`);
    }
    const report = this.db.prepare(`SELECT r.id,r.dispatch,r.session,r.created,r.outcome,r.declared,r.body,r.truncated,
        q.source,q.body AS assignment,r.session<>m.session AS previous,(SELECT run FROM oracle_runs WHERE batch=r.batch) AS oracleRun FROM reports r
        JOIN members m ON m.gid=r.gid AND m.stream=r.stream LEFT JOIN messages q ON q.id=r.dispatch
        WHERE r.gid=? AND r.stream=? ${id === undefined ? "" : "AND r.id=?"} ${dispatch === undefined ? "" : "AND r.dispatch=?"}
        ORDER BY r.id DESC LIMIT 1`).get(o.group, stream, ...[id, dispatch].filter(n => n !== undefined)) as Report | undefined;
    if (report) {
      const a = report.dispatch ? this.card(o, report.dispatch, stream, report.id) : undefined;
      return { ...report, ...a, gaps: a && gaps(a, report.declared), previous: !!report.previous, truncated: !!report.truncated };
    }
    const job = dispatch === undefined ? undefined : this.db.prepare(`SELECT state FROM messages WHERE gid=? AND target=? AND id=? AND sender='${PM}'`)
      .get(o.group, stream, dispatch);
    const row = this.statusOf(o.group, stream);
    const reason = row?.active && (dispatch === undefined || row.active === dispatch)
      ? `#${row.active} ${row.live && row.heartbeatAgeMs <= OVERDUE ? "running" : "started; outcome unknown"}`
      : job?.state ?? (id === undefined && row?.claimed ? `#${row.claimed} unconfirmed` : id === undefined && row?.queued ? `#${row.queued} queued` : "no matching history");
    throw Error(`No matching report (${reason}). Receipt is not completion; older streams may only provide a summary.`);
  }
  view(o: Owner, id: number): void {
    if (o.stream !== PM) return;
    this.db.prepare(`UPDATE reports SET viewed=? WHERE gid=? AND id=? AND viewed IS NULL AND EXISTS
      (SELECT 1 FROM members WHERE gid=? AND stream='${PM}' AND session=? AND token=?)`).run(Date.now(), o.group, id, o.group, o.session, o.token);
  }
  overview(o: Owner, goal: string) {
    if (this.goal(o)?.id !== goal) throw Error("Goal not bound to this PM.");
    return this.db.prepare(`SELECT q.target AS stream,q.id AS dispatch,q.state,a.started,a.ended,r.id AS result,b.disposition,b.basis,b.gap
      FROM assignments x JOIN messages q ON q.id=x.dispatch LEFT JOIN attempts a ON a.batch=q.batch
      LEFT JOIN reports r ON r.batch=a.batch LEFT JOIN decisions b ON b.result=r.id WHERE x.goal=? ORDER BY q.id`).all(goal);
  }
  /** Check before consuming human input; repeat inside the binding transaction. */
  checkResume(o: Owner, goal: string) {
    this.rebind(o, goal, "check");
  }
  /** Reconcile every unresolved delegation. Never convert a delivery receipt into an execution or retry. */
  private rebind(o: Owner, goal: string, mode: "check" | "resume") {
    if (this.unconfirmed(o)) throw Error("Check unconfirmed delivery.");
    const items = this.overview(o, goal).filter(i => i.disposition !== "accepted" && i.disposition !== "continued");
    const roster = this.status(o.group);
    for (const item of items) {
      const worker = roster.find(r => r.stream === item.stream)!, q = this.detail(o.group, Number(item.dispatch))!;
      if (!this.card(o, q.id, worker.stream)?.autonomous) continue;
      // An offline session keeps its own receipts. It settles its interrupted work when the PM reopens it.
      if (!worker.live) continue;
      const available = worker.heartbeatAgeMs <= OVERDUE;
      if (item.state === "pending") {
        if (!available || !this.db.prepare("SELECT 1 FROM assignments WHERE dispatch=? AND recipient=?").get(q.id, worker.session))
          throw Error(`Check queued assignment #${q.id} before proceeding.`);
        // A committed queue entry may still start normally; start() binds its exact new batch. Not a wait yet.
        continue;
      }
      if (!q.batch || item.started == null || item.state !== "received" || worker.session !== q.session ||
          (item.result ? item.ended == null : !available || worker.active !== item.dispatch || worker.state === "waiting"))
        throw Error(`Check original ownership and receipt for #${item.dispatch}.`);
      // The resumed turn itself reviews settled results. Do not mint a second wake.
      if (mode === "resume" && !item.result) this.db.prepare("UPDATE dispatches SET watching=? WHERE id=?").run(q.batch, q.id);
    }
  }
  /** Native starts normally bind the batch. Opt in here for relays and older streams. */
  watchDispatch(o: Owner, id: number, request: string): boolean {
    if (o.stream !== PM) return false;
    const wait = () => this.waiting(o, request, undefined, id);
    const lookup = this.db.prepare(`SELECT a.batch,a.ended,d.watching,m.pid,m.token,m.heartbeat,m.state FROM messages q JOIN dispatches d ON d.id=q.id
      JOIN attempts a ON a.batch=q.batch AND a.dispatch=q.id JOIN members m ON m.gid=q.gid AND m.stream=q.target AND m.session=a.session
      LEFT JOIN assignments x ON x.dispatch=d.id LEFT JOIN goals g ON g.id=x.goal
      WHERE q.gid=? AND q.id=? AND d.pm_session=? AND a.started IS NOT NULL AND ${forRequest}`);
    const job = () => lookup.get(o.group, id, o.session, o.token, request);
    const row = job();
    if (!row || (row.ended === null && !liveTarget(row))) return false;
    if (row.watching === row.batch) return wait();
    return this.tx(() => {
      const current = job();
      if (!this.owns(o) || !current || (current.ended === null && !liveTarget(current))) return false;
      this.db.prepare("UPDATE dispatches SET watching=? WHERE id=?").run(current.batch, id);
      return wait();
    });
  }
  waiting(o: Owner, request: string, ids?: number[], dispatch?: number): boolean {
    if (o.stream !== PM || !this.owns(o) || ids?.length === 0) return false;
    // CROSS JOIN keeps SQLite on the inbox and unfinished index first, not every historical watch.
    const jobs = this.db.prepare(`WITH candidates AS (
      SELECT n.batch,1 AS notice FROM messages e JOIN notices n ON n.message=e.id
      WHERE e.gid=? AND e.target='${PM}' AND ${ids ? `e.state='claimed' AND e.id IN (${ids.map(() => "?").join()})` : `e.state='pending'
      UNION ALL SELECT a.batch,0 FROM members t JOIN attempts a ON a.session=t.session
      WHERE t.gid=? AND a.started IS NOT NULL AND a.ended IS NULL`})
      SELECT w.notice,m.pid,m.token,m.heartbeat,m.state FROM candidates w CROSS JOIN attempts a ON a.batch=w.batch
      CROSS JOIN dispatches d ON d.id=a.dispatch AND d.watching=a.batch CROSS JOIN messages q ON q.id=d.id AND q.batch=a.batch
      JOIN members m ON m.gid=q.gid AND m.stream=q.target AND m.session=a.session
      LEFT JOIN assignments x ON x.dispatch=d.id LEFT JOIN goals g ON g.id=x.goal
      WHERE q.gid=? AND d.pm_session=? AND ${forRequest} AND a.started IS NOT NULL ${dispatch ? "AND d.id=?" : ""}`)
      .all(o.group, ...(ids ?? [o.group]), o.group, o.session, o.token, request, ...(dispatch ? [dispatch] : []));
    return jobs.some(j => j.notice || liveTarget(j));
  }
  activity(o: Owner, batch: string, at?: number, wait?: { kind: string; due?: number }) {
    this.db.prepare(`UPDATE cards SET activity=MAX(activity,?),wait=?,due=? WHERE batch=? AND EXISTS (
      SELECT 1 FROM attempts a JOIN messages q ON q.batch=a.batch AND q.id=a.dispatch JOIN members m ON m.gid=q.gid AND m.stream=q.target
      WHERE a.batch=cards.batch AND a.ended IS NULL AND m.session=a.session AND m.token=?)`)
      .run(at ?? 0, wait?.kind ?? null, wait?.due ?? null, batch, o.token);
  }
  private dismissAlert(batch: string) {
    // A withdrawn hint was never delivered. Keep a delivered episode latched until real progress.
    if (!this.db.prepare("UPDATE messages SET state='withdrawn' WHERE state='pending' AND id=(SELECT alert FROM cards WHERE batch=?)").run(batch).changes) return false;
    this.db.prepare("UPDATE cards SET alert=NULL WHERE batch=?").run(batch);
    return true;
  }
  private monitor(worker: Owner, r: StatusRow, delivering = false) {
    if (!r.active) return false;
    const c = this.db.prepare(`SELECT c.batch,c.baseline,c.observed,c.alert FROM cards c JOIN messages q ON q.batch=c.batch
      JOIN assignments x ON q.id=x.dispatch LEFT JOIN goals g ON g.id=x.goal
      WHERE q.id=? AND x.autonomous=1 AND g.status IS NOT 'closed'`).get(r.active);
    if (!c) return false;
    const batch = String(c.batch), now = Date.now(), elapsed = now - Number(c.observed);
    const unavailable = !r.live || r.unconfirmed || r.heartbeatAgeMs > OVERDUE || r.state === "waiting" ||
      (r.wait && !r.due && r.wait !== "child") || elapsed < 0 || elapsed > OVERDUE;
    if (unavailable) {
      this.db.prepare("UPDATE cards SET baseline=?,observed=? WHERE batch=?").run(now, now, batch);
      return !!c.alert && this.dismissAlert(batch);
    }
    if (!delivering) this.db.prepare("UPDATE cards SET observed=? WHERE batch=?").run(now, batch);
    // A known ETA defers notification; it must not continually restart the observation window.
    if (r.due && now < r.due + 60_000) return !!c.alert && this.dismissAlert(batch);
    const window = now - Number(c.baseline);
    const silence = Math.min(window, r.activityAgeMs!), noEvidence = Math.min(window, r.progressAgeMs!);
    const reason = noEvidence >= 45 * 60000 ? `no reported progress for ${Math.floor(noEvidence/60000)}m`
      : silence >= 15 * 60000 ? `no observed activity for ${Math.floor(silence/60000)}m` : "";
    if (!reason) return !!c.alert && this.dismissAlert(batch);
    if (c.alert || delivering) return false;
    const key = `stall:${batch}:${randomUUID()}`;
    if (!this.notify(worker, key, `#${r.active} · possible stall: ${reason} · item ${r.item ?? "waiting"}; inspect before acting`, batch, "hint:stall")) return false;
    this.db.prepare(`UPDATE cards SET alert=(SELECT id FROM messages WHERE gid=? AND sender=? AND target='${PM}' AND dedupe=?) WHERE batch=?`)
      .run(worker.group, worker.stream, eventKey(worker.session, key), batch);
    return true;
  }
  /** Called under the PM's writer lock. A pre-claim check may retire, but never generate, incidents. */
  private reconcileInbox(o: Owner, delivering: boolean) {
    let changed = false;
    const facts = new Map<string, { valid: Set<string>; exit: string; since: number; active?: number }>();
    for (const r of this.status(o.group)) {
      if (r.stream === PM) continue;
      const { token, state_at } = this.db.prepare("SELECT token,state_at FROM members WHERE gid=? AND stream=?").get(o.group, r.stream)!;
      const worker = { group: o.group, stream: r.stream, session: r.session, token: String(token) };
      if ((!delivering || r.stalled) && this.monitor(worker, r, delivering)) changed = true;
      const current = new Map<string, string>();
      if (token && !r.live) current.set("dead", "offline (process exited)");
      else if (r.live && r.heartbeatAgeMs > OVERDUE) current.set("late", "heartbeat overdue; work may still be running");
      if ((r.oldestUnconfirmedAgeMs ?? 0) > OVERDUE) current.set(`claimed:${r.claimed}`, `#${r.claimed} unconfirmed; check delivery, not resent`);
      if (r.unstarted) current.set(`received:${r.unstarted}`, `#${r.unstarted} received but start unknown; check the original pane`);
      if (!r.active && !r.unconfirmed && (r.oldestPendingAgeMs ?? 0) > OVERDUE)
        current.set(`pending:${r.queued}`, `#${r.queued} still queued; not started`);
      const valid = new Set(current.keys());
      if (!r.live) valid.add("dead"); // Includes graceful exits with a released token.
      if (r.live && r.state === "waiting") valid.add("dialog");
      if (r.live && !r.active && r.state === "idle" && !current.has("late")) valid.add("idle");
      facts.set(r.stream, { valid, exit: eventKey(r.session, `exit:${token}`), since: Number(state_at), active: r.active });
      const previous = this.db.prepare("SELECT token,kind FROM incidents WHERE gid=? AND stream=?").all(o.group, r.stream);
      for (const old of previous) {
        const kind = String(old.kind);
        if ((kind.includes(":") || old.token === worker.token) && current.delete(kind)) continue;
        this.db.prepare("DELETE FROM incidents WHERE gid=? AND stream=? AND kind=?").run(o.group, r.stream, old.kind);
      }
      if (delivering) continue;
      for (const [kind, message] of current) {
        this.db.prepare("INSERT INTO incidents VALUES(?,?,?,?)").run(o.group, r.stream, worker.token, kind);
        const key = kind === "dead" ? `exit:${worker.token}` : `incident:${randomUUID()}`;
        if (this.notify(worker, key, message, this.active(worker)?.batch, `hint:${kind}`)) changed = true;
      }
    }
    const withdraw = this.db.prepare("UPDATE messages SET state='withdrawn' WHERE id=? AND state='pending'");
    for (const n of this.settledNotices(o.group)) { withdraw.run(n.id); changed = true; }
    // Newest first: consume each current hint once, across the entire pending inbox, not just the next page.
    const hints = this.db.prepare(`SELECT q.id,q.sender,q.source,q.body,q.created,q.dedupe,n.batch,a.dispatch,c.alert,g.status
      FROM messages q LEFT JOIN notices n ON n.message=q.id LEFT JOIN attempts a ON a.batch=n.batch
      LEFT JOIN cards c ON c.batch=n.batch LEFT JOIN assignments x ON x.dispatch=a.dispatch LEFT JOIN goals g ON g.id=x.goal
      WHERE q.gid=? AND q.target='${PM}' AND q.state='pending' AND q.source GLOB 'hint:*'
      ORDER BY q.id DESC`).all(o.group);
    for (const n of hints) {
      const f = facts.get(String(n.sender));
      if (!f) continue;
      if (n.alert === n.id) {
        if (n.status === "closed" || n.dispatch !== f.active) { this.dismissAlert(String(n.batch)); changed = true; }
        continue;
      }
      const kind = String(n.source).slice(5);
      const delivery = /^(pending|claimed|received):(\d+)$/.exec(kind);
      if (delivery) {
        // The roster shows the latest receipt only. A newer job or a closed goal cannot prove an older start.
        const job = this.db.prepare(`SELECT q.state,a.started FROM messages q LEFT JOIN attempts a ON a.batch=q.batch
          WHERE q.gid=? AND q.id=? AND q.sender='${PM}' AND q.target=?`).get(o.group, delivery[2], n.sender);
        if (!job) continue;
        if (delivery[1] === "received" && job.state === "received" && job.started === null) continue;
      } else if (!["idle", "dialog", "dead", "late", "stall"].includes(kind)) continue;
      // The exit event is committed just before release. Do not drop it in that gap.
      if (kind === "dead" && n.dedupe === f.exit) f.valid.add(kind);
      const superseded = (kind === "idle" || kind === "dialog") && Number(n.created) < f.since;
      if ((!delivery && n.status === "closed") || superseded || !f.valid.delete(kind)) {
        withdraw.run(n.id); changed = true;
      }
    }
    return changed;
  }
  scan(o: Owner): void {
    if (o.stream === PM && this.tx(() => this.owns(o) && this.reconcileInbox(o, false))) this.signal();
  }
  /** Only ordinary successes can wait briefly for a sibling. Never claim mail while collecting it. */
  collectingResults(o: Owner, goal: string) {
    return !!this.db.prepare(`SELECT MIN(m.source='result' AND r.outcome IS 'idle' AND r.declared IS 'DONE'
        AND r.truncated IS 0 AND x.goal IS ? AND d.watching IS r.batch) AS ready
      FROM messages m LEFT JOIN notices n ON n.message=m.id LEFT JOIN reports r ON r.batch=n.batch
      LEFT JOIN assignments x ON x.dispatch=r.dispatch LEFT JOIN dispatches d ON d.id=r.dispatch
      WHERE m.gid=? AND m.target='${PM}' AND m.state='pending'
      AND EXISTS (SELECT 1 FROM assignments s JOIN dispatches w ON w.id=s.dispatch JOIN attempts a ON a.batch=w.watching
        WHERE s.goal=? AND s.autonomous=1 AND a.started IS NOT NULL AND a.ended IS NULL)`)
      .get(goal, o.group, goal)?.ready;
  }
  claim(o: Owner, sharesOnly = false): { batch: string; messages: Message[] } | undefined {
    // Periodic reconciliation on a quiet system should read, not take a writer lock.
    const pending = `gid=? AND target=? AND state='pending'${sharesOnly ? " AND source='share'" : ""}`;
    if (!this.db.prepare(`SELECT 1 FROM messages WHERE ${pending} LIMIT 1`).get(o.group, o.stream)) return;
    let cleaned = false;
    const result = this.tx(() => {
      if (!this.owns(o)) return;
      if (this.db.prepare("SELECT 1 FROM messages WHERE gid=? AND target=? AND state='claimed' LIMIT 1").get(o.group, o.stream)) return;
      if (o.stream === PM) cleaned = this.reconcileInbox(o, true);
      const messages = this.db.prepare(`SELECT id,sender AS "from",body,source FROM messages WHERE ${pending} ORDER BY id LIMIT ?`)
        .all(o.group, o.stream, o.stream === PM ? PM_BATCH_SIZE : 1) as Message[];
      if (!messages.length) return;
      if (o.stream !== PM && (this.active(o) || !this.eligible(o, messages[0].id))) return;
      const batch = randomUUID();
      if (o.stream !== PM) this.db.prepare("INSERT INTO attempts(batch,dispatch,session) VALUES(?,?,?)").run(batch, messages[0].id, o.session);
      this.db.prepare(`UPDATE messages SET state='claimed',batch=?,claim_session=?,claimed_at=? WHERE id IN (${messages.map(() => "?").join(",")})`)
        .run(batch, o.session, Date.now(), ...messages.map(m => m.id));
      return { batch, messages };
    });
    if (result || cleaned) this.signal(); return result;
  }
  unconfirmed(o: Owner) {
    const rows = this.db.prepare(`SELECT q.id,q.batch,q.claim_session AS session FROM messages q JOIN members m ON m.gid=q.gid AND m.stream=q.target
      WHERE m.gid=? AND m.stream=? AND m.session=? AND m.token=? AND q.state='claimed' ORDER BY q.id`).all(o.group, o.stream, o.session, o.token);
    // At most one outstanding batch per inbox (see claim transaction).
    if (rows.length) return { batch: String(rows[0].batch), session: String(rows[0].session), ids: rows.map(r => Number(r.id)) };
  }
  receipt(o: Owner, batch: string, requireStart = false): void {
    const changed = this.tx(() => this.owns(o) && this.db.prepare(`UPDATE messages SET state='received'
      WHERE gid=? AND target=? AND batch=? AND claim_session=? AND state='claimed' ${requireStart ? `AND EXISTS (
        SELECT 1 FROM attempts a WHERE a.batch=messages.batch AND a.dispatch=messages.id AND a.session=messages.claim_session
          AND a.started IS NOT NULL AND (a.ended IS NULL OR EXISTS (SELECT 1 FROM reports WHERE batch=a.batch)))` : ""}`)
      .run(o.group, o.stream, batch, o.session).changes);
    if (changed) this.signal();
  }
  /** An ineligible contract cannot be retried here. Never offer to discard a committed start. */
  repairOption(o: Owner, claim: { batch: string; ids: number[] }) {
    if (this.eligible(o, claim.ids[0])) return "retry";
    if (this.db.prepare("SELECT 1 FROM attempts WHERE batch=? AND dispatch=? AND started IS NULL").get(claim.batch, claim.ids[0])) return "held";
  }
  /** Only a deliberate human decision may clear an ambiguous claim from another session. */
  resolve(o: Owner, batch: string, decision: "received" | "retry" | "held"): void {
    const changed = this.tx(() => {
      const claim = this.unconfirmed(o);
      if (!claim || claim.batch !== batch) return;
      if (!decision || decision !== "received" && decision !== this.repairOption(o, claim))
        throw Error("Check the original session. Do not retry an ineligible contract or set aside a started delivery.");
      const set = decision === "retry" ? "state='pending',batch=NULL,claim_session=NULL,claimed_at=NULL"
        : decision === "received" ? "state='received'" : "state='held'";
      return this.db.prepare(`UPDATE messages SET ${set} WHERE gid=? AND target=? AND batch=? AND state='claimed'`)
        .run(o.group, o.stream, batch).changes;
    });
    if (changed) this.signal();
  }
}
