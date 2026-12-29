import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { basename, resolve } from "node:path";
import { activeGate, guardedMutation, openGate, WORKER_BINDING, type GatePin } from "./session-supervisor/xdev-gate.ts";

const privateRole = "oracle-delivery";
const reserved = { block: true, reason: "The private DELIVERY verifier accepts only its host-built packet. Do not launch, steer or resume it." };
const readActions = new Set(["get", "status", "list", "events", "result", "guide"]);
function targetsPrivate(input: Record<string,unknown>, branch: readonly any[]): boolean {
  // Include old request generations: private runs never become steerable on resume or replacement.
  const fields = record(input.options) ? { ...input.options, ...input } : input;
  const targets = [fields.id, fields.ids, fields.dir, fields.runId, fields.resume, fields.toolCallId].flat()
    .filter((v): v is string => typeof v === "string" && !!v.trim()).map(v => basename(v.trim()));
  return targets.some(t => branch.some(e => e?.type === "custom" && ["pi:xdev:transport:v1","session-supervisor:provenance:v1"].includes(e.customType) && (e.data?.agent === privateRole || e.data?.role === privateRole) && [e.data.runId,e.data.call].some(id => typeof id === "string" && id.startsWith(t))));
}
const groupPrivate = (v:unknown): boolean => Array.isArray(v) && v.some(c => record(c) && (String(c.agent).trim() === privateRole || groupPrivate(c.parallel)));

// Project-only discovery omits user settings; these pi-subagents aliases can select bundled roles.
const bundledAliases = new Set(["developer", "coder", "implementer", "develop", "advisor"]);
// Reject the retired name on fresh tool launches; leave ID-based management untouched.
const workers = new Set(["worker", "oracle", "planner", "fixer", ...bundledAliases]);
const isWorker = (name: unknown) => typeof name === "string" && workers.has(name.trim());
// pi-subagents drops this exact string before dispatch (not whitespace variants).
const specified = (value: unknown) => value !== undefined && value !== "null";
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const directOnly = { block: true, reason: "Launch worker, oracle and planner directly with subagent({ agent, task }); not in a workflow, group or chain." };

/** Inspect only pi-subagents' child slots, never tasks, script text or arbitrary workflow data. */
function groupHasWorker(group: unknown): boolean {
  return Array.isArray(group) && group.some(child => record(child) &&
    (isWorker(child.agent) || groupHasWorker(child.parallel)));
}

/** Bind new orchestrator assignments to fresh context, user roles, model pins and return contracts. */
/** A single shell `sleep` of 10 minutes or more. Short waits and `sleep` mentioned as an argument pass. */
export function longSleep(command: string): boolean {
  const unit: Record<string, number> = { "": 1, s: 1, m: 60, h: 3600, d: 86400 };
  return [...command.matchAll(/(?:^|[;&|({"'\n]|\b(?:do|then|else)\s)\s*sleep\s+(\d+(?:\.\d+)?)([smhd]?)\b/g)]
    .some(([, n, u]) => Number(n) * unit[u] >= 600);
}

export default function workerLaunch(pi: ExtensionAPI) {
  // Read child-only bindings at registration, while the native runner has installed its environment.
  const childEnv = process.env.PI_SUBAGENT_EXTENSION_BINDINGS;
  let child: GatePin | undefined, badBinding = false;
  if (childEnv) try { child = JSON.parse(childEnv)[WORKER_BINDING]; } catch { badBinding = true; }
  pi.on("tool_call", (event, ctx) => {
    const input = event.input as Record<string, unknown>;
    if (event.toolName === "bash" && longSleep(String(input.command ?? ""))) return { block: true, reason:
      "Don't sleep 10 minutes or more: it blocks this session and nothing else gets done. " + (process.env.PI_SUBAGENT_CHILD
        ? "Do other assigned work, or hand back INCOMPLETE_REMEDIABLE with the run ID, log or status location and when to check next; the parent schedules the check."
        : "Book one check with schedule_task({ id, prompt, delayMs, waitForResult: true }), do other ready work, or end your turn; it wakes you.") };
    if (badBinding) return {block:true,reason:"Malformed host child-extension binding"};
    const pin = child ?? activeGate(ctx?.sessionManager?.getSessionFile?.() ?? "");
    if (pin) {
      const reason = guardedMutation(pin,event.toolName,input,ctx?.cwd ?? process.cwd());
      if (reason) return {block:true,reason};
    }
    const control = ["subagent_steer", "subagent_resume", "subagent_stop"].includes(event.toolName);
    if (!control && event.toolName !== "subagent" && event.toolName !== "subagent_launch") {
      // 0.91 exposes workflows and management as separate tools, including deferred ones.
      if (pin && event.toolName.startsWith("subagent_") &&
          !["subagent_agents", "subagent_status", "subagent_wait", "subagent_reply"].includes(event.toolName) &&
          !["list", "show", "history", "status"].includes(String(input.op)))
        return { block: true, reason: "Enrolled work allows direct assignments, replies and read-only inspection only" };
      return;
    }
    if (String(input.agent).trim() === privateRole || [input.tasks,input.chain,input.parallel,record(input.args) && input.args.tasks].some(groupPrivate)) return reserved;
    const mutating = control || (specified(input.action) && !readActions.has(String(input.action)));
    if (mutating || specified(input.resume) || event.toolName === "subagent_launch") {
      if (targetsPrivate(input,ctx?.sessionManager?.getBranch?.() ?? [])) return reserved;
    }
    if (specified(input.extensionBindings) && record(input.extensionBindings) && WORKER_BINDING in input.extensionBindings || record(input.options) && record(input.options.extensionBindings) && WORKER_BINDING in input.options.extensionBindings) return {block:true,reason:"The enrolled Worker binding is host-owned"};
    if (pin) {
      if (child || event.toolName !== "subagent_launch" && mutating) return {block:true,reason:"Enrolled work allows fresh direct assignments and read-only run inspection only"};
      if (!specified(input.action) && (event.toolName !== "subagent" || !["worker","oracle","planner"].includes(String(input.agent).trim()) || specified(input.resume))) return directOnly;
    }
    if (event.toolName === "subagent_launch") {
      // runs.run/runs.all exposes the resolved child here. Only a refusal or a task edit
      // reaches execution; adding scope/contract to this event would do nothing.
      // A native retained-ID resume has no agent; a named child is a new launch.
      if (isWorker(input.agent)) return directOnly;
      return;
    }
    const action = specified(input.action);
    const workflow = typeof input.workflow === "string" ? input.workflow.trim() : input.workflow;
    const hasWorkflow = (specified(input.workflow) && input.workflow !== "false") ||
      (record(input.options) && specified(input.options.script));
    if (groupHasWorker(input.tasks) || groupHasWorker(input.chain) || groupHasWorker(input.parallel) ||
        (workflow === "parallel" && record(input.args) && groupHasWorker(input.args.tasks))) return directOnly;
    const role = typeof input.agent === "string" ? input.agent.trim() : "";
    if (!isWorker(role) || (action && !specified(input.task))) return; // management, including retained runs
    if (role === "fixer") return { block: true, reason: "Use worker for new bounded work; manage retained runs by ID." };
    if (bundledAliases.has(role)) return { block: true, reason: "Use the exact role name worker, oracle or planner; omit bundled aliases." };
    if (action || event.parentToolCallId || hasWorkflow || [input.tasks, input.chain, input.parallel].some(specified)) return directOnly;
    if (role === "worker" && (!specified(input.task) || typeof input.task !== "string" || !input.task.trim())) {
      return { block: true, reason: "Give worker a nonblank TARGET in task." };
    }
    const raw = specified(input.options) ? input.options : undefined;
    if (raw !== undefined && !record(raw)) {
      return { block: true, reason: "Worker launch options must be an object." };
    }
    const options = raw ?? {};
    if (specified(options.timeoutMs) && (!Number.isSafeInteger(options.timeoutMs) || Number(options.timeoutMs) < 1 ||
        (specified(input.timeoutMs) && input.timeoutMs !== options.timeoutMs))) {
      return { block: true, reason: "Set a single positive integer timeoutMs at launch." };
    }
    // Older declarations also accept flat options. Reject conflicts rather than dropping them.
    for (const fields of [input, options]) {
      if (specified(fields.model) || specified(fields.modelOrigin)) {
        return { block: true, reason: `Omit the model override for ${role}; its user role pins the model.` };
      }
      if (specified(fields.context) && fields.context !== "fresh") {
        return { block: true, reason: `Launch ${role} with fresh context; pass the assignment and readable sources in task.` };
      }
      if (specified(fields.agentScope) && fields.agentScope !== "user") {
        return { block: true, reason: `Launch ${role} with user scope; project roles can shadow it.` };
      }
      const contract = fields.agentContract;
      if (specified(contract) && (!record(contract) || contract.version !== 1 || Object.keys(contract).length !== 1)) {
        return { block: true, reason: `Launch ${role} with agentContract version 1.` };
      }
      if ([fields.acceptance, fields.gate, fields.outputSchema].some(specified)) {
        return { block: true, reason: `Launch ${role} with its canonical return; do not substitute a host gate or output schema.` };
      }
    }
    if (pin) {
      if ([input,options].some(f => specified(f.machine) || specified(f.runner) || specified(f.extensionBindings) || f.artifacts === false || f.worktree === true || f.isolation === "worktree" || (specified(f.async) && f.async !== true))) return {block:true,reason:"Enrolled work requires a local async child with native receipts and the host guard"};
      if (role === "worker") {
        try {
          const {goal} = openGate(pin);
          if (specified(input.cwd) && resolve(ctx?.cwd ?? process.cwd(),String(input.cwd)) !== goal.repo) return {block:true,reason:"Use the sealed repository for the enrolled Worker"};
          input.cwd = goal.repo;
        } catch (e) { return {block:true,reason:`Enrolled Worker held: ${String(e)}`}; }
      }
      input.async = true;
    }
    const canonicalOptions = { ...options };
    delete canonicalOptions.context;
    if (specified(options.timeoutMs)) input.timeoutMs = options.timeoutMs;
    delete canonicalOptions.timeoutMs;
    input.context = "fresh";
    input.options = { ...canonicalOptions, agentScope: "user", agentContract: { version: 1 }, ...(pin && role === "worker" ? {extensionBindings:{[WORKER_BINDING]:pin}} : {}) };
  });
}
