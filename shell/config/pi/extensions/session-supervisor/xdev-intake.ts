/** The readable /xdev workspace is a locator, not enrollment authority. The branch owns its binding. */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

export const INTAKE_ENTRY = "pi:xdev:intake";
export type Intake = { session: string; request: string; run: string; repo: string; objective: string; route: "intake" | "ordinary" };
const text = (v: unknown): v is string => typeof v === "string" && !!v.trim() && !v.includes("\0");
const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
const writeNew = (path: string, value: string) => writeFileSync(path, value, { flag: "wx", mode: 0o600 });
const check = (ok: unknown, message: string) => { if (!ok) throw Error(message); };
export function projectRoot(cwd?: string): Pick<Intake, "repo" | "route"> {
  if (!cwd || !isAbsolute(cwd)) throw Error("Missing Pi project directory");
  const dir = realpathSync(cwd), env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const git = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, env: { ...env, LC_ALL: "C" }, encoding: "utf8", timeout: 5000 });
  if (git.error) throw git.error;
  if (git.status === 0) return { repo: realpathSync(git.stdout.replace(/\n$/, "")), route: "intake" };
  // Only ordinary repository absence may bypass sealed intake. Git can report the same
  // diagnostic for a damaged .git directory; do not silently downgrade that workspace.
  if (git.status === 128 && git.stderr.startsWith("fatal: not a git repository (or any ")) {
    for (let parent = dir; ; parent = dirname(parent)) {
      check(!lstatSync(join(parent, ".git"), { throwIfNoEntry: false }), `Cannot resolve the Git worktree at ${parent}`);
      if (parent === dirname(parent)) break;
    }
    return { repo: dir, route: "ordinary" };
  }
  throw Error(git.stderr.trim() || "Could not determine the Git worktree");
}
export function tracker(repo: string, objective: string) {
  const slug = objective.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 48).replace(/-$/, "");
  return join(repo, ".tmp", "xdev", slug || "objective", "plan_and_track.md");
}
const view = (i: Intake) => ({ run: i.run, repo: i.repo, plan: tracker(i.repo, i.objective), request: i.objective, route: i.route });
const contract = (i: Intake) => join(dirname(tracker(i.repo, i.objective)), "contract.json");
function localFile(path: string) { return lstatSync(path, { throwIfNoEntry: false })?.isFile() && realpathSync(path) === path; }
export function workspaceVacant(repo: string, objective: string) {
  const dir = dirname(tracker(repo, objective));
  for (const path of [join(repo, ".tmp"), dirname(dir)]) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    check(!stat || (stat.isDirectory() && realpathSync(path) === path), "Unsafe xdev workspace directory");
  }
  check(!lstatSync(dir, { throwIfNoEntry: false }), `Existing xdev workspace is not bound to this active request: ${dir}. Nothing was overwritten.`);
}
export function createWorkspace(i: Intake) {
  workspaceVacant(i.repo, i.objective);
  const plan = tracker(i.repo, i.objective), dir = dirname(plan);
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  mkdirSync(dir, { mode: 0o700 }); // Exclusive even if another root session chose the same locator.
  writeNew(contract(i), json(view(i)));
  const next = i.route === "ordinary" ? "ordinary xdev; establish acceptance and checks without a sealed delivery gate" : "parent inspects the project and records the verification route";
  writeNew(plan, `# Plan & Track: ${basename(dir)}\n**schema_version:** 3.4\n\n## Goal\n- Objective: ${i.run}\n- Original outcome: see request in contract.json.\n\n## Todo List\n- [ ] T-intake — establish complete acceptance and verification before product changes.\n\n## Latest State\n- State revision: 1\n- Outcome: active\n- Next: ${next}.\n`);
}
export function verifyWorkspace(i: Intake) {
  const path = contract(i);
  check(localFile(path) && localFile(tracker(i.repo, i.objective)), "Missing or aliased xdev contract or tracker; do not reinitialize it");
  const saved = JSON.parse(readFileSync(path, "utf8"));
  for (const [k, v] of Object.entries(view(i))) check(saved[k] === v, "The readable xdev contract conflicts with this session's objective");
  if (i.route === "intake") check(Object.keys(saved).length === Object.keys(view(i)).length, "The draft contract changed; restore it before selecting a route");
}
export function finishView(i: Intake, value: object) {
  verifyWorkspace(i);
  const path = contract(i), tmp = join(dirname(path), `contract-${randomUUID()}.tmp`);
  writeNew(tmp, json(value)); renameSync(tmp, path);
}
export function isIntake(v: any): v is Intake {
  return v && text(v.session) && text(v.request) && text(v.repo) && isAbsolute(v.repo) && text(v.objective) &&
    typeof v.run === "string" && /^[0-9a-f-]{36}$/.test(v.run) && ["intake", "ordinary"].includes(v.route);
}
export function intakePrompt(i: Intake) {
  const plan = tracker(i.repo, i.objective);
  return `Original /xdev request:\n${i.objective}\nWorking tracker: ${plan}. Load the managed xdev skill. ` + (i.route === "ordinary"
    ? "Ordinary xdev: read and reconcile the existing tracker before dispatch. No sealed delivery gate is active."
    : "Parent-only read-only intake: inspect the project, applicable limits and existing checks yourself. Call xdev_prepare before any product mutation or Worker launch. Seal only if ONE criterion, the selected local check and the permitted text packet cover the ENTIRE request. List all material source, tests, config and fixtures; inspect the check and its effects. Never infer a new grant. Otherwise choose ordinary with the reason and follow xdev (including its Input policy for a missing grant). Do not narrow the objective or claim delivery during intake.");
}
// The model selects a known local check; it cannot supply a program, flags, cwd or shell string.
export function intakeDecision(i: Intake, args: Record<string, unknown>) {
  if (args.route === "ordinary") {
    check(text(args.reason) && Object.keys(args).every(k => ["route", "reason"].includes(k)), "Ordinary xdev requires just the reason the full request needs its usual lifecycle");
    return { ordinary: { ...view(i), route: "ordinary", reason: args.reason } };
  }
  const { criterion, paths, test, expect } = args;
  if (args.route !== "sealed" || Object.keys(args).some(k => !["route", "criterion", "paths", "test", "expect"].includes(k)) ||
      !text(criterion) || !text(expect) || !text(test) || !Array.isArray(paths) || !paths.length || paths.length > 128 ||
      !paths.every(p => text(p) && !p.split("/").some(c => !c || [".", "..", ".git", ".tmp"].includes(c.toLowerCase())))) throw Error("Sealing requires one complete criterion, literal material paths, an existing project test and its expected result");
  let file: string, argv: string[];
  if (test === "cargo-test") { file = "Cargo.toml"; argv = ["cargo", "test", "--offline"]; }
  else if (test === "npm-test") { file = "package.json"; argv = ["npm", "--offline", "test"]; }
  else if (/^(?:[\w.-]+\/)*[\w.-]+\.(?:test|spec)\.[cm]?js$/.test(test) && !test.split("/").some(c => [".", "..", ".git", ".tmp"].includes(c.toLowerCase()))) { file = test; argv = [process.execPath, "--test", `./${file}`]; }
  else throw Error("Not a supported check: use an existing Node test file, npm-test or cargo-test. Other checks belong to ordinary xdev under the original grants, or an explicit operator contract.");
  const path = join(i.repo, file);
  check(localFile(path), `Missing or aliased project test input: ${file}`);
  if (test === "npm-test") check(text(JSON.parse(readFileSync(path, "utf8")).scripts?.test), "No existing npm test script");
  return { goal: { v: 1, run: i.run, repo: i.repo, plan: tracker(i.repo, i.objective), request: i.objective, nonGoals: [], limits: [],
    paths: [...new Set([...paths, file])], criteria: [{ id: "C1", expect: criterion, checks: ["T1"] }], checks: [{ id: "T1", cwd: ".", argv, expect }] } };
}
export const intakeReads = ["read", "ls", "find", "grep", "xdev_prepare"];
export const prepareSchema = (() => {
  const kind = Symbol.for("TypeBox.Kind"), str = { [kind]: "String", type: "string" };
  return { [kind]: "Object", type: "object", additionalProperties: false, required: ["route"], properties: {
    route: { ...str, enum: ["sealed", "ordinary"] }, reason: str, criterion: str, test: str, expect: str,
    paths: { [kind]: "Array", type: "array", items: str },
  } };
})();
