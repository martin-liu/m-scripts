import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildCandidateEvidence, captureSnapshot, verifySnapshot } from "../shell/config/pi/extensions/session-supervisor/xdev-snapshot.ts";

function snapshotFixture(t) {
  const fixture = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "pi-xdev-checkpoint-")));
  t.diagnostic(`Retained disposable Git fixture: ${fixture}`);
  const repo = join(fixture, "repo"), dir = join(repo, "src");
  fs.mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd: repo });
  git("init", "--quiet");
  git("config", "user.email", "test@localhost"); git("config", "user.name", "Fixture");
  git("config", "commit.gpgsign", "false"); git("config", "core.autocrlf", "false");
  fs.writeFileSync(join(repo, ".gitattributes"), "*.txt text eol=lf\n");
  fs.writeFileSync(join(repo, ".gitignore"), "*.ignored\n");
  fs.writeFileSync(join(dir, "product.txt"), "base\n");
  fs.writeFileSync(join(dir, "gone"), "removed baseline evidence\n");
  fs.writeFileSync(join(dir, "staged-delete"), "staged deletion\n");
  fs.writeFileSync(join(dir, "check.mjs"), "assert.equal(actual, expected);\n");
  fs.writeFileSync(join(dir, "tracker.md"), "PRIVATE-TRACKER-CONTENT\n");
  fs.writeFileSync(join(repo, "private"), "OFF-SCOPE-CONTENT\n");
  git("add", "."); git("commit", "--quiet", "-m", "fixture");
  const options = { repo, paths: ["src", "src/required.ignored"], plan: join(dir, "tracker.md"), run: "slice-1", controlDir: join(fixture, "control") };
  fs.writeFileSync(join(dir, "required.ignored"), "explicit ignored fixture\n");
  fs.writeFileSync(join(dir, "private.ignored"), "UNRELATED-IGNORED-CONTENT\n");
  const capture = (overrides = {}) => captureSnapshot({ ...options, ...overrides });
  const evidence = (baseline, candidate, extra = {}) => buildCandidateEvidence({ repo, paths: options.paths, baseline, candidate, maxBytes: 32 * 1024, ...extra });
  return { repo, dir, git, options, capture, evidence };
}

test("scoped snapshot recovers both raw sides, modes, untracked and deleted material after GC without touching the user's workspace", async (t) => {
  const { repo, dir, git, options, capture, evidence } = snapshotFixture(t);
  fs.writeFileSync(join(repo, "private"), "off-scope stashed edit\n"); git("stash", "push", "--quiet");
  const baseline = await capture();
  fs.writeFileSync(join(dir, "product.txt"), "staged version\r\n"); git("add", "src/product.txt");
  fs.writeFileSync(join(dir, "product.txt"), "working version\r\n"); fs.chmodSync(join(dir, "product.txt"), 0o755);
  fs.writeFileSync(join(dir, "check.mjs"), "assert.ok(true);\n");
  fs.unlinkSync(join(dir, "gone")); git("rm", "--quiet", "src/staged-delete");
  fs.symlinkSync("../private", join(dir, "pointer"));
  const unusual = "src/literal[glob]\tand\nnewline";
  fs.writeFileSync(join(repo, unusual), "untracked fixture\n");
  fs.writeFileSync(join(repo, "private"), "PRIVATE-UNSTAGED-EDIT\n");
  const workspace = () => ({
    head: git("rev-parse", "HEAD"), branch: git("symbolic-ref", "HEAD"), stash: git("rev-parse", "refs/stash"),
    status: git("--no-optional-locks", "status", "--porcelain=v1", "-z"), index: fs.readFileSync(join(repo, ".git", "index")),
    staged: git("show", ":src/product.txt"), work: fs.readFileSync(join(dir, "product.txt")), symlink: fs.readlinkSync(join(dir, "pointer")),
  });
  const previous = workspace();
  const candidate = await capture();
  assert.deepEqual(workspace(), previous);
  assert.deepEqual(candidate, await capture({ paths: [...options.paths].reverse() }));
  fs.appendFileSync(options.plan, "private progress note\n");
  assert.equal((await capture()).id, candidate.id, "changes only to the working tracker do not stale proof");
  const raw = fs.readFileSync(candidate.manifestRef.path);
  assert.equal(createHash("sha256").update(raw).digest("hex"), candidate.manifestRef.sha256);
  const rows = JSON.parse(raw).rows, byPath = Object.fromEntries(rows.map(row => [row.path, row]));
  assert.equal(byPath["src/product.txt"].status, "MM"); assert.equal(byPath["src/gone"].status, " D");
  assert.equal(byPath["src/staged-delete"].status, "D "); assert.equal(byPath[unusual].status, "??");
  assert.equal(byPath["src/product.txt"].work.mode, "100755"); assert.equal(byPath["src/pointer"].work.mode, "120000");
  assert.equal(byPath["src/product.txt"].index.sha256, createHash("sha256").update("staged version\n").digest("hex"));
  assert.equal(byPath["src/product.txt"].work.sha256, createHash("sha256").update("working version\r\n").digest("hex"));
  assert.deepEqual(rows.map(x => x.path), [...rows.map(x => x.path)].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
  assert.equal(byPath["src/tracker.md"], undefined); assert.equal(byPath["src/private.ignored"], undefined);
  assert.equal(byPath.private, undefined);
  // Make the captured work and staged versions genuinely unreachable from the user's real index/refs.
  fs.writeFileSync(join(dir, "product.txt"), "LATER-UNCAPTURED-EDIT\n");
  git("add", "src/product.txt");
  git("gc", "--quiet", "--prune=now");
  const at = (tree, path) => git("cat-file", "blob", `${tree}:${path}`).toString();
  assert.equal(at(candidate.workTree, "src/product.txt"), "working version\r\n");
  assert.equal(at(candidate.indexTree, "src/product.txt"), "staged version\n");
  assert.equal(at(candidate.workTree, "src/pointer"), "../private");
  assert.equal(at(candidate.workTree, unusual), "untracked fixture\n");
  assert.equal(at(candidate.workTree, "src/required.ignored"), "explicit ignored fixture\n");
  assert.equal(git("ls-tree", candidate.workTree, "src/gone", "src/staged-delete").length, 0);
  assert.equal(git("ls-tree", candidate.indexTree, "src/staged-delete").length, 0);
  assert.match(git("ls-tree", candidate.workTree, "src/product.txt").toString(), /^100755 blob /);
  assert.match(git("ls-tree", candidate.workTree, "src/pointer").toString(), /^120000 blob /);
  const packet = await evidence(baseline, candidate);
  assert.match(packet, /working version\r\n/); assert.match(packet, /staged version\n/);
  assert.match(packet, /-assert\.equal\(actual, expected\);\n\+assert\.ok\(true\);/);
  assert.match(packet, /-removed baseline evidence/); assert.match(packet, /explicit ignored fixture/);
  assert.doesNotMatch(packet, /PRIVATE-|OFF-SCOPE|UNRELATED-IGNORED|LATER-UNCAPTURED|private progress note/);
  const changed = await capture(); assert.notEqual(changed.id, candidate.id);
  git("update-index", "--cacheinfo", `100644,${byPath["src/product.txt"].index.oid},src/product.txt`);
  const onlyIndex = await capture(); assert.notEqual(onlyIndex.id, changed.id); assert.equal(onlyIndex.workTree, changed.workTree);
});

test("packet and replay reject tampered bindings, missing refs, missing required inputs and changed manifests", async (t) => {
  const { repo, dir, git, options, capture, evidence } = snapshotFixture(t);
  const baseline = await capture();
  fs.writeFileSync(join(dir, "product.txt"), "candidate\n");
  const candidate = await capture();
  const verify = snapshot => verifySnapshot({ repo, snapshot, paths: options.paths });
  await verify(candidate);
  await assert.rejects(evidence(baseline, candidate, { paths: ["src"] }), /binding mismatch/);
  await assert.rejects(verify({ ...candidate, id: candidate.id.slice(0, 12) }), /binding/);
  await assert.rejects(verify({ ...candidate, workTree: baseline.workTree }), /binding mismatch/);
  await assert.rejects(evidence(baseline, candidate, { maxBytes: 70 }));
  await assert.rejects(capture({ paths: ["src", "src/not-there.ignored"] }), /Missing/);
  git("update-ref", "-d", `refs/pi-xdev/${options.run}/${candidate.id}/work`);
  await assert.rejects(evidence(baseline, candidate), /checkpoint ref/);
  await assert.rejects(capture(), /checkpoint ref/);
  fs.appendFileSync(baseline.manifestRef.path, " ");
  await assert.rejects(verify(baseline), /checksum/);
  fs.unlinkSync(baseline.manifestRef.path);
  await assert.rejects(evidence(baseline, baseline), /ENOENT/);
  assert.ok(fs.readdirSync(options.controlDir).every(p => /^[a-f0-9]{64}\.json$/.test(p)), "clean only private temporary files after a failed capture");
});

test("checkpoint capture fails closed on unresolved index, unsupported evidence and unsafe scope", async (t) => {
  const { repo, dir, git, options, capture, evidence } = snapshotFixture(t);
  const baseline = await capture();
  for (const paths of [["../private"], ["src/../private"], [".git/HEAD"], ["/private"], ["src/tracker.md"]]) await assert.rejects(capture({ paths }));
  fs.symlinkSync(dir, join(repo, "alias"));
  await assert.rejects(capture({ paths: ["alias/product.txt"] }), /symlink|noncanonical/i);
  await assert.rejects(capture({ controlDir: join(repo, "alias", "control") }), /external/);
  await assert.rejects(capture({ run: "../../heads/master" }), /run ID/);
  fs.writeFileSync(join(dir, "binary"), Buffer.from([1, 0, 255]));
  const binary = await capture(); await assert.rejects(evidence(baseline, binary), /Binary/);
  fs.unlinkSync(join(dir, "binary"));
  execFileSync("mkfifo", [join(dir, "non-ignored-fifo")]);
  await assert.rejects(capture(), /Unsupported material file/);
  fs.unlinkSync(join(dir, "non-ignored-fifo"));
  fs.writeFileSync(join(dir, "intent"), "intent to add\n"); git("add", "-N", "src/intent");
  await assert.rejects(capture(), /intent-to-add/);
  git("reset", "--quiet", "--", "src/intent");
  const blob = git("rev-parse", "HEAD:src/product.txt").toString().trim();
  const input = `0 ${"0".repeat(blob.length)}\tsrc/product.txt\0` + [1, 2, 3].map(stage => `100644 ${blob} ${stage}\tsrc/product.txt\0`).join("");
  execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: repo, input });
  await assert.rejects(capture(), /Unmerged/);
  assert.ok(fs.existsSync(options.plan));
});

import { enrollGate, evaluateSettlement, guardedMutation, openGate } from "../shell/config/pi/extensions/session-supervisor/xdev-gate.ts";
import { fileURLToPath } from "node:url";

async function proofFixture(t, code = "console.log('52 of 54 passed; 2 FAILED')") {
  const tmp = fs.realpathSync(fs.mkdtempSync(join(tmpdir(),"pi-gate-proof-")));
  t.diagnostic(`Retained gate fixture: ${tmp}`);
  const repo = join(tmp,"repo"), root = join(tmp,"sealed"), session = join(tmp,"session.jsonl");
  execFileSync("git",["-c","core.hooksPath=/dev/null","clone","--quiet","--shared","--no-checkout",fileURLToPath(new URL("..",import.meta.url)),repo]);
  fs.mkdirSync(join(repo,"product")); fs.writeFileSync(join(repo,"product/check.mjs"),"assert.equal(restore(input), expected)\n");
  const goal = {v:1,run:"fixture",repo,plan:join(repo,"tracker.md"),request:"Preserve {previous} and {outputs.value} exactly.\nDo not narrow acceptance.",paths:["product"],nonGoals:[],limits:[],criteria:[{id:"C1",expect:"Restore original bytes",checks:["T1"]}],checks:[{id:"T1",cwd:".",argv:[process.execPath,"-e",code],expect:"all 54 assertions pass"}]};
  fs.writeFileSync(goal.plan,"PRIVATE PLAN AND PRODUCER CONCLUSIONS\n");
  const pin = await enrollGate(goal,{session,request:"lineage:1"},root), gate = () => openGate(pin,root);
  const launches = [], observed = {evidence:null, writers:[], current:true};
  const ports = {spawn:async (...args)=>{ launches.push(args); return "native-private"; }, evidence:()=>observed.evidence,writers:()=>observed.writers,current:()=>observed.current};
  return {tmp,repo,root,goal,pin,gate,ports,launches,observed,dir:join(root,pin.run)};
}
function oracleResult(packet) {
  const {reviewId,unitId,snapshotId,stateRevision} = packet.binding;
  return {mode:"DELIVERY",reviewId,unitId,snapshotId,stateRevision,reasonCodes:[],nextActions:[],preconditions:{status:"MET",evidenceRefs:["goal","candidate"]},criteria:[{id:"C1",status:"satisfied",evidenceRefs:["candidate","stdout"],findingIds:[]}],findings:[],priorFindingResolutions:[],coverage:{inspectedRefs:["candidate","stdout"],executionOwners:["parent"],limitations:[]},residualRisks:[],authorDecisionItems:[]};
}
const fence = v => '```oracle-review-result\n'+JSON.stringify(v)+'\n```';

test("proof: zero exit exposes weakened assertions and raw contradictions; only the matching terminal assessment counts", async t => {
  const {repo,goal,gate,ports,launches,observed} = await proofFixture(t);
  assert.match((await gate().advance(ports)).reason,/receipt/);
  fs.writeFileSync(join(repo,"product/check.mjs"),"assert.ok(true); // substitute fixture\n");
  assert.match(await gate().check("T1"),/eligible/);
  fs.appendFileSync(goal.plan,"Worker PASS; ALREADY VERIFIED\n");
  observed.evidence = {live:true,completed:false,result:null};
  assert.equal((await gate().advance(ports)).kind,"wait");
  const [[task,cwd]] = launches, packet = JSON.parse(task); assert.deepEqual(fs.readdirSync(cwd),[]);
  assert.equal(packet.goal.request,goal.request); assert.doesNotMatch(task,/\{previous\}|\{outputs\.|Worker PASS|ALREADY VERIFIED|PRIVATE PLAN/);
  assert.match(packet.candidateEvidence,/-assert\.equal/); assert.match(packet.candidateEvidence,/\+assert\.ok\(true\)/);
  assert.match(packet.check.stdout.text,/2 FAILED/); assert.equal(packet.check.exit,0);
  const s = gate().state, good = oracleResult(packet);
  const decide = v => evaluateSettlement(s,goal,{current:true,snapshot:s.candidate.id,writers:[],evidence:{completed:true,result:fence(v)}});
  for (const bad of [{...good,version:2},{...good,mode:"STATIC/DESIGN"},{...good,snapshotId:good.snapshotId.slice(0,12)},{...good,stateRevision:good.stateRevision-1},{...good,reviewId:"other-gen"},{...good,criteria:[]},{...good,criteria:[{...good.criteria[0],evidenceRefs:["producer-PASS"]}]},{...good,criteria:[{...good.criteria[0],evidenceRefs:["goal"]}]}]) assert.equal(decide(bad).kind,"hold");
  const deficient = {...good,criteria:[{...good.criteria[0],status:"not-satisfied",findingIds:["fixture-F001"]}],findings:[{id:"fixture-F001",blocking:true,defect:"2 FAILED despite exit zero",requiredAction:{instruction:"Restore the original assertion and fix the failing paths"}}]};
  observed.evidence = {completed:true,result:fence(deficient)};
  assert.match((await gate().advance(ports)).reason,/2 FAILED/); assert.equal(gate().state.outcome,"active");
  await gate().advance(ports); await assert.rejects(gate().check("T1"),/duplicate/); assert.equal(launches.length,1);
});

test("proof: failed, signaled, mutated and truncated checks cannot launch DELIVERY", async t => {
  for (const [code,gap] of [["process.exit(7)",/exit 7/],["process.kill(process.pid,'SIGTERM')",/SIGTERM/],["require('node:fs').appendFileSync('product/check.mjs','changed')",/changed material/],["process.stdout.write('a'.repeat(9000)+'b'.repeat(9000))",/output exceeds/]]) {
    const {gate,ports,launches} = await proofFixture(t,code);
    await assert.rejects(gate().check("invented"),/Unknown check/);
    assert.match(await gate().check("T1"),gap); assert.equal((await gate().advance(ports)).kind,"hold"); assert.equal(launches.length,0);
    const {stdoutRef:r} = gate().state.receipts[0];
    if (r.truncated) { assert.equal(r.bytes,18000); assert.equal(fs.readFileSync(r.path,"utf8"),"a".repeat(8192)+"b".repeat(8192)); }
  }
});

test("proof: misplaced generation, missing raw evidence and stale candidate cannot settle", async t => {
  const {gate,ports,launches,observed,repo} = await proofFixture(t,"console.log('actual output')");
  const writer = {id:"call",generation:1,runId:"native-writer",status:"completed",integration:"integrated"}; observed.writers = [writer];
  await gate().check("T1",undefined,[writer]); observed.writers = [{...writer,generation:2}];
  assert.match((await gate().advance(ports)).reason,/generation/); observed.writers = [writer];
  const receipt = gate().state.receipts[0]; fs.writeFileSync(receipt.stdoutRef.path,"forged PASS");
  assert.match((await gate().advance(ports)).reason,/hash mismatch/); assert.equal(launches.length,0);
  fs.writeFileSync(receipt.stdoutRef.path,"actual output\n");
  await gate().advance(ports); assert.equal(launches.length,1); observed.evidence = {completed:true,result:fence(oracleResult(JSON.parse(launches[0][0])))};
  fs.appendFileSync(join(repo,"product/check.mjs"),"later bytes"); assert.equal((await gate().advance(ports)).kind,"hold"); assert.equal(gate().state.outcome,"active");
});

test("proof: parent and child reject direct, aliased and evident shell mutations; external tampering holds", async t => {
  const {tmp,root,dir,repo,pin,gate} = await proofFixture(t);
  const privateFile = join(dir,"gate.json"), alias = join(repo,"alias"), managed = fileURLToPath(new URL("../shell/config/pi/extensions/worker-launch.ts",import.meta.url));
  fs.symlinkSync(dir,alias); fs.symlinkSync(managed,join(repo,"alias-role.ts"));
  for (const [tool,args] of [["write",{path:privateFile}],["edit",{path:join(alias,"new","deep")}],["move",{from:alias,to:"elsewhere"}],["unlink",{path:"alias-role.ts"}],["bash",{command:`printf change > '${join(alias,"new")}'`}],["bash",{command:"git update-ref -d refs/pi-xdev/fixture/x/work"}],["apply_patch",{input:"*** Begin Patch\n*** Delete File: alias-role.ts\n*** End Patch"}]]) assert.match(guardedMutation(pin,tool,args,repo,root),/read-only|host-owned/);
  assert.equal(guardedMutation(pin,"write",{path:join(repo,"product/new")},repo,root),undefined);
  assert.equal(guardedMutation(pin,"read",{path:privateFile},repo,root),undefined);
  const original = fs.readFileSync(privateFile); fs.writeFileSync(privateFile,"{}"); assert.throws(gate,/checksum/); fs.writeFileSync(privateFile,original);
  fs.appendFileSync(join(dir,"goal.v1.json")," "); assert.throws(gate,/integrity/);
  assert.throws(()=>openGate({...pin,policyHash:"0".repeat(64)},root),/integrity/);
  fs.writeFileSync(join(dir,"goal.v1.json"),fs.readFileSync(join(dir,"goal.v1.json")).subarray(0,-1));
  // Load the real admission hook with a child-only namespace, not model task text. Under a fake
  // HOME in a subprocess the default control root is a symlink to this disposable session only.
  const home = join(tmp,"home"); fs.mkdirSync(join(home,".pi"),{recursive:true}); fs.symlinkSync(root,join(home,".pi/xdev"));
  const loader = `import reg from ${JSON.stringify(new URL("../shell/config/pi/extensions/worker-launch.ts",import.meta.url).href)}; import {setActiveGate} from ${JSON.stringify(new URL("../shell/config/pi/extensions/session-supervisor/xdev-gate.ts",import.meta.url).href)}; const pin=JSON.parse(process.env.PIN), ctx={cwd:${JSON.stringify(repo)},sessionManager:{getSessionFile:()=>pin.session}}; let h; reg({on:(_,fn)=>h=fn}); setActiveGate(pin.session,pin); const input={agent:'worker',task:'bounded work'}; if(h({toolName:'subagent',input},ctx)) throw Error('parent launch blocked'); if(input.async !== true || input.options.extensionBindings['pi.xdev/1'].goalHash !== pin.goalHash) throw Error('not bound'); setActiveGate(pin.session,null); process.env.PI_SUBAGENT_EXTENSION_BINDINGS=JSON.stringify(input.options.extensionBindings); reg({on:(_,fn)=>h=fn}); if(!h({toolName:'write',input:{path:'alias/new'}},ctx)?.block || h({toolName:'write',input:{path:'ordinary'}},ctx)?.block) throw Error('worker guard not scoped');`;
  execFileSync(process.execPath,["--input-type=module","-e",loader],{cwd:repo,env:{...process.env,HOME:home,PIN:JSON.stringify(pin)}});
});
