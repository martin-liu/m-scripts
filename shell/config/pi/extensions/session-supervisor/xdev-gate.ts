/** Parent-owned proof for an explicitly enrolled, single-criterion Pi objective. */
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCandidateEvidence, captureSnapshot, verifySnapshot } from "./xdev-snapshot.ts";

// An async single step still interpolates workflow placeholders. JSON escaping the opening brace
// preserves the decoded evidence and makes the exact pre-dispatch bytes survive that native step.
export function encodeDeliveryPacket(value: unknown): string {
  return JSON.stringify(value).replace(/\{(?=previous\}|outputs\.)/g,"\\u007b");
}
type Snapshot = Awaited<ReturnType<typeof captureSnapshot>>;
type Ref = { path: string; sha256: string };
type Check = { id: string; cwd: string; argv: string[]; expect: string };
type Goal = { v: 1; run: string; repo: string; plan: string; request: string; nonGoals: string[]; limits: string[]; paths: string[]; criteria: [{ id: string; expect: string; checks: [string] }]; checks: [Check] };
export type GatePin = { run: string; session: string; request: string; goalHash: string; policyHash: string };
export type Writer = { id: string; generation: number; runId: string | null; status: string; integration: string };
type StreamRef = Ref & { bytes: number; truncated: boolean };
type Receipt = { checkId: string; snapshot: string; argv: string[]; cwd: string; exit: number | null; signal: string | null; durationMs: number; error: string | null; stdoutRef: StreamRef; stderrRef: StreamRef; truncated: boolean };
type Review = { id: string; taskId: string; generation: number; atRev: number; snapshot: string; packetHash: string; status: "launching" | "started" | "deficient" | "integrated"; runId: string | null; resultHash: string | null };
type State = { v: 1; run: string; binding: {session: string; request: string}; goalHash: string; policyHash: string; rev: number; outcome: "active" | "delivered"; baseline: Snapshot; candidate: Snapshot | null; obligations: Record<string,string>; tasks: Writer[]; receipts: Receipt[]; review: Review | null; settlementKey: string | null };
type MaybePromise<T> = T | Promise<T>;
type Evidence = { completed: boolean; result: string | null; live?: boolean };
type Ports = { current(): boolean; writers(): MaybePromise<Writer[]>; evidence(id: string): MaybePromise<Evidence | null>; spawn(task: string, cwd: string, reviewId: string): Promise<string>; reconcile?(task: string, cwd: string, reviewId: string): MaybePromise<string | null> };
type Decision = {kind: "hold" | "wait" | "delivered" | "alreadySettled"; reason: string; runId?: string};
const hold = (reason: string): Decision => ({kind: "hold", reason});
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hex = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim() && !v.includes("\0");
const list = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const keys = (v: unknown, names: string): v is Record<string, any> => object(v) && Object.keys(v).sort().join(" ") === names.split(" ").sort().join(" ");
const safeId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(v) && !Object.hasOwn(Object.prototype,v);
function requireProof(condition: unknown, reason: string): asserts condition { if (!condition) throw Error(reason); }
const why = (error: unknown) => error instanceof Error ? error.message : String(error);
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x) => object(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
const same = (a: unknown,b: unknown) => canonical(a) === canonical(b);
const within = (dir: string, path: string) => { const rel = relative(dir, path); return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); };
const controlRoot = () => join(homedir(), ".pi", "xdev");
const extensionDir = dirname(dirname(fileURLToPath(import.meta.url)));
const sourcePaths = ["session-supervisor.ts", "worker-launch.ts", "streams.ts", ...["role.ts", "contract.ts", "store.ts", "ui.ts"].map(n => `streams/${n}`), ...["xdev-gate", "xdev-intake", "xdev-snapshot", "provenance", "transcript", "protocol", "ids", "marker", "markdown", "tasks", "wake", "rpc-verify"].map(n => `session-supervisor/${n}.ts`), ...["oracle-delivery", "worker", "oracle", "planner"].map(n => `../agents/${n}.md`)];
const policyFiles = sourcePaths.map(n => resolve(extensionDir, n));
function policyHash() {
  const managed = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  return sha(canonical(policyFiles.map((p,i) => {
    const alias = resolve(managed, "extensions", sourcePaths[i]);
    const target = realpathSync(p);
    // In a managed install bind the discoverable user roles and extensions, not a stale symlink target.
    if (existsSync(join(managed,"extensions","session-supervisor.ts"))) requireProof(realpathSync(alias) === target, `Managed source alias changed: ${alias}`);
    return [target, sha(readFileSync(p))];
  })));
}
const EXT = Symbol.for("pi:xdev:active:v1");
const active: Map<string,GatePin> = ((globalThis as any)[EXT] ??= new Map());
export function setActiveGate(session: string, pin: GatePin | null) { if (pin) active.set(session,pin); else active.delete(session); }
export function activeGate(session: string) { return active.get(session); }
export const GATE_ENTRY = "pi:xdev:enrollment:v1";
export const WORKER_BINDING = "pi.xdev/1";

/** Follow aliases on the existing prefix, including for a new file below a symlink. */
function physical(path: string): string {
  try { return realpathSync(path); } catch (e: any) {
    if (e.code !== "ENOENT" || path === dirname(path)) throw e;
    try { if (lstatSync(path).isSymbolicLink()) throw Error(`Unresolved symlink: ${path}`); } catch (e: any) { if (e.code !== "ENOENT") throw e; }
    return join(physical(dirname(path)),basename(path));
  }
}
function validateGoal(v: unknown): asserts v is Goal {
  requireProof(keys(v,"v run repo plan request nonGoals limits paths criteria checks") && v.v === 1 && safeId(v.run) && text(v.request) && list(v.nonGoals) && list(v.limits) && list(v.paths) && v.paths.length && text(v.repo) && isAbsolute(v.repo) && text(v.plan) && isAbsolute(v.plan), "Invalid v1 enrollment contract or scope");
  requireProof(Array.isArray(v.criteria) && v.criteria.length === 1 && Array.isArray(v.checks) && v.checks.length === 1, "Enroll exactly one material criterion and one approved command");
  const [c] = v.criteria, [t] = v.checks;
  requireProof(keys(c,"id expect checks") && safeId(c.id) && c.id !== "delivery" && text(c.expect) && keys(t,"id cwd argv expect") && safeId(t.id) && same(c.checks,[t.id]) && text(t.expect) && text(t.cwd) && !isAbsolute(t.cwd) && !t.cwd.split(sep).includes("..") && Array.isArray(t.argv) && text(t.argv[0]) && t.argv.every((x: unknown) => typeof x === "string" && !x.includes("\0")), "Invalid sealed criterion, check ID, argv or cwd");
}
function put(dir: string, data: string | Buffer): Ref {
  const digest = sha(data), path = join(dir,"evidence",digest);
  try { writeFileSync(path,data,{flag:"wx", mode:0o600}); } catch (e: any) {
    if (e.code !== "EEXIST") throw e;
    requireProof(sha(readFileSync(path)) === digest,"Existing evidence no longer matches its digest");
  }
  return {path,sha256:digest};
}
function get(dir: string, digest: string): Buffer {
  requireProof(hex(digest),"Missing full evidence digest");
  const bytes = readFileSync(join(dir,"evidence",digest));
  requireProof(sha(bytes) === digest,"Evidence content hash mismatch"); return bytes;
}
function store(dir: string, state: State) {
  const path = join(dir,`gate-${randomUUID()}.tmp`);
  writeFileSync(path,canonical({...state,checksum:sha(canonical(state))}),{flag:"wx",mode:0o600});
  renameSync(path,join(dir,"gate.json"));
}
// Deliberately not a shell sandbox. Inspect explicit mutation operands and evident shell writes;
// out-of-band changes are caught by the pinned hashes and checkpoints before delivery.
export function guardedMutation(pin: GatePin, tool: string, input: Record<string,any>, cwd: string, root = controlRoot()): string | undefined {
  const shell = ["bash","shell","terminal"].includes(tool), code = String(input.command ?? "");
  if (shell && !/(?:>|\b(?:rm|rmdir|mv|cp|ln|tee|install|touch|chmod|chown|mkdir|unlink|truncate|patch|perl|sed|dd|update-ref|pack-refs|checkout|restore|reset|clean|apply|rebase)\b|writeFile|write_text|write_bytes|open\s*\()/.test(code)) return;
  const pathFields = /^(?:path|file|filePath|file_path|from|to|source|destination|dest|target|oldPath|newPath|move_path|output|sessionDir)$/;
  const candidates: string[] = [];
  let patch = "";
  const operands = (v: unknown) => { if (Array.isArray(v)) { v.forEach(operands); return; } if (!object(v)) return;
    for (const [k,x] of Object.entries(v)) { if (pathFields.test(k) && typeof x === "string") candidates.push(x); else if (k === "patch" || k === "patchText") patch += String(x); else if (typeof x === "object") operands(x); }
  };
  if (shell) {
    if (/\b(?:update-ref|symbolic-ref|pack-refs)\b[\s\S]*\brefs\/pi-xdev\b/.test(code)) return "Checkpoint refs are host-owned";
    for (const m of code.matchAll(/(?:"([^"\n]*)"|'([^'\n]*)'|((?:\\.|[^\s;|&><"'()])+))/g)) candidates.push((m[1] ?? m[2] ?? m[3]).replace(/\\(.)/g,"$1"));
  } else {
    if (["read","ls","grep","find"].includes(tool)) return;
    if (tool === "subagent" || tool === "subagent_launch") operands({output:input.output ?? input.options?.output,sessionDir:input.sessionDir ?? input.options?.sessionDir});
    else operands(input);
    if (tool === "apply_patch") patch += String(input.input ?? "");
    for (const m of patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)) candidates.push(m[1]);
  }
  if (!candidates.length && !shell) return;
  try {
    const {goal} = openGate(pin,root);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith("GIT_")));
    const common = execFileSync("git",["rev-parse","--path-format=absolute","--git-common-dir"],{cwd:goal.repo,env,encoding:"utf8"}).trimEnd();
    const native = process.env.PI_SUBAGENTS_TEMP_ROOT || join(tmpdir(),`pi-subagents-uid-${process.getuid?.()}`);
    const managed = process.env.PI_CODING_AGENT_DIR || join(homedir(),".pi","agent");
    const paths = [resolve(root),pin.session,native,join(common,"refs","pi-xdev"),join(common,"packed-refs"),...policyFiles,...sourcePaths.map(f=>resolve(managed,"extensions",f))];
    const branchFiles = [...paths, ...paths.map(physical)];
    // If a recognized git operation names protected tracked files, its pathspecs may be repo-relative.
    const bases = new Set([cwd]);
    if (shell) for (const m of code.matchAll(/(?:^|[;&|]\s*)\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)) bases.add(resolve(cwd,m[1] ?? m[2] ?? m[3]));
    for (const operand of candidates) {
      const name = operand.replace(/^@/,"").replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/,homedir());
      if (!name || name === "--" || (shell && name.startsWith("-"))) continue;
      for (const base of bases) {
        const p = resolve(base,name), real = physical(p);
        if (branchFiles.some(target => [p,real].some(path=>within(target,path) || within(path,target)))) return "Enrolled xdev control, policy and checkpoint paths are read-only";
      }
    }
  } catch (e) { return `Xdev integrity hold: ${why(e)}`; }
}

function keyFor(s: State) { const r = s.review!; return sha(canonical([s.goalHash,r.atRev,r.snapshot,r.id,r.resultHash])); }
function load(dir: string, pin: GatePin) {
  const raw = readFileSync(join(dir,"goal.v1.json"));
  requireProof(sha(raw) === pin.goalHash && policyHash() === pin.policyHash,"Sealed goal or managed policy integrity mismatch; restore original bytes, never re-enroll over it");
  const goal: unknown = JSON.parse(raw.toString()); validateGoal(goal);
  const {checksum,...data} = JSON.parse(readFileSync(join(dir,"gate.json"),"utf8"));
  requireProof(checksum === sha(canonical(data)),"Gate checksum mismatch");
  const s = data as State;
  requireProof(s.v === 1 && s.run === pin.run && goal.run === pin.run && s.goalHash === pin.goalHash && s.policyHash === pin.policyHash && same(s.binding,{session:pin.session,request:pin.request}) && Number.isSafeInteger(s.rev) && s.rev > 0 && hex(s.baseline?.id) && (s.candidate === null || hex(s.candidate?.id)) && Array.isArray(s.tasks) && Array.isArray(s.receipts) && s.receipts.length <= 1,"Malformed gate or request binding");
  const delivered = s.outcome === "delivered", value = delivered ? "satisfied" : "open";
  requireProof((delivered || s.outcome === "active") && same(s.obligations,{[goal.criteria[0].id]:value,delivery:value}),"Unexpected objective obligations");
  if (s.review) {
    const r = s.review;
    requireProof(!!r.id && r.taskId === "delivery" && Number.isSafeInteger(r.generation) && r.generation > 0 && r.atRev === s.rev - Number(delivered) && r.snapshot === s.candidate?.id && hex(r.packetHash) && ["launching","started","integrated","deficient"].includes(r.status) && (r.status === "launching" ? r.runId === null : text(r.runId)),"Stale DELIVERY generation, snapshot or revision");
  }
  requireProof(delivered ? s.review?.status === "integrated" && hex(s.review.resultHash) && s.settlementKey === keyFor(s) : s.settlementKey === null,"Invalid settlement key");
  return {goal,state:s};
}

/** Exclusive creation keeps duplicate enrollment and a damaged partial bootstrap fail-closed. */
export async function enrollGate(config: unknown, binding: {session: string;request: string}, root = controlRoot()): Promise<GatePin> {
  validateGoal(config); requireProof(text(binding.session) && text(binding.request),"Missing delivered request binding");
  const goal = {...config,repo:realpathSync(config.repo)};
  requireProof(!within(goal.repo,physical(resolve(root))) && within(goal.repo,physical(goal.plan)) && within(goal.repo,realpathSync(resolve(goal.repo,goal.checks[0].cwd))),"Control directory must be external; plan and check cwd must be inside the repository");
  const bytes = canonical(goal), pin = {run:goal.run,...binding,goalHash:sha(bytes),policyHash:policyHash()};
  mkdirSync(root,{recursive:true,mode:0o700}); const dir = join(root,goal.run);
  mkdirSync(dir,{mode:0o700}); mkdirSync(join(dir,"evidence"),{mode:0o700});
  mkdirSync(join(root,".review"),{recursive:true,mode:0o700}); mkdirSync(join(root,".review",pin.goalHash),{mode:0o700});
  writeFileSync(join(dir,"goal.v1.json"),bytes,{flag:"wx",mode:0o600});
  const baseline = await captureSnapshot({...goal,controlDir:dir});
  store(dir,{v:1,run:goal.run,binding,goalHash:pin.goalHash,policyHash:pin.policyHash,rev:1,outcome:"active",baseline,candidate:null,obligations:{[goal.criteria[0].id]:"open",delivery:"open"},tasks:[],receipts:[],review:null,settlementKey:null});
  return pin;
}

/** Preserve both ends of the raw byte stream, not the shell's interpretation of it. */
function sink() {
  const edge = 8192; let bytes = 0, first = Buffer.alloc(0), last = Buffer.alloc(0);
  return { append(b: Buffer) { bytes += b.length;
    if (first.length < edge) first = Buffer.concat([first,b.subarray(0,edge-first.length)]);
    last = Buffer.from(b.length >= edge ? b.subarray(-edge) : Buffer.concat([last,b]).subarray(-edge));
  }, save(dir: string): StreamRef {
    const overlap = Math.max(0,first.length + last.length - bytes);
    return {...put(dir,Buffer.concat([first,last.subarray(overlap)])),bytes,truncated:bytes > 2*edge};
  }};
}
async function command(check: Check, repo: string, dir: string, snapshot: string, signal?: AbortSignal): Promise<Receipt> {
  const cwd = realpathSync(resolve(repo,check.cwd)); requireProof(within(repo,cwd),"Approved cwd now resolves outside the repository");
  signal?.throwIfAborted(); const start = Date.now(), out = sink(), err = sink();
  // This is an independent project check, not a nested node:test process. Inheriting
  // the test-runner IPC marker makes `node --test` skip every file and exit zero.
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const child = spawn(check.argv[0],check.argv.slice(1),{cwd,env,shell:false,stdio:["ignore","pipe","pipe"],detached:process.platform !== "win32"});
  let error: string | null = null;
  const stop = (message: string) => { error = message; if (!child.pid) return;
    try { if (process.platform !== "win32") process.kill(-child.pid,"SIGKILL"); else child.kill("SIGKILL"); } catch { /* already terminal */ }
  };
  const abort = () => stop("Interrupted check"); signal?.addEventListener("abort",abort,{once:true});
  const timer = setTimeout(() => stop("Approved command timed out"),10*60_000); timer.unref();
  child.stdout.on("data",out.append); child.stderr.on("data",err.append);
  child.on("error",e => { error = why(e); });
  try {
    const [exit,sig] = await new Promise<[number|null,string|null]>(done => child.once("close",(code,s) => done([code,s])));
    const stdoutRef = out.save(dir), stderrRef = err.save(dir);
    return {checkId:check.id,snapshot,cwd,argv:check.argv,exit,signal:sig,durationMs:Date.now()-start,error,stdoutRef,stderrRef,truncated:stdoutRef.truncated || stderrRef.truncated};
  } finally { clearTimeout(timer); signal?.removeEventListener("abort",abort); }
}
function stream(dir: string, ref: StreamRef) {
  requireProof(ref.path === join(dir,"evidence",ref.sha256) && Number.isSafeInteger(ref.bytes) && ref.bytes >= 0 && ref.truncated === (ref.bytes > 16384),"Malformed raw stream receipt");
  const raw = get(dir,ref.sha256); requireProof(raw.length === Math.min(16384,ref.bytes),"Incomplete captured stream");
  // Never join excerpts into a made-up line of command output. An incomplete stream is not eligible in this slice.
  return {bytes:ref.bytes,sha256:ref.sha256,truncated:ref.truncated,text:new TextDecoder("utf-8",{fatal:true}).decode(raw)};
}
function ordered(rows: Writer[]): Writer[] { return [...rows].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }
function integrated(rows: Writer[]) { return Array.isArray(rows) && new Set(rows.map(r=>r.id)).size === rows.length && rows.every(r => text(r.id) && Number.isSafeInteger(r.generation) && r.generation >= 0 && text(r.runId) && r.status === "completed" && r.integration === "integrated"); }
function receiptGap(s: State, g: Goal): string | null {
  const r = s.receipts[0], t = g.checks[0];
  if (!s.candidate || !r || r.checkId !== t.id || !same(r.argv,t.argv) || r.snapshot !== s.candidate.id) return `Missing current parent receipt: run xdev_check(${t.id}) on the integrated candidate`;
  if (r.error || r.signal || r.exit !== 0) return `Approved check did not pass: ${r.error || r.signal || `exit ${r.exit}`}`;
  if (r.truncated) return "Raw check output exceeds the blind packet limit; material coverage is unproven";
  return null;
}

/** The same evidence decision drives candidate-stop and actual review-return settlement. */
export function evaluateSettlement(s: State, g: Goal, observed: {current: boolean; snapshot: string | null; writers: Writer[]; evidence?: Evidence | null}): Decision | {kind:"dispatch" | "reconcile" | "integrate"; reason:string} {
  if (!observed.current) return hold("Request no longer owns this boundary");
  if (s.outcome === "delivered") return {kind:"alreadySettled",reason:"Settlement already recorded"};
  if (!integrated(observed.writers)) return hold("Reconcile the outstanding or uncertain writer before delivery");
  const gap = receiptGap(s,g); if (gap) return hold(gap);
  if (observed.snapshot !== s.candidate!.id || !same(ordered(observed.writers),s.tasks)) return hold("Candidate or writer generation changed: integrate and run the sealed check on the current snapshot");
  const r = s.review;
  if (!r) return {kind:"dispatch",reason:"Eligible for the single blind DELIVERY"};
  if (r.status === "launching") return {kind:"reconcile",reason:"Reconcile the original dispatch; never replay it"};
  const e = observed.evidence;
  if (!e?.completed) return e?.live && r.runId ? {kind:"wait",reason:"Blind DELIVERY is running",runId:r.runId} : hold("Missing terminal or live proof for the witnessed DELIVERY");
  if (!e.result) return hold("Missing witnessed terminal assistant DELIVERY result");
  const problem = reviewGap(e.result,s,g);
  return problem ? hold(problem) : {kind:"integrate",reason:"Clear bound DELIVERY"};
}

function reviewGap(reply: string, s: State, g: Goal): string | null {
  const match = /^```oracle-review-result\r?\n([\s\S]*?)\r?\n```$/.exec(reply.trim());
  if (!match) return "Expected one fenced canonical oracle-review-result";
  let v: any; try { v = JSON.parse(match[1]); } catch { return "Malformed DELIVERY JSON"; }
  const r = s.review!, id = g.criteria[0].id, anchors = ["goal","candidate","stdout","stderr"];
  const refs = (v: unknown) => list(v) && v.every(x => anchors.includes(x));
  if (!keys(v,"mode reviewId unitId snapshotId stateRevision reasonCodes nextActions preconditions criteria findings priorFindingResolutions coverage residualRisks authorDecisionItems") || v.mode !== "DELIVERY" || v.reviewId !== r.id || v.unitId !== g.run || v.snapshotId !== r.snapshot || v.stateRevision !== r.atRev) return "DELIVERY result is malformed or does not match the bound review, unit, revision and full snapshot";
  if (!keys(v.preconditions,"status evidenceRefs") || !refs(v.preconditions.evidenceRefs) || !Array.isArray(v.criteria) || v.criteria.length !== 1 || !keys(v.criteria[0],"id status evidenceRefs findingIds") || v.criteria[0].id !== id || !refs(v.criteria[0].evidenceRefs) || !list(v.criteria[0].findingIds) || !Array.isArray(v.findings) || !list(v.reasonCodes)) return "Missing material criterion or unresolved packet evidence";
  const c = v.criteria[0];
  if (v.preconditions.status !== "MET" || v.reasonCodes.includes("REVIEW_PRECONDITION_NOT_MET") || c.status !== "satisfied" || v.findings.some((f:any) => f?.blocking !== false)) {
    const finding = v.findings.find((f:any) => f?.blocking === true); return `DELIVERY deficient: ${finding?.defect || `${id}: ${c.status}; preconditions ${v.preconditions.status}`}${text(finding?.requiredAction?.instruction) ? ` Next: ${finding.requiredAction.instruction}` : ""}`;
  }
  if (!keys(v.coverage,"inspectedRefs executionOwners limitations") || !refs(v.coverage.inspectedRefs) || !list(v.coverage.executionOwners) || !list(v.coverage.limitations) || !v.coverage.inspectedRefs.includes("candidate") || !c.evidenceRefs.some((x:string) => x === "candidate" || (x === "stdout" || x === "stderr") && s.receipts[0][x === "stdout" ? "stdoutRef" : "stderrRef"].bytes > 0) || !c.evidenceRefs.every((x:string) => v.coverage.inspectedRefs.includes(x))) return "Satisfied criterion lacks inspected, substantive packet evidence";
  const ids = new Set<string>();
  for (const f of v.findings) {
    if (!keys(f,"id blocking criterionIds locations defect evidenceRefs requiredAction") || !text(f.id) || ids.has(f.id) || !text(f.defect) || !refs(f.evidenceRefs) || !list(f.criterionIds) || !f.criterionIds.every((x:string)=>x===id) || !Array.isArray(f.locations) || !f.locations.every((l:any)=>keys(l,"path lineStart lineEnd") && text(l.path) && Number.isSafeInteger(l.lineStart) && l.lineStart>0 && Number.isSafeInteger(l.lineEnd) && l.lineEnd>=l.lineStart) || !text(f.requiredAction?.instruction) || !text(f.requiredAction?.acceptancePredicate)) return "Malformed nonblocking DELIVERY finding";
    ids.add(f.id);
  }
  if (!c.findingIds.every((x:string)=>ids.has(x)) || !same(v.priorFindingResolutions,[]) || !same(v.authorDecisionItems,[]) || !Array.isArray(v.residualRisks) || !Array.isArray(v.nextActions) || !v.nextActions.every((a:any) => keys(a,"kind owner instruction acceptancePredicate findingIds decisionIds") && a.kind === "reconcile" && a.owner === "parent" && text(a.instruction) && text(a.acceptancePredicate) && list(a.findingIds) && a.findingIds.length && a.findingIds.every((x:string)=>ids.has(x)) && same(a.decisionIds,[]))) return "Malformed or contradictory clear DELIVERY result";
  return null;
}

/** Compare the exact prior state under a short cross-process lock. No lock spans dispatch. */
function commit(dir: string,pin: GatePin,prior: State,next: State) {
  const lock = join(dir,"state.lock"); mkdirSync(lock,{mode:0o700});
  try { requireProof(same(load(dir,pin).state,prior),"Gate changed during operation; reconcile the recorded state"); store(dir,next); }
  finally { rmdirSync(lock); }
}
export function openGate(pin: GatePin, root = controlRoot()) {
  requireProof(safeId(pin?.run),"Invalid enrollment pin");
  const dir = join(root,pin.run), {goal,state} = load(dir,pin), cwd = join(root,".review",pin.goalHash);
  const snap = () => captureSnapshot({...goal,controlDir:dir});
  async function verify(s: State) {
    for (const snapshot of [s.baseline,s.candidate]) if (snapshot) await verifySnapshot({...goal,snapshot});
  }
  function makeStreams(receipt: Receipt) {
    requireProof(receipt.cwd === realpathSync(resolve(goal.repo,goal.checks[0].cwd)),"Sealed check cwd changed");
    return {stdout:stream(dir,receipt.stdoutRef),stderr:stream(dir,receipt.stderrRef)};
  }
  function binding(r: Review) { return {reviewId:r.id,unitId:goal.run,goalHash:pin.goalHash,taskId:r.taskId,generation:r.generation,stateRevision:r.atRev,snapshotId:r.snapshot}; }
  function savedPacket(s: State) {
    const r = s.review!, task = get(dir,r.packetHash).toString("utf8");
    requireProof(same(JSON.parse(task).binding,binding(r)),"Saved packet does not match the pre-dispatch review generation"); return task;
  }
  return { state, goal,
    projection() {
      const {state:s,goal:{request,...contract}} = load(dir,pin);
      return `Sealed xdev contract:\n${JSON.stringify(contract)}\nOriginal request:\n${request}\nRemaining obligations: ${Object.entries(s.obligations).filter(([,v])=>v === "open").map(([k])=>k).join(", ") || "none"}. Outcome: ${s.outcome}. ${s.review ? `DELIVERY: ${s.review.status}; reconcile its original run.` : `After integration run xdev_check(${contract.checks[0].id}); DONE proposes a candidate, not delivery.`}`;
    },
    async check(id: string,signal?: AbortSignal,rows: Writer[] = []) {
      requireProof(id === goal.checks[0].id && integrated(rows),"Unknown check or outstanding writer: no command executed");
      const lock = join(dir,"check.lock"); mkdirSync(lock,{mode:0o700});
      try {
        let s = load(dir,pin).state;
        if (s.outcome === "delivered") return "Already settled; no check executed";
        await verify(s); const before = await snap(), tasks = ordered(rows);
        if (s.review && !(s.review.status === "deficient" && s.candidate?.id !== before.id)) throw Error("Reconcile the existing DELIVERY; no duplicate check or review on unchanged bytes");
        if (s.candidate?.id === before.id && same(tasks,s.tasks) && !receiptGap(s,goal)) { makeStreams(s.receipts[0]); return "Existing current check receipt; eligible for independent DELIVERY, not proof of the criterion"; }
        // Retire stale eligibility before execution. A crashed check must not leave a usable green receipt.
        if (s.review) put(dir,canonical(s));
        const start: State = {...s,rev:s.rev+1,candidate:null,receipts:[],tasks,review:null}; commit(dir,pin,s,start); s = start;
        const r = await command(goal.checks[0],goal.repo,dir,before.id,signal);
        const after = await snap(); if (after.id !== before.id) r.error = "Command changed material candidate inputs; inspect and repair before checking again";
        const next: State = {...s,rev:s.rev+1,candidate:before,receipts:[r]}; commit(dir,pin,s,next);
        return receiptGap(next,goal) ?? `Recorded ${id} on ${before.id}; eligible for independent DELIVERY, not proof of the criterion`;
      } finally { rmdirSync(lock); }
    },
    async advance(p: Ports): Promise<Decision> {
      try {
        let s = load(dir,pin).state;
        if (!p.current()) return hold("Request no longer owns this boundary");
        if (s.outcome === "delivered") return {kind:"alreadySettled",reason:"Settlement already recorded"};
        requireProof(!existsSync(join(dir,"check.lock")),"Approved check is active or its ownership is uncertain");
        await verify(s); const currentSnapshot = s.candidate ? (await snap()).id : null;
        const observe = async (evidence?: Evidence | null) => ({writers:await p.writers(),snapshot:currentSnapshot,current:p.current(),evidence});
        let observed = await observe();
        let decision = evaluateSettlement(s,goal,observed);
        if (!s.review && decision.kind !== "dispatch" || !observed.current || !integrated(observed.writers) || !same(ordered(observed.writers),s.tasks) || currentSnapshot !== s.candidate?.id || receiptGap(s,goal)) return hold(decision.reason);
        const r = s.receipts[0], streams = makeStreams(r);
        let review = s.review;
        if (!review) {
          const candidateEvidence = await buildCandidateEvidence({...goal,baseline:s.baseline,candidate:s.candidate!,maxBytes:192*1024});
          review = {id:randomUUID(),taskId:"delivery",generation:s.rev,atRev:s.rev,snapshot:s.candidate!.id,packetHash:"",status:"launching",runId:null,resultHash:null};
          const task = encodeDeliveryPacket({binding:binding(review),goal:{request:goal.request,criteria:goal.criteria,nonGoals:goal.nonGoals,limits:goal.limits},candidateEvidence,check:{...goal.checks[0],exit:r.exit,signal:r.signal,durationMs:r.durationMs,...streams}});
          requireProof(Buffer.byteLength(task) <= 256*1024,"Complete blind packet exceeds the byte limit");
          requireProof((await snap()).id === currentSnapshot && same(ordered(await p.writers()),s.tasks) && p.current(),"Request, candidate or writers changed before dispatch");
          requireProof(!readdirSync(cwd).length && realpathSync(cwd) === join(realpathSync(root),".review",pin.goalHash),"Blind reviewer cwd is not neutral and empty");
          review.packetHash = put(dir,task).sha256;
          let next = {...s,review}; commit(dir,pin,s,next); s = next;
          const runId = await p.spawn(task,cwd,review.id); requireProof(text(runId),"Uncertain DELIVERY launch; reconcile original native run");
          review = {...review,runId,status:"started"}; next = {...s,review}; commit(dir,pin,s,next); s = next;
        } else {
          const task = savedPacket(s);
          if (review.status === "launching") {
            const runId = await p.reconcile?.(task,cwd,review.id);
            if (!text(runId)) return hold("DELIVERY launch acknowledgement is uncertain; reconcile original native run, do not resubmit");
            review = {...review,runId,status:"started"}; const next = {...s,review}; commit(dir,pin,s,next); s = next;
          }
        }
        requireProof(text(review.runId),"Missing native review run ID");
        const e = await p.evidence(review.runId);
        decision = evaluateSettlement(s,goal,await observe(e));
        if (e?.completed && e.result) {
          const resultHash = put(dir,e.result).sha256;
          if (review.resultHash) requireProof(review.resultHash === resultHash,"Witnessed terminal result changed");
          if (decision.kind === "integrate") {
            await verify(s); const live = await snap();
            const last = evaluateSettlement(s,goal,{...(await observe(e)),snapshot:live.id});
            if (last.kind !== "integrate") return hold(last.reason);
            const next: State = {...s,review:{...review,status:"integrated",resultHash},rev:s.rev+1,outcome:"delivered",obligations:{[goal.criteria[0].id]:"satisfied",delivery:"satisfied"}};
            next.settlementKey = keyFor(next); commit(dir,pin,s,next); return {kind:"delivered",reason:`Recorded settlement ${next.settlementKey}`};
          }
          if (decision.kind === "hold" && reviewGap(e.result,s,goal) && review.status !== "deficient" && p.current()) commit(dir,pin,s,{...s,review:{...review,status:"deficient",resultHash}});
        }
        return decision.kind === "wait" ? decision : hold(decision.reason);
      } catch (error) { return hold(why(error)); }
    },
  };
}
