/** Scoped Git checkpoints. Only the object database and private checkpoint refs are written in the repo. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, mkdtemp, open, readdir, readFile, readlink, realpath, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface Snapshot {
  id: string;
  base: string;
  indexTree: string;
  workTree: string;
  manifestRef: { path: string; sha256: string };
}
type Entry = { mode: string; oid: string };
type Side = (Entry & { sha256: string }) | null;
type Row = { path: string; status: string; head: Entry | null; index: Side; work: Side };
interface Manifest {
  v: 1; repo: string; run: string; paths: string[]; plan: string; exclusions: string[]; base: string; indexTree: string; workTree: string; rows: Row[];
}
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SHA = /^[0-9a-f]{64}$/;
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const text = (bytes: Buffer) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
const compare = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const MAX_BYTES = 16 * 1024 * 1024; // Per raw object / enumeration / manifest. Never silently truncate.
const MAX_FILES = 4096;
const within = (root: string, path: string) => path === root || path.startsWith(root + sep);
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";

function safePath(p: string) {
  if (typeof p !== "string" || !p || p !== Buffer.from(p).toString() || Buffer.byteLength(p) > 4096 || p.includes("\0") ||
      p.split("/").some(c => !c || c === "." || c === ".." || c.toLowerCase() === ".git")) throw Error("Invalid literal material path");
  return p;
}
function scope(paths: string[]) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 128) throw Error("Invalid material scope");
  return [...new Set(paths.map(safePath))].sort(compare);
}
function safeRun(run: string) {
  if (typeof run !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(run)) throw Error("Invalid checkpoint run ID");
  return run;
}

// Do not inherit a caller's alternate index, object directory, replacement refs or pathspec mode.
function git(repo: string, args: string[], input?: Buffer | string, index?: string, maxBuffer = MAX_BYTES): Promise<Buffer> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  Object.assign(env, { GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1", LC_ALL: "C" });
  if (args[0] !== "check-ignore") env.GIT_LITERAL_PATHSPECS = "1"; // check-ignore rejects literal magic; use ./-prefixed stdin names there.
  if (index) env.GIT_INDEX_FILE = index;
  return new Promise((ok, fail) => {
    const child = execFile("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.splitIndex=false", ...args],
      { cwd: repo, env, maxBuffer, encoding: "buffer", timeout: 30_000 }, (error, stdout) => error ? fail(error) : ok(stdout));
    child.stdin!.on("error", (e: NodeJS.ErrnoException) => { if (e.code !== "EPIPE") fail(e); });
    child.stdin!.end(input);
  });
}
async function oid(repo: string, args: string[], input?: Buffer, index?: string) {
  const s = text(await git(repo, args, input, index)).trimEnd();
  if (!OID.test(s)) throw Error("Invalid Git object ID");
  return s;
}
async function repoRoot(repo: string) {
  const root = await realpath(repo);
  if (text(await git(root, ["rev-parse", "--show-toplevel"])) !== root + "\n") throw Error("Snapshot requires a Git worktree root");
  return root;
}
// Resolve existing ancestors, including aliases of an as-yet-uncreated control directory.
async function canonical(p: string): Promise<string> {
  try { return await realpath(p); } catch (e) {
    if (!missing(e)) throw e;
    // realpath also reports ENOENT for dangling links. Never create/write through those.
    if (await lstat(p).then(() => true, err => missing(err) ? false : Promise.reject(err))) throw Error("Dangling path alias");
    return join(await canonical(dirname(p)), basename(p));
  }
}
function records(bytes: Buffer) {
  if (!bytes.length) return [];
  if (bytes.at(-1) !== 0) throw Error("Incomplete Git listing");
  return text(bytes.subarray(0, -1)).split("\0");
}
function supported(mode: string) {
  if (!["100644", "100755", "120000"].includes(mode)) throw Error(`Unsupported material mode ${mode}`);
}
async function treeEntries(repo: string, tree: string, paths: string[]) {
  const entries = new Map<string, Entry>();
  for (const row of records(await git(repo, ["ls-tree", "-rz", "--full-tree", tree, "--", ...paths]))) {
    const tab = row.indexOf("\t");
    const [mode, type, id] = row.slice(0, tab).split(" ");
    if (tab < 0 || !OID.test(id)) throw Error("Invalid tree listing");
    entries.set(safePath(row.slice(tab + 1)), { mode: type === "blob" ? mode : type, oid: id });
  }
  return entries;
}
async function indexEntries(repo: string, paths: string[], excluded: Set<string>) {
  const entries = new Map<string, Entry>();
  for (const row of records(await git(repo, ["ls-files", "-t", "--stage", "-z", "--", ...paths]))) {
    const tab = row.indexOf("\t"), path = safePath(row.slice(tab + 1));
    if (matchesTracker(path, excluded)) continue;
    const [flag, mode, id, stage] = row.slice(0, tab).split(" ");
    if (tab < 0 || stage !== "0" || flag !== "H" || !OID.test(id)) throw Error(`Unmerged or unsupported index entry: ${JSON.stringify(path)}`);
    supported(mode);
    entries.set(path, { mode, oid: id });
  }
  // Git otherwise presents intent-to-add as an actual staged empty blob.
  const staged = (visibility: string) => git(repo, ["diff", "--cached", "--name-only", "--no-renames", "-z", `--ita-${visibility}-in-index`, "HEAD", "--", ...paths]);
  const [visible, invisible] = await Promise.all([staged("visible"), staged("invisible")]);
  if (!visible.equals(invisible) && JSON.stringify(records(visible).filter(p => !excluded.has(p))) !== JSON.stringify(records(invisible).filter(p => !excluded.has(p)))) throw Error("Unsupported intent-to-add entry in material scope");
  return entries;
}
function matchesTracker(path: string, excluded: Set<string>) {
  return [...excluded].some(p => within(p, path)); // A replaced tracker directory must not expose its descendants.
}
// ls-files --others silently omits unsupported nodes (e.g. a FIFO). Walk the declared
// directories without following symlinks; let Git classify ignores at each directory boundary.
async function addWorkingNames(root: string, paths: string[], names: Set<string>, excluded: Set<string>) {
  const visited = new Set<string>(), tracked = new Set(names);
  async function visit(p: string) {
    if (visited.has(p) || excluded.has(p)) return;
    visited.add(p);
    if (visited.size > MAX_FILES * 2) throw Error("Material scope exceeds path limit");
    const full = join(root, p);
    let stat;
    try { stat = await lstat(full); } catch (e) { if (missing(e)) return; throw e; }
    if (!stat.isDirectory()) { names.add(p); return; }
    const children = await readdir(full, { encoding: "buffer" });
    if (children.length > MAX_FILES * 2) throw Error("Material directory exceeds path limit");
    const entries = children.map(name => safePath(`${p}/${text(name)}`)).filter(n => !excluded.has(n)); // Also rejects nested .git checkouts.
    if (!entries.length) return;
    let ignored: Set<string>;
    try { ignored = new Set(records(await git(root, ["check-ignore", "-z", "--stdin"], entries.map(n => `./${n}\0`).join(""))).map(n => n.slice(2))); }
    catch (e) { if ((e as { code?: number }).code !== 1) throw e; ignored = new Set(); } // 1: none ignored
    for (const n of entries) if (tracked.has(n) || !ignored.has(n)) await visit(n);
  }
  for (const p of paths) {
    const full = join(root, p);
    if (await canonical(dirname(full)) !== dirname(full)) throw Error("Material scope traverses a noncanonical directory");
    // An untracked ignored directory contributes only exact declared leaves; never sweep its ignored contents.
    await visit(p);
  }
}
async function workingBytes(root: string, path: string, excluded: Set<string>) {
  const full = join(root, path);
  // Never dereference an intermediate worktree symlink to read an unrelated file.
  let parent = root;
  for (const part of path.split("/").slice(0, -1)) {
    parent = join(parent, part);
    try { if (!(await lstat(parent)).isDirectory()) return null; } catch (e) { if (missing(e)) return null; throw e; }
  }
  let stat;
  try { stat = await lstat(full); } catch (e) { if (missing(e)) return null; throw e; }
  if (stat.isDirectory()) return null; // Directory/file replacements are represented by their leaves.
  if (stat.isSymbolicLink()) return { mode: "120000", bytes: await readlink(full, { encoding: "buffer" }) };
  if (!stat.isFile()) throw Error(`Unsupported material file: ${JSON.stringify(path)}`);
  const actual = await realpath(full);
  if (actual !== full || excluded.has(relative(root, actual))) throw Error("Unsupported aliased material path");
  const file = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > MAX_BYTES || before.dev !== stat.dev || before.ino !== stat.ino) throw Error(`Unsupported or changed material: ${JSON.stringify(path)}`);
    const bytes = Buffer.alloc(before.size);
    let pos = 0;
    while (pos < bytes.length) {
      const { bytesRead } = await file.read(bytes, pos, bytes.length - pos, pos);
      if (!bytesRead) throw Error("Material changed during capture");
      pos += bytesRead;
    }
    const after = await file.stat();
    if (before.ctimeMs !== after.ctimeMs || before.size !== after.size) throw Error("Material changed during capture");
    return { mode: before.mode & 0o100 ? "100755" : "100644", bytes };
  } finally { await file.close(); }
}
function status(a: Entry | null, b: Entry | null) {
  return !a ? b ? "A" : " " : !b ? "D" : a.mode[0] !== b.mode[0] ? "T" : a.mode !== b.mode || a.oid !== b.oid ? "M" : " ";
}
async function writeTree(root: string, index: string, rows: Row[], key: "index" | "work") {
  await git(root, ["read-tree", "--empty"], undefined, index);
  const input = rows.flatMap(row => row[key] ? [`${row[key].mode} ${row[key].oid}\t${row.path}\0`] : []).join("");
  await git(root, ["update-index", "-z", "--index-info"], input, index);
  return oid(root, ["write-tree"], undefined, index);
}
const refRoot = (run: string, id: string) => `refs/pi-xdev/${safeRun(run)}/${id}`;
function refValues(s: Snapshot): [string, string][] { return [["base", s.base], ["index", s.indexTree], ["work", s.workTree]]; }
async function checkRefs(root: string, s: Snapshot, run: string) {
  const prefix = refRoot(run, s.id);
  const listing = text(await git(root, ["for-each-ref", "--format=%(refname) %(objectname) %(objecttype)", prefix + "/"])).trimEnd().split("\n");
  for (const [key, value] of refValues(s)) {
    if (!listing.includes(`${prefix}/${key} ${value} ${key === "base" ? "commit" : "tree"}`)) throw Error(`Missing or changed ${key} checkpoint ref`);
  }
}
async function loadManifest(repo: string, s: Snapshot, paths: string[]): Promise<Manifest> {
  if (!s || typeof s.id !== "string" || !SHA.test(s.id) || ![s.base, s.indexTree, s.workTree].every(x => typeof x === "string" && OID.test(x)) ||
      s.manifestRef?.sha256 !== s.id || typeof s.manifestRef.path !== "string" || !isAbsolute(s.manifestRef.path) || basename(s.manifestRef.path) !== `${s.id}.json`) throw Error("Invalid checkpoint binding");
  const manifestPath = await realpath(s.manifestRef.path);
  if (manifestPath !== s.manifestRef.path || within(repo, manifestPath)) throw Error("Invalid external manifest location");
  const stat = await lstat(manifestPath);
  if (!stat.isFile() || stat.size > MAX_BYTES) throw Error("Unsupported checkpoint manifest");
  const raw = await readFile(manifestPath);
  if (digest(raw) !== s.id) throw Error("Checkpoint manifest checksum mismatch");
  const m = JSON.parse(text(raw)) as Manifest;
  if (m.v !== 1 || m.repo !== repo || m.base !== s.base || m.indexTree !== s.indexTree || m.workTree !== s.workTree ||
      JSON.stringify(m.paths) !== JSON.stringify(paths) || !Array.isArray(m.exclusions) || !Array.isArray(m.rows)) throw Error("Checkpoint scope or tree binding mismatch");
  await checkRefs(repo, s, m.run);
  return m;
}

/** Authenticate a previously sealed checkpoint before any live recapture; never recreate missing evidence. */
export async function verifySnapshot({ repo, snapshot, paths }: { repo: string; snapshot: Snapshot; paths: string[] }): Promise<void> {
  await loadManifest(await repoRoot(repo), snapshot, scope(paths));
}

/** Capture raw bytes from HEAD, real staged entries and working files, without ever populating a checkout. */
export async function captureSnapshot({ repo, paths, plan, run, controlDir }: {
  repo: string; paths: string[]; plan: string; run: string; controlDir: string;
}): Promise<Snapshot> {
  const root = await repoRoot(repo), material = scope(paths);
  safeRun(run);
  if (!plan || !controlDir || !isAbsolute(controlDir)) throw Error("Missing tracker or external control directory");
  const control = await canonical(controlDir);
  const common = await realpath(text(await git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).slice(0, -1));
  if (within(root, control) || within(common, control) || within(control, root)) throw Error("Control directory must be external to repository");
  const tracker = resolve(root, plan), physicalParent = await canonical(dirname(tracker)), actualTracker = await canonical(tracker);
  const excluded = new Set([relative(root, tracker), relative(root, join(physicalParent, basename(tracker))), relative(root, actualTracker)]);
  if (material.some(p => matchesTracker(p, excluded))) throw Error("Tracker cannot be a required material path");
  const base = await oid(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const [head, index] = await Promise.all([treeEntries(root, base, material), indexEntries(root, material, excluded)]);
  const names = new Set([...head.keys(), ...index.keys()]);
  await addWorkingNames(root, material, names, excluded);
  for (const p of names) if (matchesTracker(p, excluded)) names.delete(p);
  if (!names.size || names.size > MAX_FILES || material.some(p => ![...names].some(n => within(p, n)))) throw Error("Missing or unsupported required material scope");
  const rows: Row[] = [], hashes = new Map<string, string>();
  let totalBytes = 0;
  const countBytes = (size: number) => { if ((totalBytes += size) > MAX_BYTES) throw Error("Material scope exceeds snapshot byte limit"); };
  for (const p of [...names].sort(compare)) {
    if (!material.some(rootPath => within(rootPath, p))) throw Error("Git returned a path outside the sealed scope");
    const h = head.get(p) ?? null, i = index.get(p) ?? null;
    if (h) supported(h.mode);
    const w = await workingBytes(root, p, excluded);
    let work: Side = null, staged: Side = null;
    if (w) {
      countBytes(w.bytes.length);
      const id = await oid(root, ["hash-object", "-w", "--no-filters", "--stdin"], w.bytes);
      work = { mode: w.mode, oid: id, sha256: digest(w.bytes) };
      hashes.set(id, work.sha256);
    }
    if (i) {
      let sha = hashes.get(i.oid);
      if (!sha) {
        const bytes = await git(root, ["cat-file", "blob", i.oid]);
        countBytes(bytes.length); sha = digest(bytes); hashes.set(i.oid, sha);
      }
      staged = { ...i, sha256: sha };
    }
    if (!h && !i && !work) throw Error(`Unsupported or disappeared material: ${JSON.stringify(p)}`);
    rows.push({ path: p, status: !h && !i ? "??" : status(h, i) + status(i, work), head: h, index: staged, work });
  }
  await mkdir(control, { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(control, ".snapshot-"));
  try {
    const indexTree = await writeTree(root, join(tmp, "index"), rows, "index");
    const workTree = await writeTree(root, join(tmp, "work"), rows, "work");
    const raw = Buffer.from(JSON.stringify({ v: 1, repo: root, run, paths: material, plan: tracker, exclusions: [...excluded].sort(compare), base, indexTree, workTree, rows } satisfies Manifest));
    if (raw.length > MAX_BYTES) throw Error("Checkpoint manifest exceeds byte limit");
    const id = digest(raw), path = join(control, `${id}.json`), manifestRef = { path, sha256: id };
    const snapshot = { id, base, indexTree, workTree, manifestRef };
    if (await lstat(path).then(() => true, e => missing(e) ? false : Promise.reject(e))) {
      await loadManifest(root, snapshot, material); // A replay verifies; it must not repair drift.
      return snapshot;
    }
    const prefix = refRoot(run, id);
    // No overwrites. On a partial failure (including previously orphaned refs) never adopt or repair a checkpoint.
    await writeFile(join(tmp, "manifest"), raw, { mode: 0o600, flag: "wx" });
    await git(root, ["update-ref", "--stdin"], refValues(snapshot).map(([k, v]) => `create ${prefix}/${k} ${v}\n`).join(""));
    try { await link(join(tmp, "manifest"), path); } catch (e) {
      await git(root, ["update-ref", "--stdin"], refValues(snapshot).map(([k, v]) => `delete ${prefix}/${k} ${v}\n`).join(""));
      throw e;
    }
    return snapshot;
  } finally {
    for (const f of ["index", "index.lock", "work", "work.lock", "manifest"]) await unlink(join(tmp, f)).catch(e => { if (!missing(e)) throw e; });
    await rmdir(tmp);
  }
}

/** Build the blind review material from sealed objects, never from the live checkout or tracker. */
export async function buildCandidateEvidence({ repo, baseline, candidate, paths, maxBytes }: {
  repo: string; baseline: Snapshot; candidate: Snapshot; paths: string[]; maxBytes: number;
}): Promise<string> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_BYTES) throw Error("Invalid evidence byte limit");
  const root = await repoRoot(repo), material = scope(paths);
  const [before, after] = await Promise.all([loadManifest(root, baseline, material), loadManifest(root, candidate, material)]);
  if (before.run !== after.run || before.plan !== after.plan || JSON.stringify(before.exclusions) !== JSON.stringify(after.exclusions) ||
      dirname(baseline.manifestRef.path) !== dirname(candidate.manifestRef.path)) throw Error("Unrelated checkpoints");
  const parts: string[] = [];
  let remaining = maxBytes;
  function add(s: string) {
    remaining -= Buffer.byteLength(s);
    if (remaining < 0) throw Error("Candidate evidence exceeds byte limit");
    parts.push(s);
  }
  const evidenceText = (b: Buffer) => { if (b.includes(0)) throw Error("Binary material cannot be assessed in a text packet"); return text(b); };
  add("Candidate source and artifacts (path, mode, index/work status, raw bytes):\n");
  const excluded = new Set(after.exclusions);
  for (const row of after.rows) {
    if (!material.some(p => within(p, safePath(row.path))) || matchesTracker(row.path, excluded)) throw Error("Checkpoint contains an excluded path");
    for (const side of ["work", "index"] as const) {
      const entry = row[side];
      if (side === "index" && entry?.oid === row.work?.oid) continue;
      add(`\n${side} ${JSON.stringify(row.path)} ${entry?.mode ?? "absent"} status=${JSON.stringify(row.status)}\n`);
      if (!entry) continue;
      supported(entry.mode);
      const bytes = await git(root, ["cat-file", "blob", entry.oid], undefined, undefined, Math.max(1, remaining));
      if (digest(bytes) !== entry.sha256) throw Error("Candidate blob checksum mismatch");
      add(evidenceText(bytes)); add("\n");
    }
  }
  async function diff(label: string, a: string, b: string) {
    add(`\n${label}\n`);
    if (a !== b) {
      const bytes = await git(root, ["-c", "core.quotePath=true", "-c", "diff.noprefix=false", "diff-tree", "-r", "-p", "--no-commit-id", "--no-ext-diff", "--no-textconv", "--no-renames", "--full-index", "--no-color", "--text", a, b, "--", ...material], undefined, undefined, Math.max(1, remaining));
      add(evidenceText(bytes));
    }
  }
  await diff("Baseline worktree -> candidate worktree diff:", baseline.workTree, candidate.workTree);
  if (candidate.indexTree !== candidate.workTree) await diff("Candidate index -> candidate worktree diff:", candidate.indexTree, candidate.workTree);
  return parts.join("");
}
