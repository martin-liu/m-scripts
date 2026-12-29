// Keep the current Pi request running until DONE or a supported BLOCKED.
// A completed TUI turn can continue with a hidden runnable draft; an actual
// idle settlement can submit a follow-up instead. Neither grants authority.
// A verified child or a specifically booked remote check owns its own wake.
// User contact requires a matching current-request Oracle assessment and
// question; other blockers report non-delivery, not a request for input.

import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { enrollGate, openGate, setActiveGate, GATE_ENTRY, type GatePin } from "./session-supervisor/xdev-gate.ts";

import { INTAKE_ENTRY, createWorkspace, finishView, intakeDecision, intakePrompt, intakeReads, isIntake, prepareSchema, projectRoot, tracker, verifyWorkspace, workspaceVacant, type Intake } from "./session-supervisor/xdev-intake.ts";

import { ANSWER, CHAT, DISPATCH, QUESTION, streamAnswers, streamCanAsk, streamStarts, streamContinuations, streamControls, streamHolds, streamOutages, streamOracle, streamParks, streamRechecks, streamRequests, streamRoles, streamHandbacks, streamSettles, streamStops, streamTimers, streamTransient, streamWaitInfo, streamWaits, slashCommand, UPDATES } from "./streams/role.ts";
export { GATE_ENTRY };
const GATE_TRANSPORT = "pi:xdev:transport:v1";
const GATE_SUFFIX = "pi:xdev:contract:v1";
import { asRecord, AFPLAY_PATH, BRIDGE_CUSTOM_TYPE, BRIDGE_HEADER, NOTIFICATION_SOUND, OSC_NOTIFY, OSC_NOTIFY_UNVERIFIED_ESCALATION, OSC_NOTIFY_UNVERIFIED_WAIT, PROVENANCE_CUSTOM_TYPE, REPAIR_CUSTOM_TYPE, REPAIR_HEADER, REQUEST_GENERATION_CUSTOM_TYPE, SUBAGENT_RPC_REPLY_PREFIX, SUBAGENT_RPC_REQUEST_TOPIC, SUBAGENT_RPC_VERSION, WAIT_BRIDGE_NOT_READY_RETRIES, WAIT_BRIDGE_NOT_READY_RETRY_MS, WAIT_RECHECK_MS, WAIT_VERIFICATION_MS, resolveMaxContinuations } from "./session-supervisor/protocol.ts";
import type { ReadonlySessionView, SupervisorApi, SupervisorContext, SupervisorHandlerResult, ToolRegistrationApi } from "./session-supervisor/protocol.ts";

export { AFPLAY_PATH, BRIDGE_CUSTOM_TYPE, BRIDGE_HEADER, DEFAULT_MAX_CONTINUATIONS, HARD_MAX_CONTINUATIONS, NOTIFICATION_SOUND, OSC_NOTIFY, OSC_NOTIFY_UNVERIFIED_ESCALATION, OSC_NOTIFY_UNVERIFIED_WAIT, PROVENANCE_CUSTOM_TYPE, REPAIR_CUSTOM_TYPE, REPAIR_HEADER, REQUEST_GENERATION_CUSTOM_TYPE, SUBAGENT_RPC_REPLY_PREFIX, SUBAGENT_RPC_REQUEST_TOPIC, SUBAGENT_RPC_VERSION, WAIT_BRIDGE_NOT_READY_RETRIES, WAIT_BRIDGE_NOT_READY_RETRY_MS, WAIT_RECHECK_MS, WAIT_VERIFICATION_MS, resolveMaxContinuations } from "./session-supervisor/protocol.ts";
export type { DeclaredStatus, ReadonlySessionView, SupervisorApi, SupervisorContext, SupervisorEventBus, SupervisorHandlerResult, ToolRegistrationApi } from "./session-supervisor/protocol.ts";
import { markerProblemFor, readDeclaredMarker, messageText, isAssistantMessage, isGenuineQueuedWork, MARKER_PROBLEM_NOTICE } from "./session-supervisor/marker.ts";
import type { DeclaredMarker } from "./session-supervisor/marker.ts";
import { mintLineageToken, sessionUuid, taskOccurrenceEnvelope } from "./session-supervisor/ids.ts";
import { currentRuntimeInstanceId, defaultReadFile, deliveredUserText, transcriptRows, isAbsolutePath, readJsonArtifact, readTranscriptTail } from "./session-supervisor/transcript.ts";
import type { ObservedRun, ProvenanceRecord, ReadFile } from "./session-supervisor/transcript.ts";
export { sessionUuid, taskOccurrenceEnvelope };

// Re-exported so existing consumers (and the test suite) keep importing these off the
// extension entry point after they moved into `session-supervisor/transcript.ts`.
export { currentRuntimeInstanceId, defaultReadFile, isAbsolutePath, readJsonArtifact, readTranscriptTail, setRuntimeInstanceIdForTests, TRANSCRIPT_TAIL_BYTES } from "./session-supervisor/transcript.ts";
export type { ObservedRun, ProvenanceRecord, ReadFile } from "./session-supervisor/transcript.ts";
export { markerProblemFor, readDeclaredMarker, isToolCallPart, messageText, finalNonBlankLine, isAssistantMessage, isFenceDecorated, isIndentedCodeLine, protocolLine, declaredStatusOf, countProtocolLines, mentionsQuotedStatus, lineDeclares, isDocumentationLine, isProseMenu, splitAroundSeparators, MENU_BOUNDARY, isGenuineQueuedWork, MARKER_PROBLEM_NOTICE } from "./session-supervisor/marker.ts";
export type { DeclaredMarker } from "./session-supervisor/marker.ts";
export { lineStructure } from "./session-supervisor/markdown.ts";
export type { LineStructure, BlockNode, BlockType } from "./session-supervisor/markdown.ts";

/** The hidden draft appended to make a declared CONTINUE or a repair runnable. */
type BridgeEntry = ReturnType<typeof buildBridgeEntry> | ReturnType<typeof buildRepairEntry>;

/** Pi sends only custom content to the provider. A bound wake stays inert until the context hook resolves its ticket. */
const BOUND_WAKE_TYPE = "session-supervisor:bound-wake:v1";
const GENERIC_REMINDER = "session-supervisor:reminder:v1";

import type { ScheduledTask } from "./session-supervisor/tasks.ts";
import {
  TASK_MAX_COUNT,
  advanceDuePast,
  exactIntervalCursor,
  intervalCursorAdvanced,
  mintOccurrenceId,
  mintRegistrationToken,
  parseCancelTaskParams,
  parseTaskSnapshotStrict,
  parseTaskToolParams,
  serializeTaskSnapshot,
  taskFiringPrompt,
  taskSnapshotKey,
  taskStatus,
  defaultTasksDir,
  taskToolError,
  taskToolResult,
  taskView,
  SCHEDULE_TASK_SCHEMA,
  CANCEL_TASK_SCHEMA,
  LIST_TASKS_SCHEMA,
  SCHEDULE_TASK_DESCRIPTION,
  CANCEL_TASK_DESCRIPTION,
  LIST_TASKS_DESCRIPTION,
} from "./session-supervisor/tasks.ts";
export type { ScheduledTask, SessionTaskSnapshot, ScheduledTaskStatus, TaskView } from "./session-supervisor/tasks.ts";
export {
  TASK_ID_PATTERN,
  TASK_ID_MAX_LENGTH,
  TASK_PROMPT_MAX_BYTES,
  TASK_MAX_COUNT,
  OCCURRENCE_ID_PATTERN,
  taskStatus,
  resolvePiAgentDir,
  defaultTasksDir,
  taskSnapshotKey,
  advanceDuePast,
  intervalCursorAdvanced,
  exactIntervalCursor,
  parseTaskToolParams,
  parseCancelTaskParams,
  validateStoredTask,
  parseTaskSnapshotStrict,
  serializeTaskSnapshot,
  taskFiringPrompt,
  CONTINUATION_INSTRUCTION,
  MARKER_INSTRUCTION,
  mintOccurrenceId,
  SCHEDULE_TASK_SCHEMA,
  CANCEL_TASK_SCHEMA,
  LIST_TASKS_SCHEMA,
  SCHEDULE_TASK_DESCRIPTION,
  CANCEL_TASK_DESCRIPTION,
  LIST_TASKS_DESCRIPTION,
  taskView,
  taskToolResult,
  taskToolError,
  mintRegistrationToken,
} from "./session-supervisor/tasks.ts";

/**
 * The async subagent lifecycle topics observed for the run ledger.
 *
 * One START topic and one TERMINAL topic. `subagent:async-started` carries the
 * authoritative `runId`/`id`, `asyncDir`, `agent`, and session identity;
 * `subagent:child-status` is an ADDITIONAL terminal observation used when it is
 * the only thing a host emits. `subagent:async-complete` is deliberately NOT
 * consulted: it has no single documented interface, so depending on its fields
 * would be guessing.
 *
 * R6-1: BOTH topics are COLON-separated and MUST match pi-subagents' exported
 * constants verbatim (`pi-subagents/src/shared/types.js:11,18`). The dotted
 * `subagent.child-status` spelling is the event PAYLOAD `type`, not the bus
 * channel; subscribing to it silently observed nothing in production. A test
 * asserts these equal the runtime's own constants so the class cannot recur.
 */
export const OBSERVED_RUN_START_TOPIC = "subagent:async-started";
export const OBSERVED_RUN_TERMINAL_TOPIC = "subagent:child-status";

/**
 * True only for a real terminal UI session.
 *
 * `mode` is the honest test, not `hasUI`: Pi also sets `hasUI` on the RPC
 * surface, where an OSC notification and a zellij pane flag are meaningless. An
 * unknown or absent context is not a TUI, so it stays silent.
 */
function isTui(ctx: SupervisorContext | undefined): boolean {
  return ctx?.mode === "tui";
}

const INTERRUPTED_REQUEST = "session-supervisor:interrupted-request";

/**
 * The ONLY rate limit the idle auto-continue uses: a cooldown between nudges.
 *
 * This is deliberately NOT a one-shot tombstone. After the cooldown a session
 * that still declares unfinished work is nudged AGAIN - the design relies on the
 * nudge being idempotent by construction (it says "continue if not finished"),
 * so duplicates are harmless and self-correcting. Exactly-once machinery is
 * explicitly out of scope.
 */
export const IDLE_NUDGE_COOLDOWN_MS = 60_000;

/**
 * Hidden session-entry type recording the last idle nudge for a session.
 *
 * It persists ONLY `{ sessionId, nudgedAt }` so a reload can restore the
 * cooldown. Custom entries are filtered out of the model context, so this is
 * invisible to the model. A missing or malformed entry simply permits a nudge.
 */
export const IDLE_NUDGE_CUSTOM_TYPE = "session-supervisor:idle-nudge:v1";

/** Both continuation paths reconcile existing work. Neither authorizes a retry or a new effect. */
const continuationGuidance = (project: boolean) => [
  "Continue if not finished. This is the existing request, not a new task. Take the next authorized action now.",
  (project
    ? "Advance independent ready work or verify and deliver the integrated result. For a missing prerequisite, take the shortest authorized step to obtain it now. Reconcile ownership, original receipts and partial work for the affected runs before acting on them. After failure try a materially different authorized approach, not a recap. Silence never proves a writer stopped. Never poll, replay operations or replace uncertain writers."
    : "Reconcile outstanding runs and partial work first.") +
    " An uncertain receipt or lost wake is not proof a writer stopped. Inspect before repeating any non-idempotent action.",
  "If the objective was delivered, do not repeat work: report STATUS:DONE. If no authorized progress remains, report the evidenced STATUS:BLOCKED under the contact and settlement rules. Only a verified user dependency calls for a question.",
  "Respect user abort and steering, scope, permissions, and approvals. This message grants NO new authorization.",
].join("\n");
const idlePrompt = (project: boolean) => `[session-supervisor:idle-continue]\n\n${continuationGuidance(project)}`;
export const IDLE_CONTINUE_PROMPT = idlePrompt(false);

/** A tool result can be terminal at settlement or still in progress on reload. Only an assistant records a provider failure. */
function modelTurnState(messages: unknown[]): "completed" | "failed" | "incomplete" {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = asRecord(messages[i]);
    if (message?.role === "user" || message?.role === "toolResult") break;
    if (message?.role === "assistant") {
      if (message.stopReason === "error" || message.stopReason === "aborted") return "failed";
      return message.stopReason === "toolUse" ? "incomplete" : "completed";
    }
  }
  return "incomplete";
}

/** Extract a zellij pane id from the event payload, then from the environment. */
function extractPaneId(payload: unknown, env: { ZELLIJ_PANE_ID?: string }): string {
  const fromEvent =
    payload !== null && typeof payload === "object"
      ? (payload as { paneId?: unknown }).paneId
      : undefined;
  if (typeof fromEvent === "string" && fromEvent.length > 0) return fromEvent;
  const fromEnv = env.ZELLIJ_PANE_ID;
  return typeof fromEnv === "string" ? fromEnv : "";
}

/** Boundary event shape this extension reads. */
interface AgentBeforeSettleLike {
  entries?: unknown[];
  continue: boolean;
  outcome: "completed" | "aborted" | "error";
  context?: { contextMessages?: unknown[]; canContinue?: boolean; pendingMessages?: unknown[] };
}

/**
 * A wake-proof reference parsed out of a WAIT payload.
 *
 * The installed host can verify `subagent <id> <event>` through the pi-subagents
 * bridge. It has no provider wake-proof adapter.
 *
 * Anything else is an UNVERIFIED claim. Parsing is deliberately syntactic: this
 * extension never classifies English prose, because rejecting a WAIT for using
 * a loaded word ("await", "launch") would also reject legitimate test and
 * implementation payloads that merely describe such a step.
 */
import {
  parseWakeProof,
  parseBlockedDeclaration,
  humanWaitingLeadingClause,
  parseUserInputAssessment,
  userQuestionLines,
} from "./session-supervisor/wake.ts";
import type { WakeProof, BlockedDeclaration } from "./session-supervisor/wake.ts";
export type { WakeProof, BlockedDeclaration, UserInputAssessment } from "./session-supervisor/wake.ts";
export {
  parseWakeProof,
  parseBlockedDeclaration,
  humanWaitingLeadingClause,
  parseUserInputAssessment,
  userQuestionLines,
} from "./session-supervisor/wake.ts";

import {
  readObservedRunEvidence,
  restoreProvenance,
  currentLineageGeneration,
  provenanceBelongsToCurrentGeneration,
  LEGACY_NO_LINEAGE_SENTINEL,
} from "./session-supervisor/provenance.ts";
import type { ProvenanceIndex } from "./session-supervisor/provenance.ts";
export type { ObservedRunEvidence, ProvenanceIndex, CurrentLineageGeneration } from "./session-supervisor/provenance.ts";
export {
  readObservedRunEvidence,
  parseProvenanceRecord,
  restoreProvenance,
  currentLineageGeneration,
  latestPersistedGeneration,
  provenanceBelongsToCurrentGeneration,
  LEGACY_NO_LINEAGE_SENTINEL,
} from "./session-supervisor/provenance.ts";

import {
  rpcReplyProvesCurrentOwner,
  rpcReplyProvesExit,
  rpcReplyIsBridgeNotReady,
  sessionIdentity,
  sessionTranscriptPath,
  ownerStateIsTerminal,
} from "./session-supervisor/rpc-verify.ts";
export { rpcReplyProvesCurrentOwner, rpcReplyIsBridgeNotReady } from "./session-supervisor/rpc-verify.ts";

/** Runnable context for the same objective; only a valid legacy step may be quoted. */
export function buildBridgeEntry(marker: DeclaredMarker | null, project = false): {
  type: "custom_message";
  customType: string;
  content: string;
  display: false;
} {
  // Do not turn prose, examples or rejected marker payloads into instructions.
  const content = [BRIDGE_HEADER,
    ...(marker?.status === "continue" ? [`You declared: STATUS:CONTINUE ${marker.payload}`] : []),
    continuationGuidance(project),
  ].join("\n");
  return {
    type: "custom_message",
    customType: BRIDGE_CUSTOM_TYPE,
    content,
    display: false,
  };
}

/**
 * The bridge draft appended to turn an UNSUPPORTED stop into decision repair.
 *
 * Used for an unstructured `BLOCKED`, an invalid user proof, and an explicit
 * human-waiting `CONTINUE`. Its whole purpose is to stop the model waiting for
 * a technical option selection it is not owed, while granting NO new
 * authorization and never implying the user owes a choice. `reason` names the
 * rejected claim for the transcript; it never changes the bridge's meaning.
 */
export function buildRepairEntry(reason: string): {
  type: "custom_message";
  customType: string;
  content: string;
  display: false;
} {
  const content = [
    REPAIR_HEADER,
    `Rejected claim: ${reason}`,
    "The attempted user escalation is unverified. Do not ask or wait for the user on that basis. This repair neither grants nor revokes authority.",
    "Apply the ordinary parent decision and contact rules. If a due protected action is known unstarted, its existing grant covers the actual effect, target and limits, and its prerequisites hold, submit it. Without a covering grant, keep only that effect blocked. Continue independent authorized work; do not duplicate work with a verified wake owner.",
  ].join("\n");
  return {
    type: "custom_message",
    customType: REPAIR_CUSTOM_TYPE,
    content,
    display: false,
  };
}

/**
 * Register handlers against a Pi API. Kept as a pure helper so tests can drive
 * it with fake contexts without importing Pi itself.
 */
export function registerSessionSupervisor(
  api: SupervisorApi,
  env: {
    ZELLIJ_PANE_ID?: string;
    PI_MAX_CONTINUATIONS?: string;
    /**
     * Timer injection point. Real hosts get `setTimeout`; tests pass a
     * synchronous scheduler so a deferred notice can be asserted without racing
     * the shared stdout capture.
     */
    schedule?: (run: () => void, ms: number) => unknown;
    cancel?: (handle: unknown) => void;
    /**
     * Filesystem reader injected for tests; production reads the real disk so
     * an observed async dir can be inspected without the test suite creating
     * fixtures on disk.
     */
    readFile?: ReadFile;
    /**
     * DIRECTORY of per-session scheduled-task snapshots (FEATURE 3). Defaults to
     * the resolved Pi agent dir's `session-supervisor/tasks`; tests inject a temp
     * directory so no fixture touches the real store. Each session's snapshot is
     * derived from its identity, so a single-path override would undermine the
     * ownership contract and is deliberately not offered.
     */
    tasksDir?: string;
    /** Disposable gate store for offline lifecycle tests. */
    xdevRoot?: string;
    /**
     * Injected clock, so a test can drive due-time arithmetic without real time.
     * Defaults to `Date.now`.
     */
    now?: () => number;
  } = process.env,
): void {
  let notified = false;
  const schedule = env.schedule ?? ((run, ms) => setTimeout(run, ms));
  const cancelScheduled = env.cancel ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const readFile = env.readFile ?? defaultReadFile;
  const tasksDir = env.tasksDir ?? defaultTasksDir();
  const now = env.now ?? (() => Date.now());

  // Resolved ONCE per registration. Re-reading the environment later could let a
  // value change mid-session raise the allowance, which would defeat the ledger.
  const maxContinuations = resolveMaxContinuations(env.PI_MAX_CONTINUATIONS, (message) => {
    try {
      console.warn(`[session-supervisor] ${message}`);
    } catch {
      // best-effort only
    }
  });

  // Continuation is intent, not an allowance: only an explicit operator disable
  // (`PI_MAX_CONTINUATIONS=0`) prohibits it. Any positive value - including a
  // finite one, whose warn-once treatment lands in S3 - means continuation is
  // permitted, because a cumulative counter is exactly what made well-formed
  // CONTINUEs stop silently. The parse is retained so the S3 warn can key off it.
  const continuationDisabled = maxContinuations === 0;

  // agent_settled carries `aborted`, but no provider outcome. Keep the last
  // boundary veto through that settle (even if another handler appends a draft).
  let boundaryVeto = false;
  let userStopLatched = false;
  // Cooldown marker: the last nudge's wall-clock time (`Date.now()`) and the
  // session it was for. The clock is NOT monotonic, so a system clock adjustment
  // can lengthen or shorten the cooldown; that only affects how soon a still-
  // unfinished session is nudged again, never whether it can be. Restored
  // best-effort from a durable entry on a same-session reload.
  let lastIdleNudgeAt = 0;
  let idleNudgeSession = "";
  // Pi carries the input hook's images array unchanged to a starting prompt, even
  // across text transformations and template expansion. Object identity is local:
  // consumed input leaves no text reservation that a later request can inherit.
  type InputSource = "interactive" | "rpc" | "extension";
  let inputSources = new WeakMap<object, InputSource>();
  let startingInput: InputSource | undefined;
  type Controls = NonNullable<ReturnType<typeof streamControls.get>>;
  type ResumeInput = { text: string; images: unknown[]; session: string; manager: ReadonlySessionView; controls: Controls;
    previous: string; generation: string };
  let resumeInput: ResumeInput | undefined, startingResume: ResumeInput | undefined;
  let startingHuman: { controls?: Controls; prompt: string; images: boolean } | undefined;
  const forgetInputs = () => {
    inputSources = new WeakMap();
    startingInput = undefined;
    startingArm = enrollment = undefined;
    startingSlash = submitted = undefined;
    startingResume = resumeInput = undefined;
    startingHuman = undefined;
    declarePrepare(objective?.route === "intake" && !pin);
    declareCheck(!!pin); // An interrupted prepare must not leave a staged declaration behind.
  };

  // --- Observed-run ledger -------------------------------------------------
  // A REQUEST-SCOPED record of async runs this extension personally witnessed
  // start, keyed by run id. It exists SOLELY to verify a `STATUS:BLOCKED user`
  // escalation: the referenced Oracle run must be in this ledger, bound to this
  // session, and belong to the CURRENT request epoch. Nothing the model emits
  // can replenish it - a marker or a repair bridge only ever READS it - and it
  // is cleared on input/session/tree replacement so a run from a previous
  // request cannot underwrite a new question. The ledger stores no result text
  // beyond what an inspected artifact yields on demand.
  let observedRuns = new Map<string, ObservedRun>();

  // A timed-out query cannot self-retry; new activity permits a fresh bounded
  // check. A delivered completion, or a reconciled exit, does not become live again.
  const unavailableChildWakes = new Map<string, "timeout" | "retired" | "delivered">();
  const childRequests = new Map<string, Map<string, "owed" | "check" | "closed">>();
  const replyCalls = new Map<string, string>();
  const foregroundLaunchCalls = new Set<string>();
  const foregroundChildren = new Set<string>();
  let pendingRecovery: { ticket: string; timer: unknown } | undefined;
  let compactedChildRecovery: ((ctx: SupervisorContext) => void) | undefined;
  const clearChildWakeState = () => {
    unavailableChildWakes.clear();
    childRequests.clear();
    foregroundLaunchCalls.clear();
    replyCalls.clear();
    foregroundChildren.clear();
    compactedChildRecovery = undefined;
  };
  const noteChildActivity = (runId?: string) => {
    if (runId !== undefined) {
      if (unavailableChildWakes.get(runId) === "timeout") unavailableChildWakes.delete(runId);
      return;
    }
    for (const [id, reason] of unavailableChildWakes) if (reason === "timeout") unavailableChildWakes.delete(id);
  };

  // --- Provenance index ----------------------------------------------------
  // The persistent half of the observed-run record: WITHOUT result text, and
  // WITHOUT any verification outcome, timer, or execution permit. It exists so
  // a SAME-SESSION reload can still re-evaluate a run it once witnessed against
  // the live bridge. Persisted through the host session store under
  // `PROVENANCE_CUSTOM_TYPE`; foreign session uuids and previous-request epochs
  // are rejected on every read, so provenance can never authorize a WAIT by
  // itself - only corroborate a CURRENT-owner reply.
  let provenance: ProvenanceIndex = new Map();

  // Run ids the live RPC bridge last attested as CURRENTLY active. Cleared with
  // the observation epoch so a run confirmed in a previous request can never be
  // treated as currently active in this one. This is a corroborating in-memory
  // cache, NEVER a persisted permit.
  let currentOwnerRuns = new Set<string>();

  // CORR12/NEW-1: the LINEAGE token for THIS registration. Minted fresh at
  // register time and stamped on every generation marker and provenance record
  // written from here. A native same-process `/reload` re-evaluates the module
  // with `moduleCache:false`, so this value does NOT survive it by itself; on a
  // continuing `reload`/`resume`, `handleSessionStart` RECOVERS the current
  // lineage from the persisted branch (the token on the LAST domain marker) and
  // rebinds this variable to it, which is exactly what keeps a same-request
  // reload working while a superseded registration stays excluded. A genuine
  // new process or non-continuing `startup` keeps its freshly-minted token and
  // therefore opens a distinct lineage.
  let lineageToken = mintLineageToken();

  // --- Scheduled tasks (FEATURE 3) ---------------------------------------
  //
  // `tasks` mirrors the CURRENT owner session's snapshot; `taskTimers` holds the
  // one armed callback per UNCLAIMED task id. `registrationToken` is the
  // TRANSIENT fence: minted fresh per registration, captured by each armed
  // callback, and re-checked against this live value IMMEDIATELY before
  // submission, so a callback armed under a superseded registration can never
  // deliver. `currentSessionId` tracks the live session (updated by the lifecycle
  // handlers) so a reminder whose owner is not the active session is RETAINED
  // rather than fired into the wrong session.
  //
  // STORAGE OWNERSHIP: `ownedStore` is set once the active registration has
  // ACQUIRED the per-session lock. It carries the exact authoritative bytes last
  // observed, so a mutation can detect an UNEXPECTED change and stop rather than
  // merge or overwrite. A crashed owner's lock intentionally blocks automation;
  // there is no automatic stale-lock reclamation.
  interface OwnedTaskStore {
    sessionId: string;
    snapshotPath: string;
    lockPath: string;
    ownerToken: string;
    /** The exact authoritative snapshot bytes last observed (UTF-8 string). */
    bytes: string;
  }
  let tasks = new Map<string, ScheduledTask>();
  const taskTimers = new Map<string, unknown>();
  const receiptTimers = new Map<string, unknown>();
  // Loading a snapshot is not authority to run its request-owned checks. Only
  // explicit selection or a positively restored live request activates a record.
  const activeWakeTasks = new WeakSet<ScheduledTask>();
  const failedClaims = new WeakSet<ScheduledTask>();
  let ownedStore: OwnedTaskStore | null = null;
  /** Why task automation is currently unavailable for the active session. */
  let ownershipState: "active" | "no_session" | "store_locked" | "store_owner_lost" | "store_unreadable" | "store_invalid" =
    "no_session";
  // Pause sends from compaction's interrupted settle or before hook until the
  // terminal event returns and Pi reports that it is idle again.
  let compacting = false;
  let registrationToken = mintRegistrationToken();
  let currentSessionId = "";
  let schedulerTui = false;
  // Selecting the next wake lasts only until another turn starts; the check itself
  // stays booked until its result, cancellation, or the end of its request.
  let selectedWakeId: string | undefined;
  // A follow-up submitted on this boundary can precede its delivery event. Do
  // not submit a second continuation between before-settle and settled. This
  // is transient send evidence, never reconstructed from a persisted claim.
  const selectedSendsThisTurn = new Set<string>();
  // Positive selection is local to one turn. On reload bookings survive, but
  // never infer which one the model selected from the order of the snapshot.
  const resetReminderTurn = () => {
    selectedSendsThisTurn.clear();
    clearWakeSelection();
  };
  const wakeRequest = () => `${lineageToken}:${observationEpoch}`;
  // Fence retired scheduler tickets independently of Oracle and interrupt evidence.
  const WAKE_FENCE_ENTRY = "session-supervisor:task-wake-fence:v1";
  let wakeFence: { session: string; request: string; binding: string } | undefined;
  const taskWakeBinding = () => wakeFence?.session === currentSessionId && wakeFence.request === wakeRequest()
    ? wakeFence.binding : wakeRequest();
  const wakeEnabled = () => schedulerTui && !continuationDisabled && !userStopLatched && !wakeRequestClosed() && !!currentSessionFile && typeof api.sendMessage === "function";
  const WAKE_SELECTION = "session-supervisor:wake-selection:v1";
  const clearWakeSelection = () => {
    if (selectedWakeId === undefined) return;
    selectedWakeId = undefined;
    try { api.appendEntry?.(WAKE_SELECTION, { session: currentSessionId, request: taskWakeBinding() }); } catch { /* no local selection */ }
  };
  const CLOSED_REQUEST = "session-supervisor:closed-request:v1";
  const STREAM_FAILURE = "streams:failed-request";
  const STREAM_OUTAGE = "streams:outage";
  const STREAM_RECHECK = "streams:recheck";
  const STREAM_QUIET = "streams:quiet";
  const recheckMinutes = [5, 10, 20, 30, 60, 120];
  // A reservation fences an ambiguous send. Only a live receipt advances the quiet window.
  type Quiet = { session: string; request: string; key: string; level: number; at: number; ticket?: string };
  // A provider outage proves nothing about the project. Keep the request and retry on the same schedule.
  let outage: { session: string; request: string; level: number; at: number } | undefined;
  const noteOutage = (level?: number) => {
    outage = level === undefined ? undefined : { session: currentSessionId, request: wakeRequest(), level, at: now() };
    api.appendEntry?.(STREAM_OUTAGE, outage ?? { session: currentSessionId, request: wakeRequest() });
  };
  let quiet: Quiet | undefined, deliveredTicket: string | undefined, startingTicket: unknown;
  const sameFacts = (key: string) => quiet?.session === currentSessionId && quiet.request === wakeRequest() && quiet.key === key ? quiet : undefined;
  const noteQuiet = (key: string, level = sameFacts(key)?.level ?? 0, ticket?: string) => {
    quiet = { session: currentSessionId, request: wakeRequest(), key, level, at: now(), ticket };
    api.appendEntry?.(ticket ? STREAM_RECHECK : STREAM_QUIET, quiet);
  };
  // A verified event outside the stream ledger also breaks a no-progress streak.
  const newProjectFact = () => {
    if (quiet?.key && sameFacts(quiet.key) && streamActive()) noteQuiet("", 0);
  };
  // Startup and tree navigation also mint a generation, but neither delivers work.
  let streamRequestOpen = false;
  // The bus persists revocation against the *old* request, before the supervisor
  // clears it. A storage error must not let that request remain active locally.
  const retireStream = (reason: string) => {
    if (!streamRequestOpen) return;
    const manager = taskContext?.sessionManager;
    try { if (manager) streamControls.get(manager)?.retire(reason); }
    catch (error) { taskContext?.ui?.notify(`Stream project retirement failed: ${String(error)}`, "error"); }
    streamRequestOpen = false;
  };
  let closedWakeRequest: string | undefined;
  const wakeRequestClosed = () => closedWakeRequest === wakeRequest();
  let taskContext: SupervisorContext | undefined;

  // A queue is not retractable. Put the instructions in native details, not
  // content: only the pre-model context hook may resolve a current ticket.
  // The ticket carries its own immutable payload across rebooking and reload.
  const boundWake = (kind: "task" | "child" | "idle", ticket: string, prompt: string | ChildAsk, project?: string) => ({
    customType: BOUND_WAKE_TYPE, display: false as const, content: ticket,
    details: { kind, session: currentSessionId, request: kind === "task" ? taskWakeBinding() : wakeRequest(), ...(project ? { project } : {}),
      ...(typeof prompt === "string" ? { prompt } : { ask: prompt, prompt: childRequestPrompt(prompt) }) },
  });
  const sendBoundWake = (...args: Parameters<typeof boundWake>) => {
    if (!api.sendMessage) throw new Error("request-bound message delivery unavailable");
    api.sendMessage(boundWake(...args), { triggerTurn: true, deliverAs: "followUp" });
  };
  const currentBoundWake = (raw: unknown, receiving = false) => {
    const msg = asRecord(raw), data = asRecord(msg?.details);
    if (msg?.role !== "custom" || msg.customType !== BOUND_WAKE_TYPE || typeof msg.content !== "string" ||
        !data || (data.kind !== "task" && data.kind !== "child" && data.kind !== "idle") || typeof data.prompt !== "string" ||
        data.session !== currentSessionId || data.request !== (data.kind === "task" ? taskWakeBinding() : wakeRequest()) ||
        userStopLatched || wakeRequestClosed()) return;
    if (data.project !== undefined) {
      if (data.kind !== "idle" || typeof data.project !== "string" || !taskContext || !streamActive()) return;
      // Verify once at live delivery. Work done by this turn can change the fingerprint.
      if (receiving) {
        if (compacting || pendingRecovery?.ticket !== msg.content || sameFacts(data.project)?.ticket !== msg.content) return;
        try {
          requireStreamGeneration(taskContext);
          if (pmControls(taskContext)?.progress?.(wakeRequest(), true) !== data.project) return;
        } catch { return; }
      } else if (deliveredTicket !== msg.content) return;
    }
    if (data.ask !== undefined) {
      const ask = asRecord(data.ask);
      if (!ask || typeof ask.runId !== "string" || typeof ask.id !== "string" || typeof ask.check !== "boolean" ||
          currentAskState(ask.runId, ask.id) !== (ask.check ? "check" : "owed")) return;
    }
    return { kind: data.kind, ticket: msg.content, prompt: data.prompt };
  };
  // pi-subagents derives these from raw journal history, not from request ownership.
  // The original result or exact outstanding ask supplies all current instructions.
  const childReminders = new Set<unknown>(["subagent-completion-unanswered", "subagent-completion-unhandled",
    "subagent-supervisor-unanswered", "subagent-supervisor-blocked"]);
  /** Project a delivery for the model, or just the deliveries that call for action at settlement. */
  const projectDelivery = (msg: Record<string, unknown>, atSettlement = false) => {
    if (childReminders.has(msg.customType)) return;
    if (msg.customType === BRIDGE_CUSTOM_TYPE || msg.customType === REPAIR_CUSTOM_TYPE) {
      const scope = asRecord(msg.details);
      return !userStopLatched && !wakeRequestClosed() && scope?.session === currentSessionId && scope.request === wakeRequest() ? msg : undefined;
    }
    if (msg.customType === BOUND_WAKE_TYPE) {
      const wake = currentBoundWake(msg);
      return wake ? { ...msg, content: wake.prompt } : undefined;
    }
    if (msg.customType === "subagent-notify") return currentCompletion(msg);
    if (msg.customType === "subagent_supervisor_request") {
      const d = asRecord(msg.details);
      if (typeof d?.runId !== "string") return;
      if (d.expectsReply === false) return !atSettlement && !userStopLatched && !wakeRequestClosed() && childBoundHere(d.runId) ? msg : undefined;
      if (d.expectsReply !== true || typeof d.requestId !== "string" || currentAskState(d.runId, d.requestId) !== "owed") return;
    }
    return msg;
  };
  const scopedDeliveryType = (type: unknown) => type === BRIDGE_CUSTOM_TYPE || type === REPAIR_CUSTOM_TYPE ||
    type === BOUND_WAKE_TYPE || type === "subagent-notify" || type === "subagent_supervisor_request" || childReminders.has(type);
  const filterDeliveries = (raw: unknown) => {
    const messages = asRecord(raw)?.messages;
    if (!Array.isArray(messages) || !messages.some(m => m?.role === "custom" && scopedDeliveryType(m.customType))) return;
    // A foreground ask can precede its launch result; a notice appended during compaction can lack message_start.
    for (const msg of messages) observeChildDelivery(msg);
    // Before-settle drafts can be discarded by a later handler. Debit only a
    // committed bridge/repair actually projected for the next model call.
    const last = messages.at(-1);
    if (last?.role === "custom" && (last.customType === BRIDGE_CUSTOM_TYPE || last.customType === REPAIR_CUSTOM_TYPE) &&
        typeof last.details?.project === "string" && projectDelivery(last) && !sameFacts(last.details.project)) noteQuiet(last.details.project);
    const filtered = messages.flatMap(msg => {
      if (msg?.role !== "custom") return [msg];
      const visible = projectDelivery(msg);
      return visible ? [visible] : [];
    });
    if (filtered.length !== messages.length || filtered.some((m, i) => m !== messages[i])) return { messages: filtered };
  };
  /** Settlement skips passive notes; the model may still read them. Neither sees a retired instruction. */
  const lastProjectedMessage = (messages: unknown[], forSettlement: boolean) => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = asRecord(messages[i]);
      if (msg?.role === "bashExecution" && msg.excludeFromContext === true) continue; // Pi's !! command
      if (msg?.role !== "custom" || msg.customType === GENERIC_REMINDER) return messages[i];
      if (!forSettlement || scopedDeliveryType(msg.customType)) {
        const visible = projectDelivery(msg, forSettlement);
        if (visible) return visible;
      }
    }
  };
  /** Only native types identify scheduler notifications, never a user's quoted text. */
  const observeTaskWake = (raw: unknown): boolean => {
    const message = asRecord(raw);
    if (message?.role !== "custom") return false;
    if (message.customType === GENERIC_REMINDER) {
      // An independent reminder survives closure but cannot reopen the old
      // generation, its tickets, or its children. It grants no new authority.
      if (wakeRequestClosed() && !userStopLatched) clearObservedRuns();
    } else {
      if (message.customType !== BOUND_WAKE_TYPE || asRecord(message.details)?.kind !== "task") return false;
      if (!currentBoundWake(raw)) return true; // A late message does not touch the replacement's wake.
      if (typeof message.content === "string" && selectedSendsThisTurn.has(message.content)) newProjectFact();
    }
    resetReminderTurn();
    cancelWaitVerification();
    boundaryVeto = false;
    notified = false;
    return true;
  };
  // The persisted session transcript path for the CURRENT session. Positive
  // reconciliation reads it because the commit point is the PERSISTED transcript,
  // not an event. Empty means "no transcript to read", in which case a claim is
  // never reconciled and stays inert.
  let currentSessionFile = "";

/**
   * Whether the host can currently ACCEPT an injected user message.
   *
   * Pi THROWS on a send while compacting, before it inspects the delivery mode
   * (`agent-session.js:1534-1535`), and the host swallows that rejection
   * internally (`:2711-2718` emits an error and discards it). The correct signal
   * is the compaction EVENT PAIR, which the host does expose. This predicate only
   * DEFERS a pointless attempt while compaction is observably in flight; a wrong
   * prediction costs a delayed attempt, never a lost occurrence.
   */
  const canAcceptNow = (): boolean => !compacting;

  /** The per-session snapshot path within the tasks directory. */
  const snapshotPathFor = (sessionId: string): string =>
    join(tasksDir, `${taskSnapshotKey(sessionId)}.json`);

  /** The per-session ownership lock path. */
  const lockPathFor = (sessionId: string): string => `${snapshotPathFor(sessionId)}.lock`;

  /**
   * Read the authoritative snapshot bytes for the active owner, or null when the
   * file is confirmed ABSENT. Any other error returns `undefined` (unreadable),
   * which callers treat as fail-closed - never as an authoritative empty store.
   * Uses the plain filesystem reader, NOT the artifact-capped `readFile`.
   */
  const readSnapshotBytes = (path: string): string | null | undefined => {
    try {
      return readFileSync(path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      return undefined;
    }
  };

  /**
   * Acquire the ownership lock for a session. Uses exclusive creation (`wx`) so
   * a second owner fails closed rather than sharing the snapshot. An existing
   * lock is NEVER automatically reclaimed.
   */
  const acquireOwnership = (sessionId: string):
    | { ok: true; store: OwnedTaskStore }
    | { ok: false; code: "store_locked" | "store_unreadable" | "store_invalid" } => {
    const snapshotPath = snapshotPathFor(sessionId);
    const lockPath = lockPathFor(sessionId);
    const ownerToken = mintRegistrationToken();
    try {
      mkdirSync(tasksDir, { recursive: true });
    } catch {
      return { ok: false, code: "store_locked" };
    }
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      try {
        writeFileSync(fd, JSON.stringify({ version: 1, ownerToken }));
      } finally {
        closeSync(fd);
      }
    } catch {
      // An existing lock (or an unwritable directory) blocks ownership.
      return { ok: false, code: "store_locked" };
    }
    // Establish the last-authoritative bytes: absent => the canonical empty
    // snapshot serialization; unreadable/invalid => do not claim ownership.
    const raw = readSnapshotBytes(snapshotPath);
    if (raw === undefined) {
      releaseOwnership({ sessionId, snapshotPath, lockPath, ownerToken, bytes: "" });
      return { ok: false, code: "store_unreadable" };
    }
    let bytes: string;
    if (raw === null) {
      bytes = serializeTaskSnapshot({ version: 2, sessionId, tasks: [] });
    } else {
      const snapshot = parseTaskSnapshotStrict(raw, sessionId);
      if (snapshot === null) {
        // An existing but invalid snapshot is NOT adopted; ownership is released
        // so the store is left byte-identical.
        releaseOwnership({ sessionId, snapshotPath, lockPath, ownerToken, bytes: "" });
        return { ok: false, code: "store_invalid" };
      }
      bytes = raw;
    }
    return { ok: true, store: { sessionId, snapshotPath, lockPath, ownerToken, bytes } };
  };

  /** Release an ownership lock ONLY when this registration still owns it. */
  const releaseOwnership = (store: OwnedTaskStore | null) => {
    if (store === null) return;
    try {
      const raw = readFileSync(store.lockPath, "utf8");
      const parsed = JSON.parse(raw) as { ownerToken?: unknown };
      if (parsed !== null && typeof parsed === "object" && parsed.ownerToken === store.ownerToken) {
        unlinkSync(store.lockPath);
      }
    } catch {
      // Best-effort only: a missing or foreign lock is left untouched.
    }
  };

  /**
   * Persist the in-memory tasks for the owned session. Returns a discriminated
   * result so callers can map a failure to the right tool error code.
   *
   * The write boundary is deliberately strict:
   *   * no ownership => `store_owner_lost`;
   *   * a concurrent lock that no longer names us => `store_owner_lost`;
   *   * an UNEXPECTED authoritative-byte change => `store_changed` (pause, never
   *     merge or overwrite);
   *   * a read/parse failure => `store_unreadable` / `store_invalid`;
   *   * a write/rename failure => `store_write_failed` (bytes preserved).
   */
  const persistSnapshot = (): { ok: true } | { ok: false; code: string; message: string } => {
    // A FAILED reconcile marks the store unreadable to stop ALL mutation until a
    // successful reload lands. Ownership may still survive that failure, so this
    // state must be checked HERE and not only in `requireOwnership`: otherwise a
    // tool write would overwrite the intact snapshot from a stale in-memory map.
    if (ownershipState === "store_unreadable") {
      return { ok: false, code: "store_unreadable", message: "the task store could not be read" };
    }
    const store = ownedStore;
    if (store === null || store.sessionId !== currentSessionId) {
      return { ok: false, code: "store_owner_lost", message: "this registration no longer owns the task store" };
    }
    // Verify ownership is still ours.
    try {
      const rawLock = readFileSync(store.lockPath, "utf8");
      const parsed = JSON.parse(rawLock) as { ownerToken?: unknown };
      if (parsed === null || typeof parsed !== "object" || parsed.ownerToken !== store.ownerToken) {
        return { ok: false, code: "store_owner_lost", message: "the task store lock is held by another owner" };
      }
    } catch {
      return { ok: false, code: "store_owner_lost", message: "the task store lock could not be verified" };
    }
    // Re-read and compare to the last authoritative bytes.
    const raw = readSnapshotBytes(store.snapshotPath);
    if (raw === undefined) {
      return { ok: false, code: "store_unreadable", message: "the task store could not be read" };
    }
    const currentBytes = raw === null ? serializeTaskSnapshot({ version: 2, sessionId: store.sessionId, tasks: [] }) : raw;
    if (currentBytes !== store.bytes) {
      const snapshot = raw === null ? null : parseTaskSnapshotStrict(raw, store.sessionId);
      if (raw !== null && snapshot === null) {
        return { ok: false, code: "store_invalid", message: "the task store is not a valid snapshot" };
      }
      return { ok: false, code: "store_changed", message: "the task store changed unexpectedly" };
    }
    const tasksList = [...tasks.values()];
    const serialized = serializeTaskSnapshot({ version: 2, sessionId: store.sessionId, tasks: tasksList });
    const tmp = `${store.snapshotPath}.tmp-${process.pid}-${mintOccurrenceId().slice(3, 11)}`;
    try {
      writeFileSync(tmp, serialized);
      renameSync(tmp, store.snapshotPath);
    } catch {
      try {
        unlinkSync(tmp);
      } catch {
        // best-effort only
      }
      return { ok: false, code: "store_write_failed", message: "the task store could not be written" };
    }
    store.bytes = serialized;
    return { ok: true };
  };

  /** Load the owned session's snapshot into memory, fail-closed. */
  const loadOwnedSnapshot = (store: OwnedTaskStore): { ok: true; tasks: ScheduledTask[] } | { ok: false; code: string; message: string } => {
    const raw = readSnapshotBytes(store.snapshotPath);
    if (raw === undefined) {
      return { ok: false, code: "store_unreadable", message: "the task store could not be read" };
    }
    if (raw === null) {
      store.bytes = serializeTaskSnapshot({ version: 2, sessionId: store.sessionId, tasks: [] });
      return { ok: true, tasks: [] };
    }
    const snapshot = parseTaskSnapshotStrict(raw, store.sessionId);
    if (snapshot === null) {
      return { ok: false, code: "store_invalid", message: "the task store is not a valid snapshot" };
    }
    store.bytes = raw;
    return { ok: true, tasks: snapshot.tasks };
  };

  /** Remove the handle before cancelling: an escaped callback is already fenced. */
  const clearTimer = (timers: Map<string, unknown>, id: string) => {
    const handle = timers.get(id);
    timers.delete(id);
    if (handle !== undefined) {
      try { cancelScheduled(handle); } catch { /* best-effort */ }
    }
  };
  const clearTaskTimer = (id: string) => clearTimer(taskTimers, id);
  const clearReceiptTimer = (id: string) => clearTimer(receiptTimers, id);
  const clearAllTaskTimers = () => {
    for (const id of taskTimers.keys()) clearTaskTimer(id);
    for (const id of receiptTimers.keys()) clearReceiptTimer(id);
  };

  /**
   * Longest delay `setTimeout` can represent.
   *
   * A delay above 2^31-1 ms does not merely saturate: Node emits
   * `TimeoutOverflowWarning` and clamps the timer to **1 ms**. The clamp is
   * therefore paired with the due-time re-check in `pumpTask`: a horizon longer
   * than this re-arms in bounded hops instead of firing early.
   */
  const MAX_TIMER_DELAY_MS = 2147483647;

  /**
   * Whether a task is automatically eligible: it is owned by the current session,
   * DUE, and UNCLAIMED. The structural invariant is the `occurrenceId` check -
   * this SAME predicate is used by arming and pumping.
   */
  const activeWake = (task: ScheduledTask) => activeWakeTasks.has(task) && task.wakeRequest === taskWakeBinding();
  const taskEligible = (task: ScheduledTask): boolean => ownershipState === "active" && !failedClaims.has(task) && task.occurrenceId === undefined &&
    (task.wakeRequest === undefined || (activeWake(task) && wakeEnabled()));

  /** Only an armed check explicitly selected for this turn can replace an immediate continuation. */
  const hasScheduledWake = (ctx: SupervisorContext): boolean => {
    if (selectedWakeId === undefined || ownershipState !== "active" || sessionIdentity(ctx) !== currentSessionId) return false;
    const task = tasks.get(selectedWakeId);
    return task !== undefined && task.wakeRequest !== undefined && taskEligible(task) &&
      (taskTimers.has(task.id) || (task.nextRunAtMs <= now() && !isIdle(ctx))); // due check will run at agent_settled
  };

  /** End only this request's automatic checks, never the session's independent reminders. */
  const retireScheduledWakes = (ctx?: SupervisorContext, closeRequest = false, reason = "closed") => {
    if (ctx !== undefined && sessionIdentity(ctx) !== currentSessionId) return;
    if (closeRequest) retireStream(reason);
    resetReminderTurn();
    // The host cannot retract submitted tickets. Reject them even if a fresh
    // registration later adopts this generation and compaction hid its stop.
    if (closeRequest && !wakeRequestClosed()) {
      closedWakeRequest = wakeRequest();
      try { api.appendEntry?.(CLOSED_REQUEST, { session: currentSessionId, request: closedWakeRequest }); } catch { /* live closure still holds */ }
    }
    const retired = [...tasks.values()].filter(activeWake);
    if (!retired.length) return;
    for (const task of retired) {
      activeWakeTasks.delete(task);
      clearTaskTimer(task.id);
      clearReceiptTimer(task.id);
      // A submitted occurrence retains its ORIGINAL binding for exact receipt
      // reconciliation. It cannot be sent twice, even after retirement.
      if (!task.occurrenceId) tasks.delete(task.id);
    }
    const saved = persistSnapshot().ok;
    if (!saved) for (const task of retired) tasks.set(task.id, task);
    // A claimed ticket may still be queued in Pi. Revoke its binding without
    // changing its immutable receipt or closing an otherwise resumable request.
    if (!saved || (!closeRequest && retired.some(task => task.occurrenceId !== undefined))) {
      wakeFence = { session: currentSessionId, request: wakeRequest(), binding: `${mintLineageToken()}:${observationEpoch}` };
      try { api.appendEntry?.(WAKE_FENCE_ENTRY, wakeFence); } catch { /* best-effort */ }
    }
    if (!saved && schedulerTui) notify(undefined);
  };

  /** Arm one UNCLAIMED task's callback against the CURRENT registration fence. */
  const armTask = (task: ScheduledTask) => {
    if (!taskEligible(task)) {
      // A claimed occurrence is never automatically eligible: disarm only.
      clearTaskTimer(task.id);
      return;
    }
    clearTaskTimer(task.id);
    const token = registrationToken;
    const delay = Math.min(MAX_TIMER_DELAY_MS, Math.max(0, task.nextRunAtMs - now()));
    const handle = schedule(() => {
      if (tasks.get(task.id) === task && taskTimers.get(task.id) === handle) pumpTask(task.id, token);
    }, delay);
    taskTimers.set(task.id, handle);
  };

  /** Initial load may arm generic reminders before request restoration. */
  const armCurrentSessionTasks = (includeWakes = true) => {
    for (const task of tasks.values()) if (includeWakes || task.wakeRequest === undefined) armTask(task);
  };

  /** Pi's extension send is void; one observational deadline covers a consumed
   * or refused selected send even when the parked parent never settles again. */
  const watchTaskReceipt = (task: ScheduledTask) => {
    const occurrence = task.occurrenceId;
    if (!occurrence || !activeWake(task) || !wakeEnabled()) return;
    clearReceiptTimer(task.id);
    const token = registrationToken;
    const handle = schedule(() => {
      if (receiptTimers.get(task.id) !== handle || token !== registrationToken) return;
      receiptTimers.delete(task.id);
      if (tasks.get(task.id) !== task || !activeWake(task) || task.occurrenceId !== occurrence || !wakeEnabled()) return;
      if (!hasReceipt(task, readReceipts())) {
        selectedSendsThisTurn.delete(occurrence);
        notify(undefined); // No replay, including for a host that threw or swallowed the send.
      }
    }, WAIT_RECHECK_MS);
    (handle as { unref?: () => void } | null)?.unref?.();
    receiptTimers.set(task.id, handle);
  };

  /** Restore only positively bound checks. A claimed record can regain a
   * receipt observer, never permission for another send. */
  const restoreScheduledChecks = (ctx: SupervisorContext, failed: boolean) => {
    if (!wakeEnabled() || sessionIdentity(ctx) !== currentSessionId) return;
    for (const raw of readSessionEntries(ctx.sessionManager)) {
      const entry = asRecord(raw), data = asRecord(entry?.data);
      if (entry?.type !== "custom" || data?.session !== currentSessionId) continue;
      if (entry.customType === WAKE_FENCE_ENTRY && data.request === wakeRequest() && typeof data.binding === "string")
        wakeFence = { session: currentSessionId, request: wakeRequest(), binding: data.binding };
      if (entry.customType === WAKE_SELECTION && data.request === taskWakeBinding())
        selectedWakeId = typeof data.id === "string" ? data.id : undefined;
    }
    for (const task of tasks.values()) {
      if (task.wakeRequest !== taskWakeBinding()) continue;
      activeWakeTasks.add(task);
      if (failed) continue;
      if (task.occurrenceId) watchTaskReceipt(task);
      else armTask(task);
    }
    if (failed) retireScheduledWakes(ctx); // Keep this veto even if compaction hides the failure.
  };

  /**
   * Fire one due task, if it is still eligible. The transient fence is re-checked
   * here, IMMEDIATELY before submission. An UNCLAIMED due occurrence is CLAIMED
   * and PERSISTED before the send, with NO await between the final eligibility
   * check, the claim write, and the submission.
   */
  const pumpTask = (id: string, token: string) => {
    if (token !== registrationToken) return;
    const task = tasks.get(id);
    if (task === undefined) return;
    // STRUCTURAL INVARIANT: a claimed occurrence is never automatically eligible.
    if (!taskEligible(task)) {
      clearTaskTimer(id);
      return;
    }
    // DUE-TIME RE-CHECK: a capped wake must re-arm rather than deliver early.
    if (task.nextRunAtMs > now()) {
      armTask(task);
      return;
    }
    if (!api.sendMessage && !api.sendUserMessage) {
      clearTaskTimer(id);
      return;
    }
    if (task.wakeRequest && taskContext && (!isIdle(taskContext) || hasPendingMessages(taskContext))) {
      // Pi drains streaming follow-ups before before-settle sees DONE or a new
      // request. Leave this due until settlement instead; no timer polling.
      clearTaskTimer(id);
      return;
    }
    if (!canAcceptNow()) {
      // Host cannot accept a send right now (compaction). The occurrence stays
      // DUE and UNCLAIMED, so it is not lost - it is simply not sent yet.
      //
      // STRUCTURAL INVARIANT (no polling): disarm and DO NOT re-arm a timer.
      // A `schedule(() => pumpTask(...), 0)` here would re-run on the very next
      // macrotask; while compaction persists every pass re-schedules another
      // zero-delay callback, which is unbounded busy-polling and violates the
      // contract's "one callback ... no idle/busy polling". The window is closed
      // by `closeCompactionWindow`, whose fenced readiness check calls
      // `reconcileAndArm()`, which pumps every DUE UNCLAIMED task exactly once.
      // So the delivery path is preserved by event-driven reopen alone, with no
      // timer and therefore no polling.
      clearTaskTimer(id);
      return;
    }

    // CLAIM-BEFORE-SEND. Synchronously: mint the claim, verify ownership and
    // unchanged bytes, WRITE the claim, publish it, disarm the firing timer, and
    // ONLY THEN submit. No await anywhere in this span.
    const occurrence = task.occurrenceId = mintOccurrenceId();
    if (api.sendMessage) task.nativeClaim = true;
    const persisted = persistSnapshot();
    if (!persisted.ok) {
      delete task.occurrenceId;
      delete task.nativeClaim;
      if (persisted.code === "store_write_failed") {
        // The original bytes and ownership are intact. Pause only this failed
        // occurrence, not unrelated timers; reselect or reload to retry it.
        failedClaims.add(task);
        clearTaskTimer(id);
        if (schedulerTui) notify(undefined);
      } else pauseTaskStore();
      return;
    }
    clearTaskTimer(id);
    // Arm the receipt check before calling the host. Submission can synchronously
    // re-enter a lifecycle hook, which must be able to cancel this exact observer.
    watchTaskReceipt(task);
    const prompt = taskFiringPrompt(task);
    try {
      if (task.wakeRequest) {
        // An in-flight selected wake holds only its own waking turn, and only
        // up to its receipt deadline. A generic reminder never owns that turn.
        if (selectedWakeId === id) selectedSendsThisTurn.add(occurrence);
        sendBoundWake("task", occurrence, prompt);
      } else if (api.sendMessage) {
        api.sendMessage({ customType: GENERIC_REMINDER, display: false, content: prompt, details: {} },
          { triggerTurn: true, deliverAs: "followUp" });
      } else api.sendUserMessage?.(prompt, { deliverAs: "followUp" });
    } catch {
      selectedSendsThisTurn.delete(occurrence); // Keep the durable claim; never replay.
    }
  };

  /** Map an extension error code and message into a tool failure result. */
  const toolError = (code: string, message: string) =>
    taskToolError(code, message);

  /** Guard shared by every tool: refuse with the precise reason automation is off. */
  const requireOwnership = () => {
    if (ownedStore !== null && ownedStore.sessionId === currentSessionId) return null;
    if (ownershipState === "store_locked") return toolError("store_locked", "the task store is owned by another registration");
    if (ownershipState === "store_unreadable") return toolError("store_unreadable", "the task store could not be read");
    if (ownershipState === "store_invalid") return toolError("store_invalid", "the task store is not a valid snapshot");
    if (ownershipState === "store_owner_lost") return toolError("store_owner_lost", "this registration no longer owns the task store");
    return toolError("session_unavailable", "no active Pi session owns the task store");
  };

  /** Only exact, persisted deliveries count. Pi's branch includes native rows
   * before compaction or huge tool output, with no need to rescan a huge file. */
  const readReceipts = (): Set<string> => {
    const found = new Set<string>();
    if (!currentSessionFile) return found;
    const expected = new Map<string, ScheduledTask>();
    for (const task of tasks.values()) if (task.occurrenceId) {
      expected.set(taskFiringPrompt(task), task);
    }
    const inspect = (raw: unknown) => {
      const row = asRecord(raw);
      if (row?.type === "custom_message" && row.customType === BOUND_WAKE_TYPE) {
        const data = asRecord(row.details);
        if (data?.kind !== "task" || data.session !== currentSessionId || typeof data.prompt !== "string") return;
        const task = expected.get(data.prompt);
        if (task?.nativeClaim && task.wakeRequest && task.occurrenceId && data.request === task.wakeRequest && row.content === task.occurrenceId)
          found.add(task.occurrenceId);
      } else {
        const generic = row?.type === "custom_message" && row.customType === GENERIC_REMINDER;
        const text = generic ? row.content : deliveredUserText(raw);
        const task = typeof text === "string" ? expected.get(text) : undefined;
        if (task?.occurrenceId && (generic ? task.nativeClaim && !task.wakeRequest : !task.nativeClaim)) found.add(task.occurrenceId);
      }
    };
    const taskSessionView = taskContext?.sessionManager;
    if (typeof taskSessionView?.getBranch === "function") {
      for (const entry of readSessionEntries(taskSessionView)) inspect(entry);
    } else {
      // Minimal legacy hosts have a session file but no native branch API.
      for (const row of transcriptRows(readTranscriptTail(currentSessionFile))) inspect(row);
    }
    return found;
  };
  const hasReceipt = (task: ScheduledTask, receipts: Set<string>) => task.occurrenceId !== undefined && receipts.has(task.occurrenceId);

  /** A failed automatic write invalidates this owner's ability to promise ANY
   * future wake. Preserve the last authoritative records and fail closed until reload. */
  const pauseTaskStore = () => {
    ownershipState = "store_unreadable";
    clearAllTaskTimers();
    selectedSendsThisTurn.clear(); // A cancelled receipt observer no longer guards the boundary.
    if (schedulerTui) notify(undefined);
  };

  /**
   * Reconcile CLAIMED occurrences against POSITIVE transcript evidence. Only a
   * persisted `role: "user"` row carrying the COMPLETE generated firing prompt
   * settles a claim:
   * a one-shot is durably removed; an interval advances to a safe future cursor
   * (computed exactly) and is persisted WITHOUT the old claim, then re-armed.
   * A failed persistence pauses automation; there is no retry loop or resend.
   */
  const reconcileClaims = () => {
    const store = ownedStore;
    if (ownershipState !== "active" || store === null || store.sessionId !== currentSessionId || !currentSessionFile) return;
    const claimed = [...tasks.values()].filter((task) => task.occurrenceId !== undefined);
    if (!claimed.length) return;
    const delivered = readReceipts();
    const previous = new Map<string, ScheduledTask>();
    for (const task of claimed) {
      if (!hasReceipt(task, delivered)) continue;
      if (task.intervalMs !== undefined) {
        const advanced = advanceDuePast(task.intervalMs, task.nextRunAtMs, now());
        // `advanced` is only usable when it is the EXACT cursor. `advanceDuePast`
        // signals overflow by returning `nowMs`, which can satisfy
        // `advanced > nextRunAtMs` while being no advance at all.
        const exact = exactIntervalCursor(task.intervalMs, task.nextRunAtMs, now());
        if (exact === null || !intervalCursorAdvanced(advanced, task.nextRunAtMs) || advanced !== exact) {
          // Could not safely complete the arithmetic: keep the claim.
          continue;
        }
        const next = { ...task, nextRunAtMs: advanced };
        delete next.occurrenceId;
        delete next.nativeClaim;
        tasks.set(task.id, next);
      } else {
        tasks.delete(task.id);
      }
      previous.set(task.id, task);
    }
    if (!previous.size) return;
    if (!persistSnapshot().ok) {
      // Restore every old cursor and claim, including deleted one-shots. Do
      // not adopt foreign bytes or let a later tool write this speculative map.
      for (const [id, task] of previous) tasks.set(id, task);
      pauseTaskStore();
      return;
    }
    for (const id of previous.keys()) clearReceiptTimer(id);
    armCurrentSessionTasks();
  };

  /** The `schedule_task` tool. */
  const scheduleTaskTool = (args: unknown) => {
    const guard = requireOwnership();
    if (guard !== null) return guard;
    const parsed = parseTaskToolParams(args);
    if ("error" in parsed) return toolError(parsed.error, parsed.message);
    const existing = tasks.get(parsed.id);
    if (parsed.waitForResult && !wakeEnabled()) {
      return toolError("wake_unavailable", "a result check requires a saved, uninterrupted TUI session with native follow-up delivery");
    }
    // A waking model can book its NEXT check before agent_settled. Only the
    // exact persisted receipt releases a selected one-shot's claimed id. Replace
    // it in one guarded write: a failure leaves the original durable claim intact.
    const completed = existing !== undefined && existing.wakeRequest !== undefined && existing.occurrenceId !== undefined &&
      ownershipState === "active" && hasReceipt(existing, readReceipts());
    if (existing !== undefined && !completed && !(parsed.waitForResult && existing.prompt === parsed.prompt &&
        existing.intervalMs === undefined && existing.occurrenceId === undefined)) {
      return toolError("task_exists", `a reminder with id ${JSON.stringify(parsed.id)} already exists`);
    }
    if (existing === undefined && tasks.size >= TASK_MAX_COUNT) {
      return toolError(
        "task_limit",
        `the session already holds ${TASK_MAX_COUNT} reminders; cancel one before scheduling another`,
      );
    }
    const due = existing && !completed ? existing.nextRunAtMs : now() + parsed.delayMs;
    if (!Number.isSafeInteger(due)) {
      return toolError("time_overflow", "the computed due time is outside the safe integer range");
    }
    const task: ScheduledTask = {
      id: parsed.id,
      prompt: parsed.prompt,
      nextRunAtMs: due,
    };
    if (parsed.intervalMs !== undefined) task.intervalMs = parsed.intervalMs;
    if (parsed.waitForResult) task.wakeRequest = taskWakeBinding();
    tasks.set(task.id, task);
    const persisted = persistSnapshot();
    if (!persisted.ok) {
      if (existing) tasks.set(task.id, existing);
      else tasks.delete(task.id);
      return toolError(persisted.code, persisted.message);
    }
    if (completed) clearReceiptTimer(task.id);
    if (parsed.waitForResult) {
      activeWakeTasks.add(task);
      persistRequestGeneration(observationEpoch);
      selectedWakeId = task.id;
      try { api.appendEntry?.(WAKE_SELECTION, { session: currentSessionId, request: task.wakeRequest, id: task.id }); }
      catch { /* A booked timer still fires without a restored selection. */ }
    }
    armTask(task);
    const message = parsed.waitForResult && asRecord(args)?.intervalMs === 1 ? "One-shot selected; ignored intervalMs=1. Omit intervalMs next time." : undefined;
    return taskToolResult({ status: "scheduled", task: taskView(task), ...(message && { message }) });
  };

  /** The `cancel_task` tool. */
  const cancelTaskTool = (args: unknown) => {
    const guard = requireOwnership();
    if (guard !== null) return guard;
    const parsed = parseCancelTaskParams(args);
    if ("error" in parsed) return toolError(parsed.error, parsed.message);
    const task = tasks.get(parsed.id);
    if (task === undefined) {
      return taskToolResult({ status: "not_found", id: parsed.id });
    }
    const previousStatus = taskStatus(task);
    // Persist BEFORE disarming the timer. Cancelling first and restoring only the
    // record on failure left a surviving task listed as scheduled with a dead
    // timer, so a transient write failure silently disarmed a live reminder.
    tasks.delete(parsed.id);
    const persisted = persistSnapshot();
    if (!persisted.ok) {
      // The deletion did not land: restore memory to the authoritative state and
      // keep the timer armed exactly as it was.
      tasks.set(task.id, task);
      return toolError(persisted.code, persisted.message);
    }
    clearTaskTimer(parsed.id);
    clearReceiptTimer(parsed.id);
    if (task.occurrenceId) selectedSendsThisTurn.delete(task.occurrenceId);
    return taskToolResult({ status: "cancelled", id: parsed.id, previousStatus });
  };

  /** The `list_tasks` tool. Read-only: it never reconciles or reactivates. */
  const listTasksTool = (args: unknown) => {
    const guard = requireOwnership();
    if (guard !== null) return guard;
    if (args !== null && (typeof args !== "object" || Array.isArray(args))) {
      return toolError("invalid_arguments", "arguments must be an object");
    }
    if (args !== null && typeof args === "object") {
      for (const key of Object.keys(args)) {
        return toolError("invalid_arguments", `unknown argument ${JSON.stringify(key)}`);
      }
    }
    // Project confirmed one-shots as complete without changing a single byte.
    // If persistence is paused, expose known durable records, not a speculative view.
    let receipts: Set<string> | undefined;
    const views = [...tasks.values()]
      .filter(task => ownershipState !== "active" || !task.wakeRequest || !task.occurrenceId || !hasReceipt(task, receipts ??= readReceipts()))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(task => task.occurrenceId === undefined && !taskEligible(task)
        ? { ...taskView(task), status: "paused" } : taskView(task));
    return taskToolResult({ status: "listed", tasks: views });
  };

  /**
   * Reconcile claims against positive evidence, then SUBMIT every due UNCLAIMED
   * reminder owned by the current session. This is the settlement boundary's
   * action: the claim arm handles uncertainty (never a submission), the pump arm
   * handles eligible work. It never arms a retry loop.
   */
  const reconcileAndArm = (): boolean => {
    reconcileClaims();
    for (const task of [...tasks.values()]) {
      if (!taskEligible(task) || task.nextRunAtMs > now()) continue;
      pumpTask(task.id, registrationToken);
    }
    return selectedSendsThisTurn.size !== 0;
  };

  /**
   * Register the three `direct` scheduler tools ONCE per factory invocation.
   *
   * A host without `registerTool` registers nothing (the scheduler stays inert),
   * which is the safe degradation for a minimal host. There is no active-set
   * toggling, unregister workaround, or `terminate`.
   */
  const registerTaskTools = () => {
    const register = (api as ToolRegistrationApi).registerTool;
    if (typeof register !== "function") return;
    register({
      name: "schedule_task",
      description: SCHEDULE_TASK_DESCRIPTION,
      parameters: SCHEDULE_TASK_SCHEMA,
      exposure: "direct",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      execute: (_toolCallId: unknown, args: unknown) => scheduleTaskTool(args),
    });
    register({
      name: "cancel_task",
      description: CANCEL_TASK_DESCRIPTION,
      parameters: CANCEL_TASK_SCHEMA,
      exposure: "direct",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      execute: (_toolCallId: unknown, args: unknown) => cancelTaskTool(args),
    });
    register({
      name: "list_tasks",
      description: LIST_TASKS_DESCRIPTION,
      parameters: LIST_TASKS_SCHEMA,
      exposure: "direct",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      execute: (_toolCallId: unknown, args: unknown) => listTasksTool(args),
    });
  };
  registerTaskTools();

  /**
   * Activate a session: acquire ownership, strictly load its snapshot, and arm
   * its UNCLAIMED reminders. Claimed occurrences are restored INERT. A failure to
   * acquire or load leaves the scheduler inert (no automation) rather than
   * running over an unowned or unreadable store.
   */
  const noteSession = (ctx: SupervisorContext) => {
    schedulerTui = isTui(ctx);
    taskContext = ctx;
    const identity = sessionIdentity(ctx);
    if (identity.length === 0) return;
    if (identity === currentSessionId && ownedStore !== null) return;
    // Switching the local owner isn't a turn in either journal. Restore its
    // own selection later rather than appending a false reset to the new branch.
    selectedWakeId = undefined;
    selectedSendsThisTurn.clear();
    // Leave the previous session's ownership and timers behind.
    clearAllTaskTimers();
    releaseOwnership(ownedStore);
    ownedStore = null;
    tasks = new Map();
    currentSessionId = identity;
    currentSessionFile = sessionTranscriptPath(ctx);
    const acquired = acquireOwnership(identity);
    if (!acquired.ok) {
      ownershipState = acquired.code;
      return;
    }
    ownedStore = acquired.store;
    const loaded = loadOwnedSnapshot(acquired.store);
    if (!loaded.ok) {
      // Fail closed: an unreadable/invalid snapshot pauses automation.
      releaseOwnership(acquired.store);
      ownedStore = null;
      ownershipState = loaded.code === "store_invalid" ? "store_invalid" : "store_unreadable";
      return;
    }
    ownershipState = "active";
    tasks = new Map();
    for (const task of loaded.tasks) tasks.set(task.id, task);
    armCurrentSessionTasks(false); // Bound checks need their restored request and interruption state first.
  };

  /**
   * Persist one provenance record, best-effort.
   *
   * Absent `appendEntry` is not an error: provenance is CORROBORATION, so a host
   * that cannot persist it simply restores nothing on reload, which can only
   * make a later WAIT unverified. Nothing here persists liveness or a permit.
   */
  const persistProvenance = (record: ProvenanceRecord) => {
    if (typeof api.appendEntry !== "function") return;
    try {
      api.appendEntry(PROVENANCE_CUSTOM_TYPE, { version: 2, ...record });
      // R6-6: also record the request generation alongside the record, so the
      // durable marker is never absent when a record exists. Without this a
      // record written in a session that had not yet crossed a boundary would
      // have no generation marker to compare against, and the gate would have to
      // fall back to admitting it - reopening R6-6 for exactly that record.
      // CORR10/NEW-1: the marker is stamped with the counter DOMAIN that produced
      // it, so a later process's restoration never reads a foreign counter as its
      // own latest generation.
      // CORR12/NEW-1: the marker carries the registration LINEAGE token, so
      // restoration can bind the record to the registration that wrote it.
      api.appendEntry(REQUEST_GENERATION_CUSTOM_TYPE, { version: 1, generation: record.requestEpoch, domain: currentRuntimeInstanceId(), lineage: record.lineage });
    } catch {
      // best-effort only: an unwritable store loses corroboration, not safety.
    }
  };

  // The request epoch is a LOCAL MONOTONIC COUNTER, not a value derived from a
  // session path: `status.json.sessionId` is a file path while `ctx.sessionId`
  // is a bare UUID, so deriving an epoch from either would make the two compare
  // unequal. The counter increments on every ledger clear, which IS the request
  // boundary, and each observed run records the counter value current when it
  // was witnessed. A run stamped with an older epoch can never underwrite a
  // question in the current one.
  let observationEpoch = 0;

  /**
   * Persist the CURRENT request generation so a reload can tell which request
   * was in progress. Best-effort, like provenance: an unwritable store simply
   * restores nothing, which can only make a later WAIT unverified.
   */
  const persistRequestGeneration = (generation: number) => {
    if (typeof api.appendEntry !== "function") return;
    try {
      // CORR10/NEW-1: the domain records WHICH counter domain this generation
      // belongs to, so restoration only compares generations from a compatible
      // domain (see `latestPersistedGeneration`).
      // CORR12/NEW-1: the lineage records WHICH registration wrote the marker,
      // so a superseded registration's numerically equal epoch is excluded.
      api.appendEntry(REQUEST_GENERATION_CUSTOM_TYPE, { version: 1, generation, domain: currentRuntimeInstanceId(), lineage: lineageToken });
    } catch {
      // best-effort only
    }
  };
  // A pin belongs to one delivered request, not to the session as a whole. Only
  // the command arms enrollment; input text and model-authored messages cannot.
  let pin: GatePin | undefined;
  let enrollment: { session: string; config: Record<string, unknown> } | undefined;
  const armTokens = new WeakMap<object, NonNullable<typeof enrollment>>();
  let startingArm: typeof enrollment;
  let objective: Intake | undefined;
  type Slash = Pick<Intake, "objective" | "repo" | "route" | "session"> & { text: string; images: unknown[] };
  let submitted: Slash | undefined, startingSlash: Slash | undefined;
  let inputFence = 0;
  // A first /xdev may precede Pi's first journal flush. Bind its delivered
  // turn to the branch entry before allowing preparation or cold restoration.
  const intakeInputSaved = (i: Intake, branch: unknown[]) => {
    // The first binding precedes the human message; a later ordinary-route decision does not.
    const at = branch.findIndex(raw => {
      const e = asRecord(raw), d = asRecord(e?.data);
      return e?.type === "custom" && e.customType === INTAKE_ENTRY && (d?.route === "intake" || (d?.route === "ordinary" && i.route === "ordinary")) &&
        d.session === i.session && d.request === i.request && d.run === i.run && d.repo === i.repo && d.objective === i.objective;
    });
    if (at < 0) return false;
    const words = deliveredUserText(branch.slice(at + 1).find(raw => asRecord(asRecord(raw)?.message)?.role === "user"));
    return typeof words === "string" && /^\/xdev\s/.test(words) && words.slice(6) === i.objective;
  };
  let queuedGateBoundary = false;
  let gateDraft = false;
  let checkRegistered = false;
  let transportFault = "";
  type Transport = { call: string; role: string; runId: string | null; dir?: string; cwd?: string; admitted?: boolean; witness?: string };
  const transport = new Map<string, Transport>();
  const rootSession = (ctx: SupervisorContext | undefined) => isTui(ctx) && !process.env.PI_SUBAGENT_CHILD &&
    !process.env.PI_SUBAGENT_PARENT_SESSION && !!ctx && isAbsolute(sessionTranscriptPath(ctx));
  const boundPin = (ctx: SupervisorContext | undefined) => pin && rootSession(ctx) && pin.session === sessionTranscriptPath(ctx) &&
    pin.request === wakeRequest() ? pin : undefined;
  const declareCheck = (enabled: boolean) => {
    if (enabled && !checkRegistered) registerCheck();
    if (!checkRegistered) return;
    const tools = api.getActiveTools?.();
    if (tools && tools.includes("xdev_check") !== enabled) api.setActiveTools?.(enabled ? [...tools, "xdev_check"] : tools.filter(t => t !== "xdev_check"));
  };
  const mountPin = (next?: GatePin) => {
    if (pin) setActiveGate(pin.session, null);
    pin = next;
    transport.clear();
    queuedGateBoundary = false;
    transportFault = "";
    gateDraft = false;
    if (pin) setActiveGate(pin.session, pin);
    declareCheck(!!pin);
  };
  const saveTransport = (row: Transport) => {
    if (!pin) return;
    if (transport.get(row.call)?.runId && transport.get(row.call)?.runId !== row.runId) {
      transportFault = "conflicting native launch receipts";
    }
    transport.set(row.call, row);
    try { api.appendEntry!(GATE_TRANSPORT, { run: pin.run, ...row, fault: transportFault }); }
    catch { transportFault = "could not persist native launch receipt"; }
  };
  const readOnlyRole = (role: unknown) => role === "oracle" || role === "planner" || role === "oracle-delivery";
  const privateStart = (event: Record<string, unknown>) => {
    if (!pin || event.sessionId !== pin.session) return;
    const role = event.agent, runId = event.id ?? event.runId;
    if (typeof role !== "string" || typeof runId !== "string" || !runId || (readOnlyRole(role) && role !== "oracle-delivery")) return;
    const call = typeof event.toolCallId === "string" ? event.toolCallId : `unbound:${runId}`;
    const prior = transport.get(call);
    if (prior && prior.role !== role) transportFault = "native launch role mismatch";
    saveTransport({ ...prior, call, role, runId, dir: isAbsolutePath(event.asyncDir) ? event.asyncDir : undefined,
      cwd: event.mode === "single" && !event.parentWorkflowRunId && isAbsolutePath(event.cwd) ? event.cwd : undefined });
  };
  // pi-subagents 0.90 runs ordinary Pi children *inside* its detached runner.
  // An exact, explicit empty set for step 0 is proof; a missing writer list is not.
  const writerSetClosed = (dir: string, runId: string, proof: Record<string, unknown>) => {
    const candidate = readJsonArtifact(join(dir, "process-terminal-candidate.json"), readFile);
    if (candidate?.version !== 1 || candidate.runId !== runId || candidate.runnerProcessInstanceId !== proof.runnerProcessInstanceId) return false;
    const expected = asRecord(candidate.expectedWriters), writers = asRecord(candidate.writers);
    const count = expected?.["0"], recorded = writers?.["0"], instances = proof.instances;
    if (!expected || Object.keys(expected).length !== 1 || !writers || Object.keys(writers).length !== 1 ||
        !Array.isArray(recorded) || count !== recorded.length || !Array.isArray(instances) || instances.length !== recorded.length + 1) return false;
    const runner = instances.filter(i => i?.kind === "runner");
    if (runner.length !== 1 || runner[0].processInstanceId !== proof.runnerProcessInstanceId || !Number.isFinite(runner[0].closeObservedAt)) return false;
    const exited = instances.filter(i => i?.kind === "pi-writer" && i.processTree?.state === "observed" && Number.isFinite(i.closeObservedAt));
    return exited.length === recorded.length && new Set(exited.map(i => i.processInstanceId)).size === recorded.length &&
      new Set(recorded.map(w => w?.processInstanceId)).size === recorded.length &&
      recorded.every(w => w?.kind === "pi-writer" && typeof w.processInstanceId === "string" && exited.some(i => i.processInstanceId === w.processInstanceId && i.closeObservedAt === w.closeObservedAt));
  };
  const gateRows = (repo: string, accept = false) => {
    if (transportFault) throw Error(transportFault);
    return [...transport.values()].filter(row => !readOnlyRole(row.role)).map(row => {
      const waiting = { id: row.call, generation: observationEpoch, runId: row.runId, status: "unknown", integration: "pending" };
      if (!row.admitted || row.role !== "worker" || row.cwd !== repo || !row.runId || !row.dir || !pin) return { row: waiting };
      const run = { runId: row.runId, asyncDir: row.dir, sessionUuid: sessionUuid(pin.session) };
      const handback = readObservedRunEvidence(run, readFile, undefined, "worker");
      const proof = readJsonArtifact(join(row.dir, "process-terminal.json"), readFile);
      const status = readJsonArtifact(join(row.dir, "status.json"), readFile);
      if (!handback.result || proof?.version !== 1 || proof.state !== "observed" || proof.runId !== row.runId ||
          typeof proof.runnerProcessInstanceId !== "string" || !proof.runnerProcessInstanceId || !Number.isFinite(proof.observedAt) ||
          status?.sessionId !== pin.session || status.toolCallId !== row.call || asRecord(status.processTerminal)?.runnerProcessInstanceId !== proof.runnerProcessInstanceId ||
          !writerSetClosed(row.dir, row.runId, proof)) return { row: waiting };
      const witness = createHash("sha256").update(JSON.stringify([row.runId, proof.runnerProcessInstanceId, handback.result])).digest("hex");
      return { row: { ...waiting, status: "completed", integration: accept || witness === row.witness ? "integrated" : "pending" }, witness };
    }).sort((a, b) => a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0);
  };
  function registerCheck() {
    const kind = Symbol.for("TypeBox.Kind");
    api.registerTool!({ name: "xdev_check", exposure: "model-only", defaultActive: false,
      description: "After integrating and inspecting all Worker handbacks in the sealed repository, acknowledge that integration and run its approved check by ID.",
      parameters: { [kind]: "Object", type: "object", additionalProperties: false, required: ["checkId"], properties: { checkId: { [kind]: "String", type: "string" } } },
      execute: async (_id, args, signal, _update, ctx) => {
        const bound = boundPin(ctx), id = asRecord(args)?.checkId, fence = inputFence;
        if (!bound || typeof id !== "string" || userStopLatched || wakeRequestClosed() || hasPendingMessages(ctx!)) return toolError("not_enrolled", "No active enrolled root request.");
        try {
          const gate = openGate(bound, env.xdevRoot);
          const rows = gateRows(gate.goal.repo, true);
          if (rows.some(r => r.row.integration !== "integrated")) throw Error("An outstanding or uncertain writer lacks a completed native handback and process-terminal proof.");
          const result = await gate.check(id, signal, rows.map(r => r.row));
          if (pin !== bound || boundPin(ctx) !== bound || fence !== inputFence || signal?.aborted) throw Error("The approved request changed during its check.");
          for (const { row, witness } of rows) if (witness) saveTransport({ ...transport.get(row.id)!, witness });
          return { content: [{ type: "text", text: result }], details: { checkId: id } };
        } catch (error) { return toolError("check_held", String(error)); }
      } });
    checkRegistered = true;
  }
  let prepareRegistered = false, preparing = false;
  let previousTools: string[] | undefined;
  const declarePrepare = (on: boolean) => {
    if (on && !prepareRegistered) {
      api.registerTool!({ name: "xdev_prepare", exposure: "model-only", defaultActive: false, parameters: prepareSchema,
        description: "Resolve this /xdev intake once. For sealed supply criterion, paths, test (existing relative *.test.js/*.spec.mjs etc., npm-test, or cargo-test), and expect. Verify test coverage, all material inputs, permissions and disclosure first. For ordinary supply just route and reason; never narrow the request to fit a gate.",
        execute: async (_id, args, signal, _update, ctx) => {
          const i = objective, fence = inputFence;
          const current = () => i && objective === i && rootSession(ctx) && sessionTranscriptPath(ctx) === i.session && i.request === wakeRequest() &&
            !pin && !userStopLatched && !wakeRequestClosed() && !compacting && !hasPendingMessages(ctx!) && fence === inputFence && !signal?.aborted;
          if (!current() || i?.route !== "intake" || preparing) return toolError("not_in_intake", "No current /xdev intake to prepare.");
          preparing = true;
          try {
            if (!statSync(i.session, { throwIfNoEntry: false })?.isFile() || !intakeInputSaved(i, ctx!.sessionManager!.getBranch!()))
              throw Error("Original /xdev request is not persisted on this branch");
            verifyWorkspace(i);
            previousWritersClosed(ctx!);
            const { ordinary, goal } = intakeDecision(i, asRecord(args) ?? {});
            if (ordinary) {
              finishView(i, ordinary);
              const next: Intake = { ...i, route: "ordinary" };
              api.appendEntry!(INTAKE_ENTRY, next); objective = next; declarePrepare(false);
            } else {
              const next = await enrollGate(goal, { session: i.session, request: i.request }, env.xdevRoot);
              if (!current()) throw Error("Intake was superseded; no enrollment was mounted");
              api.appendEntry!(GATE_ENTRY, next); objective = undefined; declarePrepare(false); mountPin(next);
              // The committed pin, not a secondary checkout write, decides whether enrollment succeeded.
              try { finishView(i, goal!); } catch (error) { ctx!.ui?.notify(`Sealed, but could not update the readable contract: ${String(error)}`, "warning"); }
            }
            return { content: [{ type: "text", text: ordinary ? `Continue ordinary xdev using ${tracker(i.repo, i.objective)}. No sealed gate.` : "Sealed. Integrate the work, then run xdev_check(T1)." }], details: { run: i.run } };
          } catch (e) { return toolError("intake_held", String(e)); }
          finally { preparing = false; }
        } });
      prepareRegistered = true;
    }
    if (on && !previousTools) {
      previousTools = api.getActiveTools!().filter(n => n !== "xdev_prepare" && n !== "xdev_check");
      api.setActiveTools!(intakeReads);
    } else if (!on && previousTools) {
      api.setActiveTools!(previousTools); previousTools = undefined;
    }
  };
  const commandRoot = (ctx: SupervisorContext, fresh = false) => {
    if (!rootSession(ctx) || !isIdle(ctx) || hasPendingMessages(ctx) || compacting ||
        !api.appendEntry || !api.setActiveTools || !api.getActiveTools || !api.registerTool || !ctx.sessionManager?.getBranch ||
        (!fresh && !statSync(sessionTranscriptPath(ctx), { throwIfNoEntry: false })?.isFile())) throw Error("xdev requires an idle, saved root TUI session.");
  };
  const previousWritersClosed = (ctx: SupervisorContext, recovering?: string) => {
    for (const r of restoreProvenance(ctx.sessionManager!.getBranch!()).values()) {
      if (r.sessionUuid !== sessionUuid(sessionTranscriptPath(ctx))) continue;
      // Even read-only children cannot carry a pending decision across processes.
      if (readOnlyRole(r.agent) && (r.terminal || recovering !== `${r.lineage}:${r.requestEpoch}`)) continue;
      const proof = r.asyncDir && readJsonArtifact(join(r.asyncDir, "process-terminal.json"), readFile);
      if (!proof || proof.runId !== r.runId || proof.state !== "observed") throw Error("A previous writer or child has no native process-terminal proof. Enroll only after it is reconciled.");
    }
  };
  const resumeObjective = (ctx: SupervisorContext) => {
    if (userStopLatched || wakeRequestClosed() || pendingRecovery) throw Error("This request is interrupted, closed, or already waking.");
    if (!sendRecovery(undefined, ctx, "Resume the bound xdev objective. Reconcile its tracker and current receipts before acting.", "idle")) throw Error("Could not submit the bound continuation.");
  };
  api.registerCommand?.("xdev-enroll", { description: "Arm the next exact human request from an absolute sealed-objective JSON file.", handler: async (args, ctx) => {
    commandRoot(ctx);
    enrollment = undefined;
    if ((objective && !wakeRequestClosed()) || (pin && openGate(pin, env.xdevRoot).state.outcome !== "delivered")) throw Error("A request is already enrolled; enrollment cannot replace its goal.");
    if (!isAbsolute(args.trim())) throw Error("Use /xdev-enroll <absolute-contract.json>.");
    const config = asRecord(JSON.parse(readFileSync(args.trim(), "utf8")));
    if (!config || typeof config.request !== "string" || !config.request.trim()) throw Error("The contract needs the verbatim user request.");
    previousWritersClosed(ctx);
    enrollment = { session: sessionTranscriptPath(ctx), config: { v: 1, run: randomUUID(), ...config } };
    ctx.ui?.notify("Armed for one turn. Submit the verbatim contract request without attachments.", "info");
  } });
  api.registerCommand?.("xdev-resume", { description: "Continue the bound objective in its original saved session.", handler: async (args, ctx) => {
    commandRoot(ctx);
    const bound = boundPin(ctx);
    if (args.trim() || (!bound && !objective)) throw Error("No bound xdev request to resume on this branch.");
    if (bound && openGate(bound, env.xdevRoot).state.outcome === "delivered") { ctx.ui?.notify("Already delivered; nothing was submitted.", "info"); return; }
    if (!bound && objective) verifyWorkspace(objective);
    resumeObjective(ctx);
  } });

  /** Wipe the observed-run ledger and open a new request epoch. */
  const clearObservedRuns = (delivered = false) => {
    streamRequestOpen = delivered;
    objective = undefined;
    declarePrepare(false);
    if (pin) mountPin();
    clearChildWakeState();
    observedRuns = new Map();
    provenance = new Map();
    currentOwnerRuns = new Set();
    observationEpoch += 1;
    // R6-6: record the new generation durably, so a reload during THIS request
    // knows the request in progress and does not mistake an older request's
    // provenance for the current one.
    persistRequestGeneration(observationEpoch);
    if (userStopLatched) persistInterruption(); // A new generation is not necessarily a human resumption.
  };

  /**
   * R6-5/R7-1: can a witnessed async START produce an INDEPENDENT completion
   * wake to THIS parent?
   *
   * The real `subagent:async-started` payload (`types.d.ts:1604-1638`, emitted
   * at `runs/background/async-execution.js:1409,1986` and
   * `runs/foreground/subagent-executor.js:5148`) carries `completionOwnerId`
   * and, conditionally, `parentWorkflowRunId`.
   *
   * TWO shapes fail to deliver an independent wake:
   *
   *  1. A workflow-AWAITED async child publishes its result to a WORKFLOW-OWNED
   *     path (`async-execution.js:1865-1867`) and its completion carries
   *     `triggerTurn: false` + `awaitedByWorkflow: true`
   *     (`subagent-executor.js:2914-2935`), which the notifier explicitly SKIPS
   *     (`notify.js:725-728`).
   *
   *  2. R7-1: a workflow ROOT. This was the missed case. A workflow root emits
   *     `mode: "workflow"`, `agent: "workflow"`
   *     (`subagent-executor.js:5148-5160`) with NEITHER `parentWorkflowRunId` NOR
   *     `scheduleOrigin`. A QUIET SCHEDULED root has the IDENTICAL START shape,
   *     but `scheduledCompletionTriggersTurn` (`notify.js:226-227`) forces
   *     `triggerTurn: false` for a quiet schedule's successful completion, so no
   *     turn is ever requested. Keying only on `parentWorkflowRunId` therefore
   *     let a wake-incapable root earn SILENT verified waiting.
   *
   * HONEST LIMIT (fail-closed, deliberately OVER-REJECTING): NO emitted
   * workflow-root START field distinguishes a quiet scheduled root from an
   * ordinary one - the quiet flag lives in LAUNCH params
   * (`scheduled-runs.js:481-489`) and is never echoed on the START event. This
   * extension therefore CANNOT positively establish delivery for a workflow
   * root, so it fails CLOSED: every `mode: "workflow"` root is treated as
   * delivery-UNPROVEN and can never corroborate a WAIT.
   *
   * This deliberately over-rejects ORDINARY workflow roots that could in fact
   * wake. That is a KNOWN, DISCLOSED cost, chosen because the failure mode is
   * asymmetric: a false rejection only makes a WAIT unverified (the agent
   * announces instead of sitting silently), whereas a false acceptance lets the
   * agent wait forever on a wake that will never arrive - exactly the false
   * WAIT the user reported. This does NOT claim workflow roots are incapable of
   * waking; it records that their wake path is UNPROVEN at START. Lifting the
   * over-rejection requires positive exact-run delivery evidence (the real wake
   * policy and delivery owner), which completion-time evidence is too late to
   * provide for a PRIOR indefinite silence.
   *
   * Also accounted for as non-waking paths: recovery priming uses
   * `triggerTurn: false` explicitly, and successful incremental child notices
   * can be non-waking while their workflow remains running. (`parent-wake.js`'s
   * context-only notice is NOT a gap - it accompanies a real `sendUserMessage`
   * wake.) Note none of these can be distinguished FROM the START payload
   * either, which is why the conservative rule below is the safe one.
   */
  const deliveryCapableFromStart = (event: Record<string, unknown>): boolean => {
    const parentWorkflowRunId =
      typeof event.parentWorkflowRunId === "string" && event.parentWorkflowRunId.length > 0
        ? event.parentWorkflowRunId
        : "";
    // A child that names a parent workflow publishes to the workflow's path.
    if (parentWorkflowRunId.length > 0) return false;
    // R7-1: a workflow ROOT has no `parentWorkflowRunId` to key on, so it is
    // identified by its own mode. Its wake path is unproven (a quiet scheduled
    // root is indistinguishable here and never triggers a turn).
    if (event.mode === "workflow") return false;
    return true;
  };

  /**
   * Record one observed async START.
   *
   * Only events that name a run id AND an agent are recorded; everything else
   * (a malformed payload, a missing id) is ignored rather than guessed at. The
   * run's epoch is stamped with the ledger's current counter, which is the only
   * epoch this extension can honestly attribute the observation to.
   */
  const observeStart = (payload: unknown, source: "event" | "request" = "event") => {
    if (payload === null || typeof payload !== "object") return;
    const event = payload as Record<string, unknown>;
    if (source === "event") privateStart(event);
    const runId =
      typeof event.runId === "string" && event.runId.length > 0
        ? event.runId
        : typeof event.id === "string" && event.id.length > 0
          ? event.id
          : typeof event.childRunId === "string" && event.childRunId.length > 0
            ? event.childRunId
            : "";
    const agent = typeof event.agent === "string" ? event.agent : "";
    if (runId.length === 0 || agent.length === 0) return;

    const session =
      typeof event.sessionFile === "string" && event.sessionFile.length > 0
        ? event.sessionFile
        : typeof event.sessionId === "string"
          ? event.sessionId
          : ledgerSession;

    const prior = observedRuns.get(runId);
    const asyncDir =
      typeof event.asyncDir === "string" && event.asyncDir.length > 0 ? event.asyncDir : prior?.asyncDir ?? null;
    // R6-3: `terminal` is a TOMBSTONE taken from the LEDGER *or* the restored
    // PROVENANCE. A replayed/duplicate START after a reload finds an empty
    // ledger but populated provenance, so reading only the ledger would let it
    // clear a terminal marking that had already been established.
    const restoredPrior = provenance.get(runId);
    const alreadyTerminal = (prior?.terminal ?? false) || (restoredPrior?.terminal ?? false);
    // R6-5: delivery capability is decided ONCE, at START, from the real payload.
    // A run whose wake path cannot be established stays delivery-incapable even
    // if a later duplicate START omits the marker, so this is sticky-OR: it can
    // only ever go true->true, never true->false. Deliberately NOT defaulted to
    // `true` for an unknown prior: the fail-closed direction is `false`.
    const deliveryCapable = prior?.deliveryCapable ?? true;
    observedRuns.set(runId, {
      runId,
      agent,
      asyncDir,
      session,
      sessionUuid: sessionUuid(session),
      requestEpoch: observationEpoch,
      terminal: alreadyTerminal,
      deliveryCapable: deliveryCapable && deliveryCapableFromStart(event),
    });

    // Persist PROVENANCE for a witnessed START so a same-session reload can still
    // re-evaluate this run. Only provenance is written - never liveness, a timer,
    // or a permit. A run witnessed without a resolvable session uuid persists
    // nothing, because unbound provenance could never be accepted on reload.
    const uuid = sessionUuid(session);
    if (uuid.length > 0) {
      const record: ProvenanceRecord = {
        runId,
        agent,
        asyncDir,
        sessionUuid: uuid,
        requestEpoch: observationEpoch,
        // CORR12/NEW-1: stamp the witnessing registration's LINEAGE token, so
        // restoration can bind this record to the registration that wrote it
        // rather than to a numerically equal epoch in a superseded scope.
        lineage: lineageToken,
        // PG5: write through the process anchor so a reload persists the SAME id
        // it will later check against.
        runtimeInstanceId: currentRuntimeInstanceId(),
        terminal: alreadyTerminal,
        deliveryCapable: (restoredPrior?.deliveryCapable ?? true) && deliveryCapableFromStart(event),
      };
      provenance.set(runId, record);
      persistProvenance(record);
      noteChildActivity(runId);
    }
  };

  /**
   * Apply a `subagent.child-status` event to the observed-run ledger.
   *
   * PG4 - ONLY A GENUINELY TERMINAL STATUS RETIRES PROVENANCE. The topic carries
   * LIFECYCLE transitions, not just endings: the real tracker emits `"started"`,
   * `"stopping"`, and `"stopped"` (`async-job-tracker.js:278-295`). The previous
   * implementation treated every event on this topic as terminal, so a newly
   * STARTED chain step retired an otherwise live ROOT run's provenance. Fresh
   * live RPC evidence then failed `ownedHere` and a legitimate WAIT was rejected.
   *
   * `"stopping"` is also NOT terminal: the run is still winding down and its
   * completion has not been delivered, so it must keep its provenance until the
   * terminal transition actually arrives.
   *
   * Identity: a child event names BOTH the aggregate `runId` and the specific
   * `childRunId`. The CHILD id is preferred when present, so one child's end
   * cannot retire aggregate ownership while siblings are still active. The
   * aggregate id is used only when no child id is supplied.
   *
   * Never CREATES a run: an event for a run this extension did not witness start
   * is not evidence and must not enter the ledger.
   */
  const observeTerminal = (payload: unknown) => {
    if (payload === null || typeof payload !== "object") return;
    const event = payload as Record<string, unknown>;
    // A real transition can justify checking a previously unanswered RPC again;
    // only a root-scoped stop below can actually retire the run.
    if (event.status !== "started" && event.status !== "stopping" && event.status !== "stopped") return;
    if (typeof event.runId === "string") noteChildActivity(event.runId);
    if (event.status !== "stopped") return;

    const aggregateRunId = typeof event.runId === "string" && event.runId.length > 0 ? event.runId : "";
    const childRunId = typeof event.childRunId === "string" && event.childRunId.length > 0 ? event.childRunId : "";
    const childId = typeof event.childId === "string" && event.childId.length > 0 ? event.childId : "";

    // R6-4: an event that names a CHILD identity which is NOT the aggregate root
    // does not establish ROOT termination. A real runner emits `childId: "step:N"`
    // (or a `workflowKey`) and spreads `childRunId` only CONDITIONALLY
    // (`runs/background/subagent-runner.js:1950-1963`), emitting stopped child
    // events for individual steps (`:2006`) while siblings stay active. Falling
    // back to the aggregate id on a missing `childRunId` would retire a LIVE
    // root. So: a child-scoped event retires only the CHILD's own entry; the
    // aggregate root is retired only by an event that is genuinely about it.
    const childScoped =
      childRunId.length > 0
        ? childRunId
        : childId.length > 0 && childId !== aggregateRunId
          ? childId
          : "";
    const runId = childScoped.length > 0 ? childScoped : aggregateRunId;
    if (runId.length === 0) return;

    // R6-3: do NOT require an `observedRuns` row. After a reload the ledger is
    // empty while PROVENANCE is restored, so bailing here would silently discard
    // every terminal observation that arrives post-reload. The provenance record
    // is the authority for whether this run was witnessed by this session.
    const record = provenance.get(runId);
    const prior = observedRuns.get(runId);
    if (record === undefined && prior === undefined) return;

    // Mark the ledger tombstone when the run is known to it.
    if (prior !== undefined) {
      observedRuns.set(runId, {
        ...prior,
        terminal: true,
        asyncDir: typeof event.asyncDir === "string" && event.asyncDir.length > 0 ? event.asyncDir : prior.asyncDir,
      });
    }
    // AC-F2-2: a terminal run must never corroborate a WAIT again. Mark the
    // record TERMINAL rather than deleting it, so the rejection is grounded in
    // POSITIVE evidence ("we watched it finish") instead of the weaker "unknown
    // run" that a deletion would leave behind. The persisted record is updated
    // too, so the same conclusion survives a reload.
    if (record !== undefined) {
      const retired: ProvenanceRecord = { ...record, terminal: true };
      provenance.set(runId, retired);
      persistProvenance(retired);
    }

    // R6-2: terminal evidence must REVOKE an already-verified WAIT, not merely
    // annotate the ledger. A verified WAIT has a live recheck whose test is RPC
    // liveness only; without this the run could stop, the bridge could still
    // report an active owner, and silent waiting would persist on evidence this
    // extension has just contradicted. `retireVerifiedWaitFor` retires the cached
    // owner and cancels the recheck when it names this run.
    retireVerifiedWaitFor(runId);
  };

  /** The active parent session path, for events that carry no identity. */
  let ledgerSession = "";

  /**
   * Register the two SETTLED observation topics ONCE per registration.
   *
   * A missing `on`, an unsupported topic, or a throwing subscriber leaves the
   * ledger incomplete. A missing START can never corroborate a wake; missing
   * terminal observations are covered by rechecking the exact run via RPC.
   */
  const observeRunEvents = () => {
    const bus = api.events;
    if (bus === undefined || typeof bus.on !== "function") return;
    for (const topic of [OBSERVED_RUN_START_TOPIC, OBSERVED_RUN_TERMINAL_TOPIC]) {
      try {
        bus.on(topic, (event: unknown) => {
          if (topic === OBSERVED_RUN_START_TOPIC) observeStart(event);
          else observeTerminal(event);
        });
      } catch {
        // A bus that refuses this topic cannot attest the corresponding transition.
      }
    }
  };

  /**
   * True only when the host reports an idle agent; unknown means not idle.
   *
   * This is the main agent's idleness only. Child wake ownership is proven
   * separately through the correlated status RPC.
   */
  const isIdle = (ctx: SupervisorContext): boolean => {
    try {
      return ctx?.isIdle?.() === true;
    } catch {
      return false;
    }
  };

  const hasPendingMessages = (ctx: SupervisorContext): boolean => {
    try {
      return ctx.hasPendingMessages?.() === true;
    } catch {
      return false; // No affirmative queue evidence.
    }
  };

  /**
   * Play the notification sound, best-effort, on macOS only.
   *
   * A notification the user cannot hear is the failure this exists to fix, but
   * audio is never allowed to become the thing that can break notification: it
   * cannot throw, cannot be awaited, cannot print, and cannot retry. Playback is
   * dispatched and forgotten exactly like the pane flag, and it does NOT depend
   * on Zellij, a pane id, or successful stdout delivery - the sound must fire in
   * any TUI session, paned or not.
   *
   * Guarded by `process.platform` because `afplay` is macOS-only; on any other
   * platform this is a no-op rather than a spawn that fails every settle. A
   * `fulfilled` result with a nonzero `code` is ignored: the attempt is already
   * made, and one failed playback must not become a retry storm.
   */
  const playNotificationSound = () => {
    if (process.platform !== "darwin") return;
    const exec = api.exec;
    if (typeof exec !== "function") return;
    try {
      void Promise.resolve(exec(AFPLAY_PATH, [NOTIFICATION_SOUND])).catch(() => {
        // best-effort only: a rejected spawn must not surface
      });
    } catch {
      // best-effort only: a synchronously throwing exec must not escape
    }
  };

  /**
   * Emit the OSC notification, then flag the pane when a pane id is known.
   *
   * `why` selects the distinct transport so an unattended run reports the right
   * cause: an unverified WAIT is a claim that did not hold, an unverified
   * escalation attempted a user contact that failed, malformed markers receive a
   * static protocol hint, and other stops retain the generic notice. There is no
   * budget-exhaustion transport: continuation is intent, not an allowance, so no
   * stop can be attributed to a spent counter.
   *
   * `problem` narrows only the `attention` case. The verification causes keep
   * precedence, and the notice text is a STATIC constant chosen by key - never
   * the message or payload - so no model-authored bytes reach the OSC escape
   * sequence.
   */
  const notify = (
    event: unknown,
    why: "attention" | "unverified-wait" | "unverified-escalation" = "attention",
    problem?: DeclaredMarker["problem"],
  ) => {
    if (notified) return;
    notified = true;

    try {
      process.stdout.write(
        why === "attention" && problem !== undefined
          ? `\x1b]777;notify;Pi;${MARKER_PROBLEM_NOTICE[problem]}\x07`
          : why === "unverified-wait"
            ? OSC_NOTIFY_UNVERIFIED_WAIT
            : why === "unverified-escalation"
              ? OSC_NOTIFY_UNVERIFIED_ESCALATION
              : OSC_NOTIFY,
      );
    } catch {
      // best-effort only
    }

    // BEFORE the pane check below: the sound must fire in any TUI session, not
    // only inside Zellij, so it must not sit behind the empty-pane `return`.
    playNotificationSound();

    const paneId = extractPaneId(event, env);
    if (paneId.length === 0) return;
    const exec = api.exec;
    if (typeof exec !== "function") return;
    try {
      void Promise.resolve(
        exec("zellij", ["pipe", "--name", `zellij-attention::waiting::${paneId}`]),
      ).catch(() => {
        // best-effort only
      });
    } catch {
      // best-effort only
    }
  };

  // --- Idle auto-continue (SIMPLE poll-and-nudge) --------------------------

  const persistInterruption = () => {
    try {
      api.appendEntry?.(INTERRUPTED_REQUEST, { session: currentSessionId, request: wakeRequest() });
    } catch { /* The live latch still applies if the host cannot persist the interruption. */ }
  };
  // Pi's compact() aborts the active run *before* session_before_compact. The
  // installed pi-subagents bridge records that call synchronously, keyed by the
  // exact session manager. Read its fact without consuming the bridge's signal.
  const isCompactionAbort = (ctx: SupervisorContext) => {
    const captures = Reflect.get(globalThis, Symbol.for("pi-subagents.compaction-interruption.v1"));
    return ctx.sessionManager !== undefined && captures instanceof WeakMap && captures.get(ctx.sessionManager)?.interrupted === true;
  };
  /** An abort with no compaction evidence is a stop; a raw keypress never is. */
  const latchUserStop = () => {
    forgetInputs(); // A second abort also supersedes inputs submitted before it.
    if (userStopLatched) return;
    retireStream("stopped");
    userStopLatched = true;
    persistInterruption();
    cancelWaitVerification();
  };

  /**
   * Restore the idle-nudge cooldown from the branch's durable entry, best-effort.
   *
   * Only a same-session reload resumes the cooldown; a `startup`/`new`/`fork`
   * opens a different scope and inherits nothing. A missing/malformed entry or a
   * throwing reader simply permits a nudge - it never blocks one.
   */
  const restoreIdleNudgeCooldown = (ctx: SupervisorContext) => {
    const entries = readSessionEntries(ctx?.sessionManager);
    let latest = 0;
    let session = "";
    for (const raw of entries) {
      if (raw === null || typeof raw !== "object") continue;
      const entry = raw as { type?: unknown; customType?: unknown; data?: unknown };
      if (entry.type !== "custom" || entry.customType !== IDLE_NUDGE_CUSTOM_TYPE) continue;
      const data = entry.data as { sessionId?: unknown; nudgedAt?: unknown } | null;
      const at = data?.nudgedAt;
      if (typeof at !== "number" || !Number.isFinite(at)) continue;
      if (at >= latest) {
        latest = at;
        session = typeof data?.sessionId === "string" ? data.sessionId : "";
      }
    }
    if (session.length > 0) {
      idleNudgeSession = session;
      lastIdleNudgeAt = latest;
    }
  };

  type ChildAsk = { runId: string; id: string; check: boolean };
  const childRequestPrompt = ({ id, check }: ChildAsk) => check
    ? `The reply to child request ${JSON.stringify(id)} failed. Check subagent_status({}) once; use subagent_reply only for a still-pending request for this objective. Do not relaunch or infer permission.`
    : `A child has an unanswered blocking supervisor request. Reply with subagent_reply({ replyTo: ${JSON.stringify(id)}, message }). Give only permitted facts or an in-scope decision; otherwise ask the same child to return partial work and name its blocker. Do not wait, relaunch, or infer permission.`;

  /** Bind a native foreground launch or exact reply attempt to the request that issued it. */
  const observeChildCall = (raw: unknown) => {
    const call = asRecord(raw), args = asRecord(call?.args);
    if (typeof call?.toolCallId !== "string" || !args) return;
    if (pin && call.toolName === "subagent" && args.action === undefined && !readOnlyRole(args.agent) && !transport.has(call.toolCallId)) {
      saveTransport({ call: call.toolCallId, role: typeof args.agent === "string" ? args.agent : "unknown", runId: null, admitted: true });
    }
    if (call.toolName === "subagent" && args.action === undefined) foregroundLaunchCalls.add(call.toolCallId);
    if ((call.toolName === "subagent_reply" || (call.toolName === "subagent_supervisor" && args.action === "reply")) &&
        typeof args.replyTo === "string") replyCalls.set(call.toolCallId, args.replyTo);
  };

  /** The marker precedes work in this generation. Duplicate markers written on START do not reset it. */
  const restoreRequestDeliveries = (entries: unknown[]) => {
    let current = false, delivered = false;
    const messages: unknown[] = [];
    for (const raw of entries) {
      const entry = asRecord(raw);
      if (entry?.type === "custom" && entry.customType === REQUEST_GENERATION_CUSTOM_TYPE) {
        const data = asRecord(entry.data);
        current = data?.domain === currentRuntimeInstanceId() && data.lineage === lineageToken && data.generation === observationEpoch;
      }
      const msg = asRecord(entry?.message);
      if (current && entry?.type === "message" && msg?.role === "assistant" && Array.isArray(msg.content)) {
        for (const item of msg.content) {
          const call = asRecord(item);
          if (call?.type === "toolCall") observeChildCall({ toolName: call.name, toolCallId: call.id, args: call.arguments });
        }
      }
      if (!current) continue;
      if ((entry?.type === "message" && msg?.role === "user") || (entry?.type === "custom_message" &&
        entry.customType === DISPATCH && asRecord(entry.details)?.session === currentSessionFile)) delivered = true;
      messages.push(raw);
    }
    // A foreground ask may precede its launch tool result. Bind the results first,
    // then replay native asks, list snapshots and exact replies in their original order.
    for (const raw of messages) bindForegroundResult(asRecord(asRecord(raw)?.message));
    for (const raw of messages) observeChildDelivery(raw, false, true);
    return current && delivered;
  };

  const bindForegroundResult = (message: Record<string, unknown> | undefined) => {
    if (message?.role !== "toolResult" || message.toolName !== "subagent" || typeof message.toolCallId !== "string" ||
        !foregroundLaunchCalls.delete(message.toolCallId) || message.isError !== false) return;
    const details = asRecord(message.details);
    if (typeof details?.runId === "string" && Array.isArray(details.results) && details.results.some(row => asRecord(row)?.detached === true)) {
      foregroundChildren.add(details.runId);
    }
  };

  const childBoundHere = (runId: string) => {
    if (foregroundChildren.has(runId)) return true;
    const run = provenance.get(runId);
    return run !== undefined && run.requestEpoch === observationEpoch && run.sessionUuid === sessionUuid(currentSessionId);
  };

  const currentAskState = (runId: string, id: string) => {
    if (userStopLatched || wakeRequestClosed() || !childBoundHere(runId) || provenance.get(runId)?.terminal ||
        unavailableChildWakes.get(runId) === "delivered" || unavailableChildWakes.get(runId) === "retired") return;
    return childRequests.get(runId)?.get(id);
  };

  /** The notifier keeps previews only in content. Never pass a whole mixed batch or guess a preview boundary. */
  const currentCompletion = (msg: Record<string, unknown>) => {
    const runs = asRecord(msg.details)?.runs;
    if (userStopLatched || wakeRequestClosed() || !Array.isArray(runs)) return;
    const current = runs.filter(r => typeof r?.runId === "string" && childBoundHere(r.runId));
    if (!current.length) return;
    if (current.length === runs.length) return msg;
    // pi-subagents 0.90 formatGroupedCompletion: numbered headers in details.runs order.
    // A preview can quote a header. Unless *all* separators are unique and ordered,
    // give only the owned IDs so the parent can retrieve their results without resubmission.
    const text = typeof msg.content === "string" ? msg.content : "";
    const lines = text.split("\n");
    const starts = runs.map((r, i) => {
      if (typeof r?.agent !== "string") return -1;
      const origin = r.scheduleOrigin;
      const header = `${i + 1}. ${r.agent}${r.taskInfo ?? ""}${origin ? ` — scheduled run from ${origin.name ?? origin.id} (schedule ${origin.id})` : ""}`;
      const start = lines.indexOf(header);
      return start === lines.lastIndexOf(header) ? start : -1;
    });
    const split = lines[0].startsWith(`Background tasks completed (${runs.length}): `) && starts[0] === 2 &&
      starts.every((start, i) => start >= 2 && (i === 0 || start > starts[i - 1]));
    const content = split ? runs.flatMap((r, i) => current.includes(r) ? [lines.slice(starts[i], starts[i + 1]).join("\n").trimEnd()] : []).join("\n\n")
      : `Completion received. Retrieve the existing results for these runs without relaunching: ${current.map(r => r.runId).join(", ")}.`;
    return { ...msg, content, details: { runs: current } };
  };

  /** Read native receipts from live messages, compacted branch entries or projected messages.
   * Replaying a notice cannot undo an exact reply. No prose or attempted tool call is a receipt. */
  const observeChildDelivery = (raw: unknown, live = false, restoring = false): boolean => {
    const entry = asRecord(raw);
    const message = entry?.type === "message" ? asRecord(entry.message) : entry;
    if (!message) return false;
    if (live && pendingRecovery && currentBoundWake(message)?.ticket === pendingRecovery.ticket) return true;
    const details = asRecord(message.details);
    const customMessage = message.role === "custom" || message.type === "custom_message";
    const tool = message.role === "toolResult" ? message.toolName : undefined;
    const callId = message.toolCallId;
    if (live) bindForegroundResult(message);
    const bound = (runId: string) => foregroundChildren.has(runId) || provenance.has(runId);
    if ((tool === "subagent_reply" || tool === "subagent_supervisor") && (live || restoring)) {
      const attempted = typeof callId === "string" ? replyCalls.get(callId) : undefined;
      if (typeof callId === "string") replyCalls.delete(callId);
      // 0.91 returns only a management envelope. Bind its success to the exact call,
      // never the response text or the absence of a question in subagent_status.
      if (tool === "subagent_reply" && attempted && message.isError === false && details?.mode === "management" && Array.isArray(details.results)) {
        for (const asks of childRequests.values()) if (asks.has(attempted)) {
          if (live && asks.get(attempted) !== "closed") newProjectFact();
          asks.set(attempted, "closed");
        }
        return true;
      }
      if (message.isError === true && attempted !== undefined) {
        // A refusal is neither a success nor proof of withdrawal. Ask for the native list, not an identical retry.
        for (const asks of childRequests.values()) if (asks.get(attempted) === "owed") asks.set(attempted, "check");
        return true;
      }
      if (tool === "subagent_supervisor" && message.isError === false && Array.isArray(details?.pending)) {
        // Native `pending`/`list` returns ALL requests in the parent session after pruning expired/withdrawn asks.
        const pending = details.pending.map(asRecord);
        if (!pending.every(row => typeof row?.runId === "string" && typeof row.id === "string" && typeof row.expectsReply === "boolean")) return false;
        for (const [runId, asks] of childRequests) for (const id of asks.keys()) {
          if (!pending.some(row => row?.runId === runId && row?.id === id && row?.expectsReply === true)) asks.set(id, "closed");
        }
        for (const row of pending) {
          if (!row || row.expectsReply !== true || typeof row.runId !== "string" || typeof row.id !== "string" || !bound(row.runId)) continue;
          let asks = childRequests.get(row.runId);
          if (!asks) childRequests.set(row.runId, asks = new Map());
          if (asks.get(row.id) !== "closed") asks.set(row.id, "owed");
        }
        return true;
      }
    }
    if (customMessage && message.customType === "subagent-notify") {
      if (!Array.isArray(details?.runs)) return false;
      let bound = false;
      for (const run of details.runs) {
        const id = asRecord(run)?.runId;
        if (typeof id !== "string" || !childBoundHere(id)) continue;
        if (live && unavailableChildWakes.get(id) !== "delivered") newProjectFact();
        unavailableChildWakes.set(id, "delivered");
        bound = true;
      }
      return bound;
    }
    const request = customMessage && message.customType === "subagent_supervisor_request" && details?.expectsReply === true;
    const journal = message.type === "custom" && message.customType === "subagent_supervisor_reply";
    const reply = message.role === "toolResult" && message.toolName === "subagent_supervisor" && message.isError === false;
    if (!request && !reply && !journal) return false;
    const data = journal ? asRecord(message.data) : details;
    const id = reply ? data?.replyTo : data?.requestId;
    const runId = data?.runId;
    if (typeof id !== "string" || !id || typeof runId !== "string" || !runId) return false;
    let requests = childRequests.get(runId);
    // Delivery to this session is not membership in this request. A foreground run
    // has no async START, but its exact launch result can attest its detached ID.
    if (!bound(runId)) return false;
    if (!requests) childRequests.set(runId, requests = new Map());
    if (live && reply && requests.has(id) && requests.get(id) !== "closed") newProjectFact();
    if (!request) requests.set(id, "closed");
    else if (!requests.has(id)) requests.set(id, "owed");
    return !request || currentAskState(runId, id) === "owed";
  };

  /** A live child waiting on its parent cannot own the parent's next turn. */
  const blockingChildRequest = (ctx: SupervisorContext): ChildAsk | undefined => {
    const uuid = sessionUuid(sessionIdentity(ctx));
    if (!uuid) return;
    let needsCheck: ChildAsk | undefined;
    for (const [runId, requests] of childRequests) {
      for (const id of requests.keys()) {
        const state = currentAskState(runId, id);
        if (state === "owed") return { runId, id, check: false };
        if (state === "check") needsCheck ??= { runId, id, check: true };
      }
    }
    return needsCheck;
  };

  /** A candidate for bounded verification, not proof that a child can wake us. */
  const pendingChildWake = (ctx: SupervisorContext): WakeProof | null => {
    const identity = sessionIdentity(ctx);
    for (const id of provenance.keys()) {
      // Exit can precede this boundary. A terminal record gets a bounded
      // delivery grace period, never current-owner verification.
      if (!unavailableChildWakes.has(id) && provenanceBelongsToSession(provenance, id, identity, true)) {
        return { kind: "subagent", id, event: "completion" };
      }
    }
    return null;
  };

  /** Last resort at actual settlement, never alongside queued work or a wake owner. */
  const maybeNudgeIdleContinue = (event: unknown, ctx: SupervisorContext, prompt: string, project?: string, level = 0): boolean => {
    if (continuationDisabled || userStopLatched || !isIdle(ctx) || !api.sendMessage) return false;
    const session = sessionIdentity(ctx);
    const sentAt = now();
    if (!project && session.length > 0 && session === idleNudgeSession && sentAt - lastIdleNudgeAt < IDLE_NUDGE_COOLDOWN_MS) return false;
    if (project) {
      if (!api.appendEntry || !ctx.sessionManager?.getBranch || sameFacts(project)?.ticket) return false;
      try {
        requireStreamGeneration(ctx);
        if (pmControls(ctx)?.progress?.(wakeRequest(), true) !== project) return false;
      } catch (error) {
        failStreamRequest(ctx);
        ctx.ui?.notify(`Cannot verify PM recovery: ${String(error)}`, "error");
        return false;
      }
    }
    const sent = sendRecovery(event, ctx, prompt, "idle", project, level);
    if (project && !sent) notify(event); // A scan has no settlement callback to surface a refused send.
    lastIdleNudgeAt = sentAt;
    idleNudgeSession = session;
    if (typeof api.appendEntry === "function") {
      try {
        api.appendEntry(IDLE_NUDGE_CUSTOM_TYPE, { version: 1, sessionId: session, nudgedAt: sentAt });
      } catch {
        // best-effort: an unwritten entry only means a reload permits a nudge.
        // A persistence failure must NOT turn an accepted send into a notice.
      }
    }
    return sent;
  };

  // One watchdog per parent wait, not a model-scheduled task per child. New
  // activity or replacement invalidates its timers AND its correlated RPC reply.
  let childWatch: { runId?: string; cancel: () => void; terminal: () => void } | null = null;
  let rpcRequestSeq = 0;
  const cancelWaitVerification = (cancelRecovery = true) => {
    compactedChildRecovery = undefined;
    if (cancelRecovery && pendingRecovery) {
      cancelScheduled(pendingRecovery.timer);
      pendingRecovery = undefined;
    }
    childWatch?.cancel();
    childWatch = null;
    currentOwnerRuns.clear();
  };
  /** A host send can be abandoned without a receipt or another settle. Observe once; never replay on expiry. */
  const sendRecovery = (event: unknown, ctx: SupervisorContext, prompt: string | ChildAsk, kind: "child" | "idle" = "child", project?: string, level = 0): boolean => {
    if (pendingRecovery) return true;
    if (continuationDisabled || userStopLatched || !isIdle(ctx) || !api.sendMessage) return false;
    const ticket = mintLineageToken();
    const timer = schedule(() => {
      if (pendingRecovery?.ticket !== ticket) return;
      pendingRecovery = undefined;
      if (!isIdle(ctx) || hasPendingMessages(ctx)) return;
      notify(event, kind === "child" ? "unverified-wait" : "attention");
    }, WAIT_RECHECK_MS);
    (timer as { unref?: () => void } | null)?.unref?.();
    pendingRecovery = { ticket, timer }; // the message may arrive synchronously during the send
    try {
      if (project) noteQuiet(project, level, ticket);
      sendBoundWake(kind, ticket, prompt, project);
      return true;
    } catch {
      cancelScheduled(timer);
      pendingRecovery = undefined;
      return false;
    }
  };
  const resumeChildRecovery = (ctx: SupervisorContext) => {
    const resume = compactedChildRecovery;
    compactedChildRecovery = undefined;
    if (!resume) return;
    // pi-subagents can append a notice during manual compaction without a
    // message_start. Its own post-compaction wake owns such a delivered result.
    for (const entry of readSessionEntries(ctx.sessionManager)) observeChildDelivery(entry);
    for (const message of projectedFromView(ctx)) observeChildDelivery(message);
    resume(ctx);
  };
  const retireVerifiedWaitFor = (id: string) => {
    if (childWatch?.runId === id) childWatch.terminal();
  };

  /**
   * Query the pi-subagents RPC bridge for CURRENT owner state of one run.
   *
   * This uses the plugin's real correlated transport: a versioned request is
   * EMITTED on `subagents:rpc:v1:request` and the answer arrives on the
   * per-request reply topic `subagents:rpc:v1:reply:<requestId>`. The reply is
   * delivered ASYNCHRONOUSLY, so the caller passes a callback and the settle
   * boundary is never blocked. The subscription is removed as soon as the first
   * correlated reply arrives (or the request throws), so no listener leaks.
   *
   * DISPOSAL: the REAL Pi event bus returns a disposer FUNCTION from `on()` and
   * exposes NEITHER `off` nor `removeListener`. Ignoring the returned disposer
   * therefore leaks one listener per request for the life of the process - a
   * real problem for the multi-day operation this extension exists to support.
   * The disposer is captured and invoked; the older method lookups remain only
   * as a defensive fallback for buses that do not return one.
   *
   * The caller also receives a `cancel` handle so an UNSWERED request can free
   * its listener at expiry instead of retaining it forever.
   *
   * A bus without `emit`/`on`, a request that throws, or a reply that never
   * arrives all resolve to "unverified" through the ordinary window expiry.
   * Nothing here launches, resumes, or cancels a run.
   */
  const askSubagentOwner = (
    runId: string,
    onReply: (reply: unknown, request: unknown) => void,
  ): (() => void) => {
    const bus = api.events;
    if (bus === undefined || typeof bus.emit !== "function" || typeof bus.on !== "function") {
      onReply(null, null);
      return () => {};
    }
    const requestId = `session-supervisor-${++rpcRequestSeq}`;
    const request = { version: SUBAGENT_RPC_VERSION, requestId, method: "status", params: { runId } };
    const replyTopic = `${SUBAGENT_RPC_REPLY_PREFIX}${requestId}`;
    let settled = false;
    // The disposer the REAL bus hands back. Captured so disposal never depends
    // on methods the host does not implement.
    let returnedDisposer: unknown = null;
    const unsubscribe = () => {
      try {
        if (typeof returnedDisposer === "function") {
          (returnedDisposer as () => void)();
          returnedDisposer = null;
          return;
        }
        if (typeof bus.off === "function") bus.off(replyTopic, listener);
        else if (typeof bus.removeListener === "function") bus.removeListener(replyTopic, listener);
      } catch {
        // best-effort only
      }
    };
    const listener = (reply: unknown) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      onReply(reply, request);
    };
    try {
      returnedDisposer = bus.on(replyTopic, listener);
      bus.emit(SUBAGENT_RPC_REQUEST_TOPIC, request);
    } catch {
      if (!settled) {
        settled = true;
        unsubscribe();
        onReply(null, request);
      }
    }
    // An unanswered request must be able to free its listener at expiry.
    return () => {
      if (settled) return;
      settled = true;
      unsubscribe();
    };
  };

  /** Verify current ownership, then keep one observational check armed. Never launch a child. */
  const verifyWait = (event: unknown, ctx: SupervisorContext, proof: WakeProof | null, records: ProvenanceIndex) => {
    cancelWaitVerification();
    const runId = proof?.id;
    const timers = new Set<unknown>();
    let awaitingDelivery = false;
    let release: (() => void) | undefined;
    let retries = WAIT_BRIDGE_NOT_READY_RETRIES;
    const cancel = () => {
      release?.();
      release = undefined;
      for (const timer of timers) cancelScheduled(timer);
      timers.clear();
    };
    const later = (action: () => void, ms: number) => {
      const timer = schedule(() => {
        timers.delete(timer);
        if (childWatch === watch) action();
      }, ms);
      // The watchdog observes a live host; it is not a reason to keep Pi running.
      (timer as { unref?: () => void } | null)?.unref?.();
      timers.add(timer);
    };
    const recover = (readyCtx: SupervisorContext) => {
      if (hasPendingMessages(readyCtx)) return;
      const replyDue = blockingChildRequest(readyCtx);
      if (replyDue) {
        if (!sendRecovery(event, readyCtx, replyDue)) notify(event);
        return;
      }
      if ((runId && unavailableChildWakes.get(runId) === "delivered") || hasScheduledWake(readyCtx)) return;
      // Another observed run may still deliver for this objective. Check it
      // rather than injecting a competing turn on the first stale START row.
      const sibling = pendingChildWake(readyCtx);
      if (sibling) return verifyWait(event, readyCtx, sibling, records);
      if (!continuationDisabled && !userStopLatched && isTui(readyCtx) && typeof readyCtx.isIdle === "function") {
        if (!isIdle(readyCtx)) return; // a running turn already owns reconciliation
        const project = streamActive() && pmControls(readyCtx)?.progress?.(wakeRequest());
        const prompt = `[session-supervisor:child-wake] No child wake is confirmed. Do not resubmit or start a competing writer.\n\n${continuationGuidance(!!project)}`;
        if (project) {
          if (!sameFacts(project) && !hasStreamWait(readyCtx)) maybeNudgeIdleContinue(event, readyCtx, prompt, project);
          return;
        }
        if (sendRecovery(event, readyCtx, prompt)) return;
      }
      notify(event, "unverified-wait");
    };
    const reconcile = () => {
      cancelWaitVerification();
      if (runId && records.has(runId) && unavailableChildWakes.get(runId) !== "delivered") {
        unavailableChildWakes.set(runId, awaitingDelivery ? "retired" : "timeout");
      }
      // No settle is guaranteed after a manual compaction. The fenced reopen
      // supplies its live context; no polling and no send while the host is closed.
      if (compacting) compactedChildRecovery = recover;
      else recover(ctx);
    };
    // A stopped runner often precedes a normal asynchronous/batched notice.
    // Revoke the owner immediately, but let the normal wake arrive first.
    const terminal = () => {
      if (awaitingDelivery) return;
      awaitingDelivery = true;
      if (runId) rememberCurrentOwner(runId, false);
      cancel();
      if (!isIdle(ctx) || typeof api.sendMessage !== "function") return reconcile();
      later(reconcile, WAIT_RECHECK_MS);
    };
    const watch = { runId, cancel, terminal };
    childWatch = watch;
    const ask = () => {
      if (!runId) return;
      let answered = false;
      const dispose = askSubagentOwner(runId, (reply, request) => {
        if (childWatch !== watch) return;
        answered = true;
        release = undefined;
        if (rpcReplyIsBridgeNotReady(reply, request) && retries > 0) {
          retries--;
          later(ask, WAIT_BRIDGE_NOT_READY_RETRY_MS);
          return;
        }
        cancel(); // retire the no-answer window, including any not-ready retry
        if (!provenanceBelongsToSession(records, runId, sessionIdentity(ctx)) ||
            !rpcReplyProvesCurrentOwner(reply, request, runId)) {
          if (records.has(runId) && rpcReplyProvesExit(reply, request, runId)) terminal();
          else reconcile(); // unknown now, eligible again after fresh activity
          return;
        }
        rememberCurrentOwner(runId, true);
        unavailableChildWakes.delete(runId);
        later(check, WAIT_RECHECK_MS);
      });
      if (!answered) release = dispose; // a synchronous reply may already have armed the next check
    };
    const check = () => {
      retries = WAIT_BRIDGE_NOT_READY_RETRIES;
      later(reconcile, WAIT_VERIFICATION_MS); // one bounded window across retries
      ask();
    };
    if (runId && records.get(runId)?.terminal) terminal();
    else check();
  };

  /**
   * True when the provenance index binds this run to THIS session.
   *
   * Provenance is CORROBORATION only: it records that this session witnessed the
   * run START under the current request epoch. It never proves liveness, so the
   * RPC reply must still attest the run is active. A foreign session, a previous
   * request epoch, or an unknown run all fail closed. An empty session identity
   * can bind nothing, so it fails closed too.
   */
  const provenanceBelongsToSession = (provenance: ProvenanceIndex, runId: string, identity: string, includeUndeliveredExit = false): boolean => {
    const uuid = sessionUuid(identity);
    if (uuid.length === 0) return false;
    const record = provenance.get(runId);
    if (record === undefined) return false;
    if (record.sessionUuid !== uuid) return false;
    // A terminal record cannot corroborate a live owner. The notifier may
    // still be delivering its result; only delivery-grace callers include it.
    if (record.terminal && !includeUndeliveredExit) return false;
    // R6-5/AC-F2-1: the run must be able to DELIVER an independent completion
    // wake to this parent. A workflow-awaited async child publishes to a
    // workflow-owned path and its completion is skipped by the notifier, so it
    // can never end silent waiting on its own. Fail closed: a record without an
    // established delivery path cannot corroborate a WAIT.
    if (!record.deliveryCapable) return false;
    // F3: the record must belong to THIS runtime instance. A reload in another
    // process shares the session uuid and is re-stamped into the current epoch,
    // so without this check it would inherit wake trust it cannot honour (the
    // status payload cannot attest `completionOwnerId`, and pi-subagents refuses
    // delivery to a non-owner). A foreign or empty instance id fails closed.
    //
    // PG5: the id is PROCESS-stable (anchored on a global), so a same-process
    // `/reload` keeps it and still recognises its own provenance. Reading it
    // through `currentRuntimeInstanceId()` keeps this comparison aligned with
    // the process anchor rather than a stale module-local copy.
    if (record.runtimeInstanceId !== currentRuntimeInstanceId()) return false;
    // The record must belong to the CURRENT request epoch; a reload restores
    // provenance at the CURRENT epoch, so a run witnessed before this request
    // cannot corroborate a WAIT in it.
    return record.requestEpoch === observationEpoch;
  };

  /**
   * True when a BLOCKED declaration names a run that CURRENTLY owns the wake.
   *
   * The SAME current-owner standard the WAIT path uses, reused rather than
   * re-derived: the run must be bound to this session by provenance at the
   * current request epoch AND be confirmed CURRENTLY active by the live RPC
   * bridge. An observed START alone is deliberately insufficient - it attests
   * past existence, not present liveness - so the ledger cannot stand in for the
   * bridge. The answer comes from `currentOwnerActive`, the cache the RPC reply
   * path populates, whose entries expire with the request epoch.
   *
   * Only the `user` form names a run (its `oracle=` id); `external` and
   * unstructured declarations name none, so no wake owner can be attributed and
   * the ordinary repair path applies. A run whose inspected evidence shows
   * `state === "complete"` is not a PENDING wake owner.
   */
  const verifiedWakeOwnerExists = (declaration: BlockedDeclaration | null, identity: string): boolean => {
    if (declaration === null || declaration.form !== "user") return false;
    const runId = declaration.oracleRunId;
    if (!provenanceBelongsToSession(provenance, runId, identity)) return false;
    const run = observedRuns.get(runId);
    if (run === undefined) return false;
    // A completed or failed run cannot wake the parent; this needs only the status, not the reply.
    const state = observedRunDiskState(run);
    if (state !== null && ownerStateIsTerminal(state)) return false;
    // Current liveness must have been attested by the bridge itself.
    return currentOwnerActive(runId);
  };

  /**
   * The set of run ids the live RPC bridge last reported as CURRENTLY active.
   *
   * Populated only by a proven `rpcReplyProvesCurrentOwner` result, and cleared
   * with the observation epoch so a run confirmed in a PREVIOUS request can
   * never be treated as currently active in this one. This is a corroborating
   * cache, NOT a persisted permit: it lives in memory and is never written to
   * the session store.
   */
  const currentOwnerActive = (runId: string): boolean => currentOwnerRuns.has(runId);
  const rememberCurrentOwner = (runId: string, active: boolean) => {
    if (active) currentOwnerRuns.add(runId);
    else currentOwnerRuns.delete(runId);
  };
  /**
   * R8-3: the authoritative on-disk `status.json` state for an observed run, or
   * null when it cannot be read.
   *
   * Read from the SAME `status.json` that backs `readObservedRunEvidence`, so the
   * terminal judgement uses one consistent source of truth. Returns the raw
   * state string; the caller decides terminality. A run with no async dir or an
   * unreadable status yields null (the caller treats that as "cannot establish"
   * and does NOT infer a terminal state from it).
   */
  const observedRunDiskState = (run: ObservedRun): string | null => {
    if (run.asyncDir === null) return null;
    const status = readJsonArtifact(join(run.asyncDir, "status.json"), readFile);
    if (status === null) return null;
    return typeof status.state === "string" && status.state.length > 0 ? status.state : null;
  };

  /**
   * Verify a `STATUS:BLOCKED user` escalation against everything that must hold.
   *
   * ALL of these must pass, or the escalation is unverified:
   *
   *   1. the run id is in the observed-run ledger (witnessed start);
   *   2. it is bound to THIS parent session by UUID;
   *   3. it belongs to the CURRENT request epoch (the ledger's epoch);
   *   4. it completed successfully (`state === "complete"`);
   *   5. its actual final result carries exactly one versioned
   *      `USER_INPUT_REQUIRED` assessment;
   *   6. the assessment's dependency id matches the marker's;
   *   7. the PARENT's own projected final message carries a UNIQUE eligible
   *      `USER_QUESTION:` line matching the assessment question. Oracle's own
   *      artifact is NOT scanned for the question: the protocol requires the
   *      PARENT to repeat it.
   *
   * The async dir comes ONLY from the observed ledger, never from the marker; a
   * marker-supplied path is therefore unusable by construction.
   */
  const verifyUserEscalation = (
    declaration: Extract<BlockedDeclaration, { form: "user" }>,
    ctx: SupervisorContext,
    parentText: string,
  ): { verified: boolean; reason: string } => {
    const run = observedRuns.get(declaration.oracleRunId);
    if (run === undefined) {
      return { verified: false, reason: "no observed Oracle run with that id in this session" };
    }
    if (run.agent.trim().toLowerCase() !== "oracle") {
      return { verified: false, reason: "the referenced run was not launched as Oracle" };
    }
    const uuid = sessionUuid(sessionIdentity(ctx));
    if (uuid.length === 0 || run.sessionUuid !== uuid) {
      return { verified: false, reason: "the referenced run belongs to another parent session" };
    }
    if (run.requestEpoch !== observationEpoch) {
      return { verified: false, reason: "the referenced run belongs to a previous request epoch" };
    }

    // The async dir comes ONLY from the observed ledger. A run observed without
    // one cannot produce a readable result, so it is unverified outright.
    if (run.asyncDir === null) {
      return { verified: false, reason: "the observed run exposes no result artifact" };
    }
    const evidence = readObservedRunEvidence(run, readFile, env.readFile);
    if (!evidence.completed) {
      return { verified: false, reason: "no matching completed run in the witnessed Oracle's status" };
    }
    if (evidence.result === null) {
      return { verified: false, reason: "no complete terminal Oracle reply in the retained child transcript" };
    }

    const assessment = parseUserInputAssessment(evidence.result);
    if (assessment === null) {
      return { verified: false, reason: "the result carries no single eligible USER_INPUT_REQUIRED assessment" };
    }
    if (assessment.dependencyId !== declaration.dependencyId) {
      return { verified: false, reason: "the assessment names a different dependency" };
    }

    // The question line lives in the PARENT's projected final message - the same
    // source that declares the marker - exactly as the protocol requires. Oracle's
    // own artifact is not consulted for it.
    const questions = userQuestionLines(parentText).filter((line) => line.length > 0);
    if (questions.length !== 1) {
      return { verified: false, reason: "the final message does not carry exactly one USER_QUESTION line" };
    }
    if (questions[0] !== assessment.question) {
      return { verified: false, reason: "the USER_QUESTION line does not match the assessment question" };
    }

    return { verified: true, reason: "verified" };
  };

  /** Only the current assistant response may declare a stop. Notes never declare one. */
  const decisionFor = (last: unknown, ctx: SupervisorContext) => {
    const marker = readDeclaredMarker(last);
    let stop = marker?.status === "done";
    let repair: string | undefined;
    let unverifiedUser = false;
    let child: WakeProof | null = null;
    if (marker?.status === "blocked") {
      const declaration = parseBlockedDeclaration(marker.payload);
      if (declaration.form === "user") {
        const assessment = verifyUserEscalation(declaration, ctx, messageText(last));
        stop = assessment.verified;
        if (!stop) {
          unverifiedUser = true;
          repair = assessment.reason;
          if (verifiedWakeOwnerExists(declaration, sessionIdentity(ctx))) {
            child = { kind: "subagent", id: declaration.oracleRunId, event: "completion" };
          }
        }
        return { marker, stop, repair, child, unverifiedUser };
      } else if (declaration.form === "external") {
        const owner = declaration.owner;
        // Pi displays the first eight UUID digits. A role-labelled ID can reject
        // a false stop, but only a current native record can nominate a wake.
        const label = /^(?:(oracle|worker|planner|fixer)-)?([a-f0-9]{8}(?:-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})?)$/i.exec(owner);
        const matches = label && !childBoundHere(owner) ? [...provenance.values()].filter(run =>
          childBoundHere(run.runId) && (!label[1] || run.agent === label[1].toLowerCase()) &&
          (run.runId === label[2].toLowerCase() || run.runId.startsWith(`${label[2].toLowerCase()}-`))) : [];
        const id = childBoundHere(owner) ? owner : matches.length === 1 ? matches[0].runId : undefined;
        stop = id === undefined && matches.length === 0 && !label?.[1];
        if (id && provenanceBelongsToSession(provenance, id, sessionIdentity(ctx), true)) {
          child = { kind: "subagent", id, event: "completion" };
        }
      } else if (declaration.form === "exhausted") {
        stop = true;
      } else {
        repair = declaration.form === "invalid" ? "a malformed structured BLOCKED declaration" : "an unstructured BLOCKED declaration";
      }
    } else if (marker?.status === "continue" && humanWaitingLeadingClause(marker.payload)) {
      repair = "a CONTINUE payload that leads with a human-waiting clause";
    } else if (marker?.status === "wait") {
      child = parseWakeProof(marker.payload); // compatibility: a claim, verified at settlement
    }
    if ((stop || (marker?.status === "blocked" && !repair)) && userQuestionLines(messageText(last)).length) {
      stop = false;
      child = null;
      unverifiedUser = true;
      repair = "a user question without a verified user dependency";
    }
    return { marker, stop, repair, child, unverifiedUser };
  };

  const turnDecision = (last: unknown, ctx: SupervisorContext) => {
    const decision = decisionFor(last, ctx);
    // A bounded stream correction failed. Do not label this as completion, user
    // interruption or exhausted authorization. Keep verified wakes and replies live.
    const held = !!ctx.sessionManager && streamActive() && streamStops.get(ctx.sessionManager) === wakeRequest();
    // An outstanding parent reply is ready work, not a completion wake. Preserve
    // verified user stops and the contact-repair path for unsupported questions.
    const replyDue = !decision.repair && !(decision.stop && decision.marker?.status === "blocked" &&
      parseBlockedDeclaration(decision.marker.payload).form === "user") && blockingChildRequest(ctx);
    const explicitWait = !replyDue && (decision.child || decision.marker?.status === "wait") &&
      !(decision.child && unavailableChildWakes.has(decision.child.id));
    const project = !streamSummary && streamActive() ? pmControls(ctx)?.progress?.(wakeRequest()) : undefined;
    const technical = decision.stop && decision.marker?.status === "blocked" && parseBlockedDeclaration(decision.marker.payload).form !== "user";
    const park = ctx.sessionManager && streamParks.get(ctx.sessionManager);
    const pause = !!project && !replyDue && !explicitWait && (technical || (!decision.stop &&
      (park?.quiet === project || !!sameFacts(project))));
    return { ...decision, stop: decision.stop && !replyDue && !(project && technical), replyDue, explicitWait,
      held: held && !replyDue && !explicitWait, project, pause };
  };

  type Decision = ReturnType<typeof turnDecision> & { gateHold?: string };
  const reviewEvidence = (runId: string) => {
    const row = [...transport.values()].find(r => r.runId === runId && r.role === "oracle-delivery");
    if (!row?.dir || !pin) return null;
    const run = { runId, asyncDir: row.dir, sessionUuid: sessionUuid(pin.session) };
    const status = readJsonArtifact(join(row.dir, "status.json"), readFile);
    if (status?.runId !== runId || status.sessionId !== pin.session || status.toolCallId !== row.call) return null;
    const evidence = readObservedRunEvidence(run, readFile, undefined, "oracle-delivery");
    const live = !evidence.completed &&
      (status.state === "running" || status.state === "queued") && !unavailableChildWakes.has(runId) &&
      provenanceBelongsToSession(provenance, runId, pin.session);
    return { ...evidence, live };
  };
  // The native START redacts task, but carries the bridge's exact call ID. The
  // ID is minted and durably bound to this packet *before* its one submission.
  const reconcileReview = (_task: string, cwd: string, reviewId: string) => {
    const row = transport.get(`rpc-spawn-${reviewId}`);
    return !transportFault && row?.role === "oracle-delivery" && row.cwd === cwd && row.dir ? row.runId : null;
  };
  const spawnReview = (task: string, cwd: string, reviewId: string): Promise<string> => new Promise((resolve, reject) => {
    const bus = api.events;
    if (!bus?.on || !bus.emit) { reject(Error("Subagent RPC unavailable")); return; }
    const topic = `${SUBAGENT_RPC_REPLY_PREFIX}${reviewId}`;
    let dispose: unknown;
    const cleanup = () => { if (typeof dispose === "function") dispose(); else bus.off?.(topic, receive); };
    const timer = setTimeout(() => {
      cleanup();
      const witnessed = reconcileReview(task, cwd, reviewId);
      if (witnessed) resolve(witnessed); else reject(Error("Uncertain DELIVERY launch: no native acknowledgement"));
    }, 10_000);
    const receive = (raw: unknown) => {
      const reply = asRecord(raw), details = asRecord(asRecord(reply?.data)?.details);
      if (reply?.version !== 1 || reply.method !== "spawn" || reply.requestId !== reviewId) return;
      clearTimeout(timer); cleanup();
      const witnessed = reconcileReview(task, cwd, reviewId);
      if (reply.success !== true || details?.mode !== "single" || !witnessed || details.runId !== witnessed || details.asyncId !== witnessed ||
          details.toolCallId !== `rpc-spawn-${reviewId}` || details.asyncDir !== transport.get(details.toolCallId)?.dir) {
        reject(Error("Uncertain DELIVERY launch: RPC and native START do not bind the same run"));
      } else resolve(witnessed);
    };
    try {
      dispose = bus.on(topic, receive);
      bus.emit(SUBAGENT_RPC_REQUEST_TOPIC, { version: 1, method: "spawn", requestId: reviewId,
        params: { agent: "oracle-delivery", task, cwd, async: true, context: "fresh", agentScope: "user", agentContract: { version: 1 }, intercomBridge: { mode: "off" } } });
    } catch (error) { clearTimeout(timer); cleanup(); reject(error); }
  });
  // Both hooks gate the same decision *before* retiring wakes. Only enrolled
  // candidates take the async branch; no gate reads or Promises on Direct.
  const withGate = (decision: Decision, ctx: SupervisorContext, veto: boolean, finish: (d: Decision) => SupervisorHandlerResult | void) => {
    const active = boundPin(ctx);
    if (!active) {
      if (objective?.route === "intake" && !veto && decision.marker?.status === "done" && !userStopLatched && !wakeRequestClosed())
        return finish({ ...decision, stop: false, gateHold: "Xdev intake is still open: use xdev_prepare to establish verification before implementation or delivery." });
      return finish(decision);
    }
    const registration = registrationToken, fence = inputFence;
    const current = () => active === pin && boundPin(ctx) === active && registrationToken === registration && inputFence === fence &&
      !ctx.signal?.aborted && !userStopLatched && !wakeRequestClosed() && !compacting && !hasPendingMessages(ctx);
    const candidate = decision.marker?.status === "done" && decision.stop;
    if (veto || !current() || continuationDisabled || decision.replyDue || decision.explicitWait || decision.repair || (decision.stop && !candidate)) {
      if (!veto && current() && decision.stop && decision.marker?.status === "blocked") ctx.ui?.notify("xdev paused without delivery. The sealed obligations have not been discharged.", "warning");
      return finish(candidate ? { ...decision, stop: false } : decision);
    }
    const hold = (reason: string) => finish({ ...decision, stop: false, gateHold: `Xdev DELIVERY held: ${reason}. Do not report delivery until the sealed gate settles.` });
    try {
      const gate = openGate(active, env.xdevRoot);
      if (!candidate && !gate.state.review) return finish(decision);
      // A registered remote check or another witnessed child owns the wake.
      if (hasScheduledWake(ctx) || [...provenance.values()].some(r => r.agent !== "oracle-delivery" &&
        !unavailableChildWakes.has(r.runId) && provenanceBelongsToSession(provenance, r.runId, currentSessionId, true))) {
        return finish({ ...decision, stop: false });
      }
      return gate.advance({ spawn: spawnReview, reconcile: async (...args: [string, string, string]) => reconcileReview(...args),
        evidence: reviewEvidence, writers: () => gateRows(gate.goal.repo).map(r => r.row), current }).then(result => {
        if (!current()) return;
        if (result.kind === "hold") return hold(result.reason);
        if (result.kind === "wait") {
          if (!result.runId || !reviewEvidence(result.runId)?.live) return hold("The private review has no verified live wake; reconcile its original receipt");
          return finish({ ...decision, stop: false, explicitWait: true, child: { kind: "subagent", id: result.runId, event: "completion" } });
        }
        if (result.kind === "delivered") ctx.ui?.notify(`xdev ${active.run} delivered: the parent check and blind DELIVERY cleared the bound candidate.`, "info");
        return finish({ ...decision, stop: true });
      }).catch(error => { if (current()) return hold(String(error)); });
    } catch (error) { return hold(String(error)); }
  };

  const pmControls = (ctx: SupervisorContext) => {
    const manager = ctx?.sessionManager, role = manager && streamRoles.get(manager);
    if (manager && manager === taskContext?.sessionManager && rootSession(ctx) && sessionTranscriptPath(ctx) === currentSessionFile &&
        role?.role === "pm" && !role.menu) return streamControls.get(manager);
  };
  const xdevOwnsTurn = () => !!(pin || objective || enrollment || submitted);
  const streamActive = () => streamRequestOpen && !xdevOwnsTurn() &&
    !continuationDisabled && !userStopLatched && !wakeRequestClosed() && sessionTranscriptPath(taskContext) === currentSessionFile;
  // Provider failure revokes stream coordination, not Oracle provenance or the independent scheduler.
  const failStreamRequest = (ctx: SupervisorContext) => {
    if (!streamRequestOpen || streamSummary) return;
    retireStream("failed");
    if (!ctx.sessionManager || !streamRoles.has(ctx.sessionManager)) return;
    try { api.appendEntry?.(STREAM_FAILURE, { session: currentSessionId, request: wakeRequest() }); } catch { /* Live revocation still holds. */ }
  };
  const hasStreamWait = (ctx: SupervisorContext) => {
    const manager = ctx.sessionManager, role = manager && streamRoles.get(manager)?.role;
    if (!manager || !role || !streamActive()) return false;
    const wait = streamWaits.get(manager)?.(wakeRequest());
    return wait === "question" || (role === "pm" && !!wait);
  };
  // Pi's terminate:true finishes on a tool result, not an assistant stop. Treat only
  // the live, selected bus call as settled; all other incomplete batches still veto.
  const completedTurn = (messages: unknown[], last: unknown, ctx: SupervisorContext) => {
    if (modelTurnState(messages) === "completed") return true;
    const park = ctx.sessionManager && streamParks.get(ctx.sessionManager), msg = asRecord(last);
    if (!park || park.request !== wakeRequest() || streamSummary || msg?.role !== "toolResult" || msg.toolCallId !== park.call) return false;
    if (!park.quiet) return !!hasStreamWait(ctx);
    // New facts can invalidate the pause, but losing the project invalidates the certificate.
    try { if (!streamActive() || !pmControls(ctx)?.progress?.(wakeRequest())) return false; }
    catch { return false; }
    const index = messages.findLastIndex(m => asRecord(m)?.role === "assistant");
    const source = asRecord(messages[index]);
    if (source?.stopReason !== "toolUse" || !Array.isArray(source.content)) return false;
    const calls = source.content.filter(c => c.type === "toolCall");
    const results = messages.slice(index + 1).map(asRecord).filter(r => r?.role === "toolResult");
    return calls.length > 0 && calls.length === results.length && calls.every((c, i) => c.name === "stream_status" &&
      results[i]?.toolName === c.name && results[i]?.toolCallId === c.id && results[i]?.isError === false);
  };
  const streamContinuation = (raw: unknown) => {
    const message = asRecord(raw);
    if (!streamActive() || message?.role !== "custom" || !scopedDeliveryType(message.customType)) return false;
    // Either extension may see this new ask first. Witnessing an exact ask is idempotent.
    if (message.customType === "subagent_supervisor_request") return observeChildDelivery(message);
    return !!projectDelivery(message, true);
  };
  // An informational batch cannot finish or continue another request. Recheck at
  // delivery, not when the bus first selected the reports for its inbox.
  let streamSummary = false, answerOnly = false;
  // A provider failure while answering the user loses that reply, not the project it joined.
  let chatTurn = false;
  // A journaled display-only notice is not the trigger of the last model turn, including after reload.
  const displayUpdate = (msg: Record<string, unknown> | undefined) => msg?.role === "custom" && msg.customType === UPDATES && asRecord(msg.details)?.displayOnly === true;
  const passiveUpdate = (raw: unknown) => {
    const details = asRecord(asRecord(raw)?.details);
    return !streamActive() || details?.session !== currentSessionFile || details.request !== wakeRequest();
  };
  const canPark = (d: Decision) => !d.gateHold && !d.replyDue && !d.repair && d.marker?.status !== "continue";
  const passiveSummary = (decision: Decision) => streamSummary && !objective && !pin && !decision.replyDue &&
    !decision.repair && !decision.explicitWait;
  const quietHandoff = (ctx: SupervisorContext, marker: DeclaredMarker | null) => {
    const role = ctx.sessionManager && streamRoles.get(ctx.sessionManager);
    return role?.role === "stream" && marker?.status === "done";
  };
  const handBackToPM = (ctx: SupervisorContext, last: unknown, commit: boolean) => {
    const manager = ctx.sessionManager, role = manager && streamRoles.get(manager);
    if (!manager || manager !== taskContext?.sessionManager || role?.role !== "stream" || role.menu || !streamActive() ||
        compacting || streamHolds.get(manager)?.() || asRecord(last)?.stopReason !== "stop" ||
        !messageText(last).trim() || userQuestionLines(messageText(last)).length || markerProblemFor(last, null)) return false;
    const handback = streamHandbacks.get(manager);
    if (!handback) return false;
    try {
      // A lost child wake is not proof that its writer stopped.
      previousWritersClosed(ctx, wakeRequest());
      return handback(wakeRequest(), commit);
    } catch { return false; }
  };
  /** Pi gave up retrying a passing provider error while a project or contract is live. */
  const providerOutage = (messages: unknown, ctx: SupervisorContext) => {
    if (!Array.isArray(messages) || !ctx.sessionManager || modelTurnState(messages) !== "failed" || !streamActive()) return false;
    try { return !!streamTransient.get(ctx.sessionManager)?.(messages.findLast(m => asRecord(m)?.role === "assistant"), wakeRequest()); }
    catch { return false; } // Unverified work stops, as after any other failure.
  };
  const handleBeforeSettle = (event: unknown, ctx: SupervisorContext) => {
    if (answerOnly) return;
    const boundary = event as AgentBeforeSettleLike | null;
    if (!isTui(ctx) || boundary === null || typeof boundary !== "object") return;
    ledgerSession = sessionIdentity(ctx) || ledgerSession;
    noteSession(ctx);
    const messages = boundary.context?.contextMessages;
    if (Array.isArray(messages)) for (const message of messages) observeChildDelivery(message);
    const last = Array.isArray(messages) ? lastProjectedMessage(messages, true) : undefined;
    boundaryVeto = boundary.outcome !== "completed" || !Array.isArray(messages) || !completedTurn(messages, last, ctx);
    if (boundary.outcome === "aborted") {
      if (isCompactionAbort(ctx)) { compacting = true; return; }
      if (streamSummary && !pin && !objective) return;
      latchUserStop();
    }
    if (boundaryVeto && (streamSummary || (chatTurn && !userStopLatched && boundary.outcome !== "completed")) && !pin && !objective) return;
    if (boundary.outcome !== "aborted" && providerOutage(messages, ctx)) return; // Settlement keeps the request open.
    let decision: ReturnType<typeof turnDecision>;
    try {
      decision = turnDecision(last, ctx);
    } catch {
      boundaryVeto = true;
      notify(event); // Protocol/host failure, not an ordinary missing marker.
      return;
    }
    if (!boundaryVeto && passiveSummary(decision)) return;
    queuedGateBoundary = !!pin && (hasQueuedOwnership(boundary) || hasPendingMessages(ctx));
    return withGate(decision, ctx, boundaryVeto || queuedGateBoundary || !!pendingRecovery, gated => {
      const { marker, stop, repair, replyDue, explicitWait, unverifiedUser, gateHold } = gated;
      // A project delivery is not final until the native settlement survives veto and abort.
      if (stop || userStopLatched || boundaryVeto) retireScheduledWakes(ctx, (stop && !gated.project) || userStopLatched,
        !boundaryVeto && !userStopLatched && stop && marker?.status === "blocked" ? "blocked" : "closed");
      const reminderSent = reconcileAndArm();
      const attention = () => notify(event, unverifiedUser ? "unverified-escalation" : "attention", markerProblemFor(last, marker));
      if (boundaryVeto || userStopLatched || continuationDisabled || stop || wakeRequestClosed()) {
        if (!boundaryVeto && stop && quietHandoff(ctx, marker)) return;
        attention();
        return;
      }
      if (hasQueuedOwnership(boundary) || hasPendingMessages(ctx) || reminderSent || pendingRecovery) return;
      if (decision.held || explicitWait || gated.pause) return; // `agent_settled` verifies or recovers the claim.
      if (canPark(gated) &&
          (hasScheduledWake(ctx) || pendingChildWake(ctx) || hasStreamWait(ctx) || (!marker && handBackToPM(ctx, last, false)))) return;
      const entry = replyDue ? { type: "custom_message" as const, ...boundWake("child", mintLineageToken(), replyDue) }
        : { ...(repair ? buildRepairEntry(repair) : buildBridgeEntry(marker, !!gated.project)), ...(gateHold ? { content: gateHold } : {}),
          details: { session: currentSessionId, request: wakeRequest(), ...(gated.project ? { project: gated.project } : {}) } };
      const proposal = proposeContinuation(boundary, entry);
      if (proposal === null) attention(); // The host cannot carry a runnable draft.
      else { gateDraft = !!gateHold && !!proposal; return proposal; }
    });
  };

  /**
   * True when the pending array POSITIVELY identifies genuine queued work.
   *
   * Only entries this extension can affirmatively recognize as queued user work
   * count. A `role:"custom"` entry is AMBIGUOUS: Pi routes the same shape to
   * the steering/followUp queues (genuine work) and to `_pendingCustomMessages`
   * (context-only), so its presence is not evidence of queue ownership.
   *
   * FAILURE ASYMMETRY decides the ambiguous case. If we wrongly claim queue
   * ownership we return no bridge and NO continuation flag, so a valid
   * `STATUS:CONTINUE` STOPS - the exact bug this extension exists to prevent.
   * If we wrongly decline it, the worst case is one redundant bridge, and step
   * (4) below already suppresses that whenever the host's own continuation is
   * runnable. The bridge is therefore supplied for every ambiguous entry.
   *
   * A plain user message (`role:"user"`) is unambiguous: Pi's
   * `hasQueuedMessages()` reports it, so Pi continues by itself and our bridge
   * would duplicate the queued prompt.
   */
  const hasQueuedOwnership = (boundary: AgentBeforeSettleLike): boolean => {
    const pending = boundary.context?.pendingMessages;
    if (!Array.isArray(pending) || pending.length === 0) return false;
    return pending.some((entry) => isGenuineQueuedWork(entry));
  };

  /**
   * The ONE continuation proposal path.
   *
   * Ordinary CONTINUE and decision repair both flow through here so the two can
   * never drift. `entry` is the runnable bridge that makes the continuation
   * real: Pi computes `canContinue` from the COMMITTED context, so returning
   * bare `continue: true` with no draft is not enough - a later-settled
   * `agent_before_settle` handler may set the flag while this extension supplies
   * the only runnable message. The flag is set unconditionally; the entry is the
   * load-bearing part.
   *
   * `undefined` leaves an existing continuation alone. `null` means there is
   * no way to supply the bridge, so the caller must notify instead.
   */
  const proposeContinuation = (
    boundary: AgentBeforeSettleLike,
    entry: BridgeEntry,
  ): SupervisorHandlerResult | null | undefined => {
    // Step (3): real queued messages already own the next request. Pi continues
    // on `hasQueuedMessages()` regardless of what this handler returns, so
    // appending our bridge would deliver a SECOND, redundant prompt alongside
    // the queued work. Declining to add anything is the correct "no bridge".
    if (hasQueuedOwnership(boundary)) return undefined;

    // Pi checks the unfiltered journal. A producer reminder after a silent assistant
    // can satisfy its check yet leave no runnable message after model-context filtering.
    if (boundary.continue === true && boundary.context?.canContinue === true) {
      const messages = boundary.context.contextMessages;
      if (!Array.isArray(messages) || !isAssistantMessage(lastProjectedMessage(messages, false))) return undefined;
    }

    if (!Array.isArray(boundary.entries)) return null;
    return { entries: [...boundary.entries, entry], continue: true };
  };

  /**
   * A blocking UI prompt always needs the user, so it always notifies.
   *
   * This is the only notification that does not consult a declared marker: a
   * prompt is opened by the host, not by the model's final message, and it may
   * be asking for authorization the run cannot proceed without. Only a TUI
   * session gets a terminal notification at all.
   */
  const handleAttention = (event: unknown, ctx: SupervisorContext) => {
    if (!isTui(ctx) || (ctx.sessionManager && streamRoles.get(ctx.sessionManager)?.menu)) return;
    notify(event);
  };

  const requireStreamGeneration = (ctx: SupervisorContext) => {
    const marker = ctx.sessionManager?.getBranch?.().findLast(raw => {
      const entry = asRecord(raw);
      return entry?.type === "custom" && entry.customType === REQUEST_GENERATION_CUSTOM_TYPE;
    });
    const scope = asRecord(asRecord(marker)?.data);
    if (scope?.version !== 1 || scope.domain !== currentRuntimeInstanceId() || scope.lineage !== lineageToken || scope.generation !== observationEpoch)
      throw Error("No current request generation on this branch.");
  };

  const clearStreamHooks = () => {
    const manager = taskContext?.sessionManager;
    if (!manager) return;
    streamRequests.delete(manager);
    streamCanAsk.delete(manager);
    streamRechecks.delete(manager);
    streamStarts.delete(manager);
    streamContinuations.delete(manager);
    streamHolds.delete(manager);
    streamWaitInfo.delete(manager);
    streamTimers.delete(manager);
    streamOutages.delete(manager);
    streamOracle.delete(manager);
    streamParks.delete(manager);
    streamStops.delete(manager);
  };

  // A new session (startup/reload/new/resume/fork) or tree navigation means any
  // retained history is not this extension's allowance: start from zero and
  // require a fresh handshake. Any pending WAIT check is stale for the same
  // reason. Returning `undefined` from `input` is required - Pi swallows the
  // user's prompt on `{action:"handled"}`.
  const handleSessionStart = (event: unknown, ctx: SupervisorContext) => {
    const reason = (event as { reason?: unknown } | null)?.reason;
    clearStreamHooks();
    answerOnly = streamSummary = streamRequestOpen = false;
    quiet = deliveredTicket = startingTicket = undefined;
    if (ctx?.sessionManager && rootSession(ctx)) {
      streamRequests.set(ctx.sessionManager, () => ({ request: wakeRequest(), active: streamActive() }));
      // Only a committed native start is a new stream request. Custom text alone cannot undo Esc.
      const manager = ctx.sessionManager;
      streamStarts.set(manager, () => {
        if (streamRoles.get(manager)?.role !== "stream" || sessionTranscriptPath(ctx) !== currentSessionFile || xdevOwnsTurn()) return;
        retireScheduledWakes(ctx);
        userStopLatched = false;
        clearObservedRuns(true);
        notified = false;
      });
      streamContinuations.set(ctx.sessionManager, streamContinuation);
      // A normal stream close is not an interruption. This probe never opens a request.
      streamCanAsk.set(manager, () => !continuationDisabled && !userStopLatched && !compacting &&
        !streamHolds.get(manager)?.() && !pendingChildWake(ctx) && streamStops.get(manager) !== wakeRequest() &&
        sessionTranscriptPath(ctx) === currentSessionFile);
      streamOutages.set(manager, request => {
        if (outage?.request !== request || !streamActive() || request !== wakeRequest() || !isIdle(ctx)) return false;
        if (!compacting && !streamSummary && !boundaryVeto && !pendingRecovery && now() - outage.at >= recheckMinutes[outage.level] * 60_000) {
          noteOutage(Math.min(recheckMinutes.length - 1, outage.level + 1));
          sendRecovery(undefined, ctx, idlePrompt(!!pmControls(ctx)), "idle");
        }
        return true;
      });
      streamRechecks.set(manager, (request, key, quietMs, missed) => {
        if (!streamActive() || request !== wakeRequest() || !pmControls(ctx) || !key ||
            compacting || streamSummary || boundaryVeto || streamStops.get(manager) === request ||
            streamHolds.get(manager)?.() || hasStreamWait(ctx)) return;
        const prior = sameFacts(key), level = prior?.level ?? 0;
        const immediate = missed && !prior;
        const elapsed = prior && level ? Math.min(quietMs, now() - prior.at) : quietMs;
        if (prior?.ticket || (!immediate && !(elapsed >= recheckMinutes[level] * 60_000))) return;
        maybeNudgeIdleContinue(undefined, ctx, idlePrompt(true), key, immediate ? 0 : Math.min(recheckMinutes.length - 1, level + 1));
      });
      streamOracle.set(ctx.sessionManager, () => {
        if (streamRoles.get(manager)?.role !== "stream") return;
        // Called also at settlement, after the close marker but before a new request epoch.
        for (const run of observedRuns.values()) {
          if (run.requestEpoch !== observationEpoch || run.sessionUuid !== sessionUuid(currentSessionId) || run.agent !== "oracle") continue;
          if (readObservedRunEvidence(run, readFile, env.readFile).result) return run.runId;
        }
      });
      streamTimers.set(manager, () => taskTimers.size > 0);
      streamWaitInfo.set(ctx.sessionManager, () => {
        if (!streamActive()) return;
        if (hasScheduledWake(ctx)) return { kind: "scheduled", due: tasks.get(selectedWakeId!)!.nextRunAtMs };
        const id = childWatch?.runId;
        if (id && currentOwnerActive(id) && provenanceBelongsToSession(provenance, id, sessionIdentity(ctx))) return { kind: "child" };
      });
      streamHolds.set(ctx.sessionManager, () => {
        if (xdevOwnsTurn()) return "xdev";
        if (resumeInput) return "stream admission";
        if (childWatch || pendingRecovery || compactedChildRecovery || hasPendingMessages(ctx)) return "child or continuation";
        if (selectedSendsThisTurn.size || hasScheduledWake(ctx)) return "scheduled check";
      });
    }
    enrollment = undefined;
    objective = undefined;
    if (pin) mountPin();
    inputFence++;
    boundaryVeto = false;
    // R9-3: a session_start opens a new session/verification epoch, so the
    // notification dedup must NOT carry over from the session that just ended.
    // Without this, a generic stop before the restart left `notified` set, and a
    // resumed unowned WAIT whose bounded verification later failed produced NO
    // notice at all - the previous stop's notification swallowed it. Dedup still
    // holds WITHIN this new epoch (a burst of settles emits one notice).
    notified = false;
    // Pi does not settle again on reload. Drop old listeners now, then restore
    // any still-current wait below from the branch, not from the old timer.
    cancelWaitVerification();
    // FEATURE 3: a session start opens a new registration scope for the
    // scheduler. The transient fence is re-minted, this registration's timers
    // and ownership are released, and the persisted snapshot is reloaded so THIS
    // session's reminders are armed while a reminder owned by a DIFFERENT session
    // stays retained until its exact session resumes. The snapshot survives.
    registrationToken = mintRegistrationToken();
    clearAllTaskTimers();
    releaseOwnership(ownedStore);
    ownedStore = null;
    ownershipState = "no_session";
    tasks = new Map();
    currentSessionId = "";
    currentSessionFile = sessionTranscriptPath(ctx);
    // Activate the session: acquire ownership and load its snapshot. Claimed
    // occurrences are restored INERT.
    noteSession(ctx);
    forgetInputs();
    clearChildWakeState();
    userStopLatched = false;
    compacting = false;
    let restoredRequest = false;
    // Pi distinguishes WHY a session start fired
    // (`dist/core/extensions/types.d.ts:562-569`): `startup` | `reload` |
    // `new` | `resume` | `fork`. Only `reload`/`resume` continue the session
    // whose provenance was persisted; `startup`/`new`/`fork` open a different
    // scope and must inherit nothing.
    const continuesSameSession = reason === "reload" || reason === "resume";
    // Unlike general wake trust, an explicitly sealed objective is durable
    // across processes. Admit only its exact branch's last generation. Never
    // restamp old child provenance, a fork, a replacement, or a bare session ID.
    let gateBranch: unknown[] = [];
    if (rootSession(ctx) && (continuesSameSession || reason === "startup") && ctx.sessionManager?.getBranch) {
      try { gateBranch = ctx.sessionManager.getBranch(); } catch { /* No branch, no transferable pin. */ }
    }
    const lastEntry = (type: string) => asRecord(asRecord(gateBranch.findLast(raw => {
      const e = asRecord(raw); return e?.type === "custom" && e.customType === type;
    }))?.data);
    const p = lastEntry(GATE_ENTRY), i = lastEntry(INTAKE_ENTRY), scope = lastEntry(REQUEST_GENERATION_CUSTOM_TYPE);
    const request = typeof scope?.lineage === "string" && Number.isSafeInteger(scope.generation) ? `${scope.lineage}:${scope.generation}` : null;
    const restoredPin = p && p.session === currentSessionId && typeof p.run === "string" && typeof p.goalHash === "string" && typeof p.policyHash === "string" &&
      request && p.request === request ? p as GatePin : undefined;
    const restoredObjective = !restoredPin && isIntake(i) && i.session === currentSessionId && i.request === request && intakeInputSaved(i, gateBranch) ? i : undefined;
    if (restoredPin || restoredObjective) {
      lineageToken = scope!.lineage as string;
      observationEpoch = scope!.generation as number;
      if (restoredPin) mountPin(restoredPin);
      objective = restoredObjective; declarePrepare(objective?.route === "intake");
      ledgerSession = currentSessionId;
      for (const raw of gateBranch) {
        const e = asRecord(raw), row = asRecord(e?.data);
        if (e?.type !== "custom" || !row) continue;
        if (row.session === currentSessionId && row.request === wakeRequest()) {
          if (e.customType === INTERRUPTED_REQUEST) userStopLatched = true;
          if (e.customType === CLOSED_REQUEST) closedWakeRequest = wakeRequest();
        }
        if (!restoredPin || e.customType !== GATE_TRANSPORT || row.run !== restoredPin.run) continue;
        if (typeof row.fault === "string" && row.fault) transportFault = row.fault;
        if (typeof row.call !== "string" || typeof row.role !== "string" || (row.runId !== null && typeof row.runId !== "string")) transportFault = "invalid native launch journal";
        else transport.set(row.call, row as Transport);
      }
      try { if (restoredPin) openGate(restoredPin, env.xdevRoot); else verifyWorkspace(restoredObjective!); }
      catch (error) { ctx.ui?.notify(`Xdev integrity hold: ${String(error)}`, "error"); }
    }

    // R6-6/AC-P-2: a same-session reload must NOT re-stamp restored records into
    // a fresh epoch. `clearObservedRuns()` would advance the counter past them, so
    // a reloaded session's own records became ineligible - and the previous code
    // compensated by re-stamping them, which conversely revived records a REQUEST
    // REPLACEMENT had already rejected. Neither is correct. Instead a continuing
    // session keeps its epoch and its records; anything else starts fresh.
    if (continuesSameSession || restoredPin || restoredObjective) {
      observedRuns = new Map();
      provenance = new Map();
      currentOwnerRuns = new Set<string>();
    } else {
      // A replacement session starts a fresh request scope: nothing observed
      // under the old one can underwrite an escalation here.
      clearObservedRuns();
    }
    ledgerSession = "";
    // Restore PROVENANCE for a same-session reload/resume from the current
    // branch. This restores only WHICH runs were witnessed and their binding;
    // liveness must still be re-proven by the bridge. A missing reader restores
    // nothing, which can only make a later WAIT unverified.
    //
    // R9-2: this ENTIRE restoration - reading, provenance repopulation, the
    // observed-run ledger repopulation, and the generation adoption below - is a
    // CONTINUE-scope operation. A `startup`/`new`/`fork` (or omitted reason)
    // opens a DIFFERENT scope and inherits NOTHING: the branch was persisted by
    // the session that is now gone, so treating it as this session's own
    // provenance let a foreign request's completed assessment be accepted as
    // verified. Only `reload`/`resume` may restore.
    if (continuesSameSession) {
      const view = ctx?.sessionManager;
      const entries = readSessionEntries(view);
      if (entries.length > 0) {
        const restored = restoreProvenance(entries);
        provenance = new Map();
        // R6-6/AC-P-2: the request generation is DURABLE, not the local counter.
        // `clearObservedRuns()` has already opened a new scope here, so the
        // in-memory counter is meaningless for judging a persisted record. The
        // LATEST persisted generation says which request was actually in progress
        // when this process went away; only records carrying THAT generation are
        // eligible. A record from an earlier request stays ineligible even though
        // it was persisted, and even when the later request witnessed no run at
        // all - the generation marker records the request boundary itself.
        // CORR10/NEW-1: judged in THIS process's counter DOMAIN. A marker written
        // by an earlier process belongs to a different (restarted-at-1) counter,
        // so its historical maximum must not displace this process's own latest
        // generation and reject a genuinely fresh run's provenance.
        // CORR11/NEW-1: judged within this process's CURRENT counter LINEAGE. A
        // single process can persist MORE THAN ONE lineage in the same domain
        // (each module re-registration resets the counter), so the lookup also
        // discards any lineage superseded by a counter restart.
        // CORR12/NEW-1: the lineage is now EXPLICIT. Selection is positional: the
        // token on the LAST domain marker names the current lineage, and only
        // records carrying THAT token are admissible - a superseded registration
        // with a numerically equal (or higher) epoch is excluded regardless of
        // value. The freshly-minted token for this load is REPLACED by the
        // recovered token, which is what lets a same-process `/reload` keep its
        // current lineage. CORR13/NEW-1: a legacy-only branch (no token anywhere)
        // yields the explicit `LEGACY_NO_LINEAGE_SENTINEL`, which is NOT a live
        // token and is never adopted below; no legacy record is admissible on
        // that path.
        const current = (restoredPin || restoredObjective) && scope?.domain !== currentRuntimeInstanceId() ? null : currentLineageGeneration(entries, currentRuntimeInstanceId());
        const latestGeneration = current?.generation ?? null;
        if (current !== null && current.lineage !== LEGACY_NO_LINEAGE_SENTINEL) {
          lineageToken = current.lineage;
          observationEpoch = current.generation;
          restoredRequest = true;
        }
        for (const [runId, record] of restored) {
          // F3: restoring is a RE-EVALUATION, not a transfer of trust. A record is
          // admitted only when it was written by THIS runtime instance, so a
          // reopened session in another process inherits no wake trust. The
          // session uuid check is retained as a second, independent bound.
          if (record.sessionUuid !== sessionUuid(sessionIdentity(ctx))) continue;
          // PG5: compare through the process anchor so a same-process reload
          // recognises the provenance it persisted.
          if (record.runtimeInstanceId !== currentRuntimeInstanceId()) continue;
          // R6-6/CORR12-NEW-1: the record must belong to the request that was in
          // progress AND to the CURRENT registration LINEAGE. See
          // `provenanceBelongsToCurrentGeneration` for the rule and why an absent
          // marker (or an absent/legacy lineage) is fail-closed.
          if (!provenanceBelongsToCurrentGeneration(record, latestGeneration, current?.lineage)) continue;
          provenance.set(runId, record);
          // R8-2: restoration must repopulate the OBSERVED-RUN LEDGER too, not just
          // provenance. `verifyUserEscalation()` reads the ledger (and the run's
          // `asyncDir`) to reach the run's result artifact; with the ledger left
          // EMPTY, a valid, already-completed `STATUS:BLOCKED user` escalation that
          // verified correctly BEFORE the reload was re-classified as unknown after
          // it and wrongly forced through decision repair. The restored record
          // carries every field the ledger row needs (agent, asyncDir, session
          // uuid, epoch), and `terminal`/`deliveryCapable` are carried across so a
          // retired or delivery-incapable run stays that way.
          //
          // This restores only WHICH runs were witnessed and their binding; it
          // conveys no liveness and no decision to stay silent. A restored row still
          // has to satisfy the live bridge / artifact checks on its own merits.
          observedRuns.set(runId, {
            runId: record.runId,
            agent: record.agent,
            asyncDir: record.asyncDir,
            session: ledgerSession,
            sessionUuid: record.sessionUuid,
            requestEpoch: record.requestEpoch,
            terminal: record.terminal,
            deliveryCapable: record.deliveryCapable,
          });
        }
        // Delivery receipts and launches must come from the same branch. The
        // projection alone can omit a receipt before the compaction boundary.
        if (restoredRequest) {
          let streamFailed = false;
          for (const raw of entries) {
            const entry = asRecord(raw), data = asRecord(entry?.data);
            if (entry?.type !== "custom" || data?.session !== currentSessionId || data.request !== wakeRequest()) continue;
            if (entry.customType === INTERRUPTED_REQUEST) userStopLatched = true;
            if (entry.customType === CLOSED_REQUEST) closedWakeRequest = wakeRequest();
            if (entry.customType === STREAM_FAILURE) streamFailed = true;
            if (entry.customType === STREAM_OUTAGE) outage = Number.isInteger(data.level) && recheckMinutes[data.level as number] && Number.isSafeInteger(data.at) ? data as typeof outage : undefined;
            if ((entry.customType === STREAM_RECHECK || entry.customType === STREAM_QUIET) && typeof data.key === "string" &&
                Number.isSafeInteger(data.at) && typeof data.level === "number" && Number.isInteger(data.level) &&
                data.level >= 0 && data.level < recheckMinutes.length) quiet = data as Quiet;
          }
          if (!wakeRequestClosed()) streamRequestOpen = restoreRequestDeliveries(entries) && !!view?.getBranch && !streamFailed;
        }
      }
    }

    if (restoredPin || restoredObjective) { ledgerSession = currentSessionId; return; } // Reopen is passive.
    const messages = projectedFromView(ctx);
    const last = lastProjectedMessage(messages, true);
    let decision: ReturnType<typeof turnDecision> | undefined;
    let passive = false, chat = false;
    if (restoredRequest && !userStopLatched && !wakeRequestClosed()) {
      for (const message of messages) observeChildDelivery(message);
      decision = turnDecision(last, ctx);
      // Passive summaries can end in DONE or BLOCKED while the real objective is still waiting.
      const trigger = asRecord(messages.findLast(raw => {
        const m = asRecord(raw); return m?.role === "user" || (m?.role === "custom" && !displayUpdate(m));
      }));
      chat = trigger?.customType === CHAT;
      passive = trigger?.customType === QUESTION || ((trigger?.customType === UPDATES || trigger?.customType === CHAT) && passiveUpdate(trigger));
      // The bus may attach after us. A quiet entry inhibits legacy stop inference, never grants authority.
      if (passive || (quiet && streamActive() && decision.marker?.status === "blocked" &&
          parseBlockedDeclaration(decision.marker.payload).form !== "user")) decision.stop = false;
      if (decision.stop) closedWakeRequest = wakeRequest(); // branches recorded before closure entries existed
    }
    const turn = modelTurnState(messages);
    const failed = turn === "failed" && !passive && !chat && outage?.request !== wakeRequest();
    if (failed) streamRequestOpen = false;
    const activeRequest = decision !== undefined && !decision.stop;
    if (activeRequest) restoreScheduledChecks(ctx, failed);

    // Reload is not a new request. Restore only a current, non-interrupted wake.
    if (continuesSameSession && isTui(ctx)) {
      restoreIdleNudgeCooldown(ctx);
      if (!decision || !activeRequest || continuationDisabled || hasPendingMessages(ctx) || turn !== "completed") return;
      if (decision.replyDue) {
        if (isIdle(ctx) && !sendRecovery(event, ctx, decision.replyDue)) notify(event, "unverified-wait");
        return;
      }
      if (!isAssistantMessage(last) || hasScheduledWake(ctx)) return;
      const { marker } = decision;
      const child = decision.child ?? ((!marker || marker.status === "unknown" || marker.status === "failed") ? pendingChildWake(ctx) : null);
      if (child && !unavailableChildWakes.has(child.id) && provenanceBelongsToSession(provenance, child.id, sessionIdentity(ctx), true)) {
        verifyWait(event, ctx, child, provenance);
      }
    }
  };
  const handleSessionTree = () => {
    retireStream("tree changed");
    enrollment = undefined;
    forgetInputs();
    retireScheduledWakes();
    boundaryVeto = false;
    cancelWaitVerification();
    // Tree navigation lands on a DIFFERENT branch: provenance from the branch
    // left behind must never corroborate a WAIT on the branch entered.
    clearObservedRuns();
    ledgerSession = "";
  };

  /**
   * Cancel every pending timer on host shutdown.
   *
   * A verification window or an idle recheck must not outlive the session it
   * belongs to: a timer firing after shutdown could notify into a torn-down
   * transport, and a recheck could re-open an RPC round-trip for a session that
   * no longer exists. Cancelling leaves any un-notified WAIT un-notified, which
   * is correct - there is no longer a user-visible session to stall.
   */
  const handleSessionShutdown = (event: unknown) => {
    if (asRecord(event)?.reason !== "reload") retireStream("shutdown");
    clearStreamHooks();
    streamRequestOpen = false;
    enrollment = undefined;
    objective = undefined;
    if (pin) mountPin();
    inputFence++;
    cancelWaitVerification();
    forgetInputs();
    userStopLatched = false;
    lastIdleNudgeAt = 0;
    idleNudgeSession = "";
    observedRuns = new Map();
    provenance = new Map();
    currentOwnerRuns = new Set<string>();
    ledgerSession = "";
    // FEATURE 3: invalidate outstanding callbacks, clear every timer, and release
    // only THIS registration's verified lock. The persisted snapshot is preserved
    // so the reminders survive the restart; re-minting the fence means a callback
    // that escaped the clear cannot submit.
    registrationToken = mintRegistrationToken();
    clearAllTaskTimers();
    releaseOwnership(ownedStore);
    ownedStore = null;
    ownershipState = "no_session";
    tasks = new Map();
  };

  // Native extension commands run before input and have no invoker identity. Keep
  // enrollment in the source-bearing path all the way to the delivered turn.
  const verifyResume = (ctx: SupervisorContext, controls: Controls, previous: string) => {
    const project = controls.project?.();
    if (continuationDisabled || xdevOwnsTurn() || preparing ||
        childWatch || pendingRecovery || compactedChildRecovery || selectedSendsThisTurn.size || !project?.suspended || project.request !== previous || (streamRequestOpen && !project.exited) ||
        !controls.resume || !controls.canResume?.(previous)) throw Error("Check /streams and the original receipts.");
    const fenced = () => ctx.sessionManager!.getBranch!().findLast(raw => {
      const e = asRecord(raw), d = asRecord(e?.data);
      return e?.type === "custom" && d?.session === currentSessionId && d.request === previous &&
        (e.customType === CLOSED_REQUEST || e.customType === INTERRUPTED_REQUEST || e.customType === STREAM_FAILURE);
    });
    // An exit leaves no closing entry. The bus has already paused that project; end its request the same way as Esc.
    if (project.exited && !fenced()) {
      if (wakeRequest() === previous) { streamRequestOpen = false; userStopLatched = true; }
      api.appendEntry?.(INTERRUPTED_REQUEST, { session: currentSessionId, request: previous });
    }
    if (!fenced()) throw Error("Cannot verify the previous request's closure on this branch.");
    previousWritersClosed(ctx, previous);
  };
  const observeInput = (raw: unknown, ctx: SupervisorContext): SupervisorHandlerResult | void => {
    const event = asRecord(raw);
    const paused = typeof event?.text === "string" && !slashCommand.test(event.text) && event.source !== "extension" ? pmControls(ctx) : undefined;
    if (typeof event?.text === "string" && paused?.project?.()?.suspended) {
      const previous = paused.project()!.request, images: unknown[] = Array.isArray(event.images) ? [...event.images] : [];
      try {
        if (event.streamingBehavior || !isIdle(ctx) || ctx.hasPendingMessages?.() !== false || compacting || resumeInput ||
            !api.appendEntry || !ctx.sessionManager?.getBranch) throw Error("The PM is busy. Send it again when idle.");
        verifyResume(ctx, paused, previous);
        resumeInput = { text: event.text, images, session: currentSessionFile, manager: ctx.sessionManager, controls: paused,
          previous, generation: wakeRequest() };
        inputSources.set(images, event.source === "rpc" ? "rpc" : "interactive");
        inputFence++; notified = false;
        return { action: "transform", text: event.text, images };
      } catch (error) {
        ctx.ui?.notify(`Project still paused: ${error instanceof Error ? error.message : error}`, "warning");
        paused.hear?.(event.text, images);
        return { action: "handled" };
      }
    }
    if (typeof event?.text === "string" && /^\/xdev(?:\s|$)/.test(event.text)) {
      try {
        if (event.source !== "interactive" || event.streamingBehavior || (event.images !== undefined && !(Array.isArray(event.images) && !event.images.length))) throw Error("Use /xdev from an idle root TUI, without attachments.");
        commandRoot(ctx, true);
        const words = event.text.slice(6);
        if (!words.trim() || words.includes("\0")) throw Error("Use /xdev <original request>.");
        if (resumeInput || submitted || preparing || enrollment) throw Error("Another enrollment is pending; nothing was submitted.");
        const { repo, route } = projectRoot(ctx.cwd), bound = boundPin(ctx), gate = bound && openGate(bound, env.xdevRoot);
        if (gate || objective) {
          const active = gate ? { repo: gate.goal.repo, objective: gate.goal.request } : objective!;
          const closed = gate ? gate.state.outcome === "delivered" : wakeRequestClosed();
          if (active.repo === repo && active.objective === words) {
            if (closed) ctx.ui?.notify("Already closed; nothing was submitted.", "info");
            else { if (!gate) verifyWorkspace(objective!); resumeObjective(ctx); }
            return { action: "handled" };
          }
          if (!closed) throw Error("A different xdev objective is active; its goal and workspace were left unchanged.");
        }
        workspaceVacant(repo, words);
        previousWritersClosed(ctx);
        const images: unknown[] = [];
        submitted = { text: event.text, objective: words, repo, route, session: sessionTranscriptPath(ctx), images };
        inputSources.set(images, "interactive");
        inputFence++; notified = false;
        // Keep the slash prefix so a request starting with /skill: or another template stays literal.
        return { action: "transform", text: event.text, images };
      } catch (error) { ctx.ui?.notify(String(error), "error"); return { action: "handled" }; }
    }
    if (event?.source !== "extension") { notified = false; inputFence++; submitted = undefined; resumeInput = undefined; }
    if (typeof event?.text !== "string" || event.streamingBehavior || (event.images !== undefined && !Array.isArray(event.images))) return;
    const source = event.source;
    if (source !== "extension" && source !== "interactive" && source !== "rpc") return;
    // Preserve all preceding transforms and every attachment; the copy itself is
    // the token, never an extra image, a hidden string, or a change to a command.
    const images = [...(event.images ?? [])];
    inputSources.set(images, source);
    if (event.source === "interactive" && enrollment && event.text === enrollment.config.request && !images.length) armTokens.set(images, enrollment);
    return { action: "transform", text: event.text, images };
  };

  const handleBeforeAgentStart = (raw: unknown, ctx: SupervisorContext) => {
    const event = asRecord(raw);
    const type = event?.messageType === "custom" && asRecord(event.message)?.customType;
    startingTicket = type === BOUND_WAKE_TYPE ? asRecord(event?.message)?.content : undefined;
    answerOnly = false;
    if (type === QUESTION || type === ANSWER) {
      const token = ctx.sessionManager && streamAnswers.get(ctx.sessionManager);
      if (token && token === asRecord(asRecord(event?.message)?.details)?.token) {
        answerOnly = type === QUESTION;
        return;
      }
    }
    streamSummary = (type === UPDATES || type === CHAT) &&
      !!ctx.sessionManager && streamRoles.get(ctx.sessionManager)?.role === "pm";
    if (streamSummary) { notified = false; boundaryVeto = false; return; }
    const images = event?.messageType === "user" ? event.images : undefined;
    startingArm = Array.isArray(images) ? armTokens.get(images) : undefined;
    startingInput = Array.isArray(images) ? inputSources.get(images) : undefined;
    startingSlash = submitted && images === submitted.images && event?.prompt === submitted.text && submitted.session === sessionTranscriptPath(ctx) ? submitted : undefined;
    if (Array.isArray(images)) inputSources.delete(images);
    const human = startingInput === "interactive" || startingInput === "rpc", controls = human ? pmControls(ctx) : undefined;
    startingHuman = human && typeof event?.prompt === "string" ? { controls, prompt: event.prompt, images: !!(images as unknown[]).length } : undefined;
    startingResume = resumeInput && images === resumeInput.images && event?.prompt === resumeInput.text && controls === resumeInput.controls ? resumeInput : undefined;
    if (event?.messageType === "user" && startingInput !== "extension") declarePrepare(startingSlash?.route === "intake");
    if (event?.messageType === "user" && startingInput !== "extension" && (enrollment || checkRegistered)) {
      // Pi freezes the provider-visible declaration in _prepareRun, before the
      // delivered message. Stage the schema only; execute still needs the pin
      // created after the delivered, verbatim text is witnessed and sealed.
      declareCheck(!!startingArm && startingArm === enrollment && enrollment.session === sessionTranscriptPath(ctx) &&
        rootSession(ctx) && event.prompt === startingArm.config.request);
    }
    // A stale bound wake may start an idle run. Its validation at message_start
    // must precede any change to the replacement request's selection or watchdog.
    if (event?.messageType === "custom") {
      const message = asRecord(event.message);
      if (message?.customType === BOUND_WAKE_TYPE || message?.customType === "subagent_supervisor_request" ||
          message?.customType === "subagent-notify") return; // message_start checks exact ownership before changing wake state
    }
    // A run starts with this user message before the agent drains either queue.
    // The next genuine delivery, not merely starting, ends the receipt watch.
    clearWakeSelection();
    boundaryVeto = false;
    cancelWaitVerification(false);
  };

  const handleMessageStart = (event: unknown, ctx: SupervisorContext) => {
    const message = asRecord(asRecord(event)?.message);
    if (displayUpdate(message)) return;
    if (message?.role === "custom" && message.customType === BOUND_WAKE_TYPE && asRecord(message.details)?.project !== undefined) {
      const trigger = startingTicket !== undefined && startingTicket === message.content;
      startingTicket = undefined;
      if (!quiet?.ticket || !currentBoundWake(message, true)) {
        // Abort only a run this stale ticket started, never the work ahead of it in Pi's queue.
        if (trigger) { answerOnly = true; ctx.abort?.(); }
        return;
      }
      deliveredTicket = quiet.ticket;
      noteQuiet(quiet.key, quiet.level);
    }
    queuedGateBoundary = false;
    gateDraft = false;
    if (message?.role === "custom" && (message.customType === QUESTION || message.customType === ANSWER)) {
      const token = ctx.sessionManager && streamAnswers.get(ctx.sessionManager);
      if (token && token === asRecord(message.details)?.token) {
        streamSummary = answerOnly = message.customType === QUESTION;
        if (!answerOnly) { boundaryVeto = false; newProjectFact(); }
      }
      return;
    }
    if (message?.role === "custom" && (message.customType === UPDATES || message.customType === CHAT)) {
      streamSummary = !ctx.sessionManager || streamRoles.get(ctx.sessionManager)?.role !== "pm" || passiveUpdate(message);
      chatTurn = message.customType === CHAT;
      return;
    }
    if (message?.role === "user" || message?.role === "custom") streamSummary = chatTurn = false;
    if (observeTaskWake(message)) return;
    if (message?.role === "toolResult") noteChildActivity();
    if (observeChildDelivery(message, true)) {
      resetReminderTurn();
      cancelWaitVerification();
      return;
    }
    if (message?.role !== "user") return;
    const source = startingInput, arm = enrollment, slash = submitted, resume = resumeInput;
    // Pi appends size hints to the text of a prompt with images.
    const delivered = messageText(message);
    const intact = !!startingHuman && (delivered === startingHuman.prompt || (startingHuman.images && delivered.startsWith(`${startingHuman.prompt}\n\n`)));
    const interactive = (source === "interactive" || source === "rpc") && intact && startingHuman!.controls === pmControls(ctx);
    const human = interactive ? startingHuman?.controls : undefined;
    const exact = resume && resume === startingResume && resume.controls === human && resume.manager === ctx.sessionManager &&
      resume.session === currentSessionFile;
    startingInput = startingHuman = startingResume = undefined;
    if (source !== "extension") { enrollment = undefined; submitted = undefined; resumeInput = undefined; }
    if (resume) {
      try {
        if (!exact || pin || objective || arm || slash || preparing || compacting || ctx.signal?.aborted || ctx.hasPendingMessages?.() !== false ||
            resume.generation !== wakeRequest()) throw Error("Interactive Stream input did not match the delivered request or live PM.");
        verifyResume(ctx, resume.controls, resume.previous);
      } catch (error) { ctx.ui?.notify(String(error), "error"); ctx.abort?.(); return; }
    }
    // A bare user message from Pi's streaming queues has no source token. It can
    // replace the objective but cannot claim old authority or undo an interruption.
    if (resume) {
      // Close the old wake generation exactly once, without retiring the project.
      streamRequestOpen = false;
      if (!wakeRequestClosed() && wakeRequest() === resume.previous) retireScheduledWakes(ctx, true);
    } else if (source !== "extension") {
      const controls = pmControls(ctx);
      if (controls?.project?.()?.suspended) controls.retire("replaced");
      else retireStream("replaced");
    }
    noteSession(ctx);
    ledgerSession = sessionIdentity(ctx) || ledgerSession;
    if (source !== "extension" || (wakeRequestClosed() && !userStopLatched)) {
      retireScheduledWakes(ctx);
      if (source === "interactive" || source === "rpc") userStopLatched = false;
      clearObservedRuns(source !== "extension");
    }
    boundaryVeto = false;
    notified = false;
    resetReminderTurn();
    cancelWaitVerification();
    try {
      if (resume) { requireStreamGeneration(ctx); resume.controls.resume!(resume.previous, wakeRequest(), delivered); return; }
      human?.replaceHuman?.();
    } catch (error) {
      failStreamRequest(ctx);
      ctx.ui?.notify(`Stream admission failed: ${String(error)}`, "error"); ctx.abort?.(); return;
    }
    if (slash && source !== "extension") {
      try {
        if (source !== "interactive" || slash !== startingSlash || slash.session !== currentSessionId || !rootSession(ctx) ||
            deliveredUserText({ type: "message", message }) !== slash.text) throw Error("Original interactive /xdev input did not match the delivered request");
        const i: Intake = { repo: slash.repo, session: slash.session, request: wakeRequest(), objective: slash.objective, run: randomUUID(), route: slash.route };
        createWorkspace(i); api.appendEntry!(INTAKE_ENTRY, i); objective = i; declarePrepare(i.route === "intake");
        const label = i.route === "ordinary" ? "Ordinary xdev (no Git worktree; sealed delivery unavailable)" : "xdev intake";
        ctx.ui?.notify(`${label}: ${tracker(i.repo, i.objective)}`, "info");
      } catch (error) { declarePrepare(false); ctx.ui?.notify(`Xdev intake held: ${String(error)}`, "error"); ctx.abort?.(); }
      startingSlash = undefined;
      return;
    }
    if (!arm || source === "extension") return;
    const session = sessionTranscriptPath(ctx), request = wakeRequest(), fence = inputFence;
    if (source !== "interactive" || arm !== startingArm || arm.session !== session || !rootSession(ctx) || deliveredUserText({ type: "message", message }) !== arm.config.request) {
      declareCheck(false);
      ctx.ui?.notify("Enrollment canceled: the next delivered human request must match the verbatim contract exactly.", "error");
      ctx.abort?.();
      return;
    }
    return enrollGate(arm.config, { session, request }, env.xdevRoot).then(result => {
      if (fence !== inputFence || session !== currentSessionId || wakeRequest() !== request || ctx.signal?.aborted || userStopLatched) throw Error("Enrollment was superseded.");
      api.appendEntry!(GATE_ENTRY, result);
      mountPin(result);
    }).catch(error => { declareCheck(!!pin); ctx.ui?.notify(`Enrollment failed: ${String(error)}`, "error"); ctx.abort?.(); });
  };

  const handleSettled = (event: unknown, ctx: SupervisorContext) => {
    deliveredTicket = undefined;
    if (answerOnly) { answerOnly = streamSummary = false; return; }
    noteSession(ctx);
    const aborted = (event as { aborted?: boolean } | null)?.aborted === true;
    if (aborted && isCompactionAbort(ctx)) {
      compacting = true; // even a preparation failure emits session_compact_failed
      return;
    }
    compacting = false;
    if (!isTui(ctx)) {
      reconcileAndArm(); // Generic reminders also run on noninteractive surfaces.
      return;
    }
    ledgerSession = sessionIdentity(ctx) || ledgerSession;
    const messages = projectedFromView(ctx);
    for (const message of messages) observeChildDelivery(message);
    const last = lastProjectedMessage(messages, true);
    const failed = modelTurnState(messages) === "failed", chat = chatTurn && !aborted;
    chatTurn = false;
    if (!pin && !objective && (streamSummary ? aborted || boundaryVeto || failed : chat && failed)) {
      streamSummary = boundaryVeto = false; reconcileAndArm(); return;
    }
    if (aborted) latchUserStop();
    if (failed && !aborted && providerOutage(messages, ctx)) {
      const known = outage?.request === wakeRequest();
      noteOutage(known ? outage!.level : 0);
      boundaryVeto = false;
      reconcileAndArm(); cancelWaitVerification();
      if (!known) notify(event);
      return;
    }
    if (outage && !failed) noteOutage();
    let decision: ReturnType<typeof turnDecision>;
    try {
      decision = turnDecision(last, ctx);
    } catch {
      failStreamRequest(ctx);
      cancelWaitVerification();
      notify(event);
      return;
    }
    const veto = boundaryVeto || aborted || userStopLatched || !completedTurn(messages, last, ctx);
    if (veto && !userStopLatched) failStreamRequest(ctx);
    const passive = passiveSummary(decision);
    streamSummary = false;
    if (!veto && passive) { reconcileAndArm(); return; }
    if (queuedGateBoundary && !veto) return; // Pi may already be draining the replacement; its delivery owns this boundary.
    return withGate(decision, ctx, veto || !!pendingRecovery, gated => {
      const { marker, stop, repair, replyDue, explicitWait, child, unverifiedUser, gateHold } = gated;
      // Pi is idle by now. Retire this turn's bookings before the pump can submit a due check.
      if (stop || veto) retireScheduledWakes(ctx, stop || aborted || userStopLatched,
        veto ? "failed" : marker?.status === "blocked" ? "blocked" : gated.project && marker?.status === "done" ? "delivered" : "closed");
      if (!veto && gated.pause && gated.project && !sameFacts(gated.project)) noteQuiet(gated.project);
      const reminderSent = reconcileAndArm();
      boundaryVeto = false;
      if (veto || stop || continuationDisabled || wakeRequestClosed()) {
        cancelWaitVerification();
      } else {
        if (pendingRecovery) return;
        if (hasPendingMessages(ctx) || reminderSent) { cancelWaitVerification(); return; }
        const mayPark = canPark(gated);
        if (mayPark && hasScheduledWake(ctx)) { cancelWaitVerification(); return; }
        const proof = explicitWait ? child : mayPark ? pendingChildWake(ctx) : null;
        if (proof || explicitWait) {
          verifyWait(event, ctx, proof, provenance);
          return;
        }
        cancelWaitVerification();
        if ((mayPark && hasStreamWait(ctx)) || (gateHold && gateDraft)) return;
        if (decision.held) { failStreamRequest(ctx); notify(event); return; }
        if (gated.pause) return;
        if (mayPark && !marker && handBackToPM(ctx, last, true)) {
          retireScheduledWakes(ctx, true);
          return;
        }
        if (replyDue ? sendRecovery(event, ctx, replyDue)
          : maybeNudgeIdleContinue(event, ctx, gateHold ?? (repair ? buildRepairEntry(repair).content : idlePrompt(!!gated.project)), gated.project)) return;
      }
      if (!veto && stop && quietHandoff(ctx, marker)) return;
      notify(event, unverifiedUser ? "unverified-escalation" : "attention", markerProblemFor(last, marker));
    });
  };

  // Subscribe to the two observed-run topics ONCE. Doing it before the handler
  // registrations below keeps the ledger fed from the very first event a host
  // emits, and doing it through the same `api` object keeps it authoritative.
  observeRunEvents();

  // Fence deferred callbacks from an earlier compaction window.
  let compactionGeneration = 0;

  /**
   * Reopen the window after a terminal compaction event, one macrotask later.
   *
   * `compacting` is deliberately NOT cleared synchronously in the terminal-event
   * handler, nor in a microtask: the runner AWAITS each handler and the host
   * clears its compaction abort controller only after that await resolves, so a
   * microtask queued inside the handler drains too early and a send would be
   * refused. A macrotask runs after the emit and the host's cleanup.
   *
   * At the check, the window is reopened ONLY when the live context's idle
   * predicate reports ready (the host can accept a send). If readiness is
   * unavailable or false, the window stays OPEN and the reminder is retained
   * until a later real settlement or lifecycle reactivation - never polled. The
   * captured generation fences a superseded check so it cannot reopen a window
   * opened by a newer compaction.
   */
  const closeCompactionWindow = (event: unknown, ctx: SupervisorContext) => {
    const generation = compactionGeneration;
    const capturedRegistration = registrationToken;
    // A REAL macrotask (not the injected timer seam): the readiness check must
    // land after the awaited emit and the host's own `_clearManualCompactionState`
    // continuation, both of which are on the microtask/await chain. A fake-clock
    // timer would be runnable inside the emit by a test that drives the clock.
    setTimeout(() => {
      if (generation !== compactionGeneration) return; // superseded by a newer window
      if (capturedRegistration !== registrationToken) return; // superseded registration
      // READINESS GATE (fail-closed). The contract requires a LIVE idle predicate
      // before reopening: "require live idle predicate before reopening". If the
      // host exposes no `isIdle`, we cannot PROVE the host can accept a send, so
      // the window must stay OPEN rather than fall through and deliver into a
      // context we never verified. Falling through here was a fail-OPEN defect:
      // a context without `isIdle` reopened the gate and submitted the reminder
      // anyway. Retaining is the safe direction - a later real settlement or
      // lifecycle reactivation reopens the window (no polling, no loss).
      if (typeof ctx?.isIdle !== "function") return; // retain: no live predicate to prove readiness
      let idle = false;
      try {
        idle = ctx.isIdle();
      } catch {
        idle = false;
      }
      if (!idle) return; // retain: a real settlement or lifecycle reactivation reopens
      compacting = false;
      if (!reconcileAndArm()) resumeChildRecovery(ctx);
    }, 0);
    return undefined;
  };

  api.on("tool_call", raw => {
    if (objective?.route === "intake" && !pin && !intakeReads.includes(String(asRecord(raw)?.toolName)))
      return { block: true, reason: "Parent-only /xdev intake: inspect with read, ls, find or grep, then select a route with xdev_prepare before edits, shell commands or child launches." };
  });
  api.on("context", (event, ctx) => {
    const filtered = filterDeliveries(event);
    const bound = boundPin(ctx);
    if (!bound && !objective) return filtered;
    const source = filtered?.messages ?? asRecord(event)?.messages;
    if (!Array.isArray(source)) return filtered;
    let content: string;
    try {
      if (bound) content = openGate(bound, env.xdevRoot).projection();
      else { verifyWorkspace(objective!); content = intakePrompt(objective!); }
    }
    catch (error) { content = `Xdev integrity hold: ${String(error)}. Do not mutate or deliver on this basis.`; }
    // Per-model-call suffix only. The verbatim goal survives compaction without
    // polluting Direct, becoming a new user request, or growing the journal.
    const messages = source.filter(m => !(m?.role === "custom" && m.customType === GATE_SUFFIX));
    messages.push({ role: "custom", customType: GATE_SUFFIX, content, display: false, timestamp: now() });
    return { messages };
  });
  api.on("session_start", handleSessionStart);
  api.on("session_tree", handleSessionTree);
  api.on("session_shutdown", handleSessionShutdown);
  // A manual compaction interrupt can open the window before this event; Pi's
  // terminal events defer reopening until idle, including preparation failures.
  api.on("session_before_compact", () => {
    compacting = true;
    compactionGeneration += 1;
    return undefined;
  });
  api.on("session_compact", closeCompactionWindow);
  api.on("session_compact_failed", closeCompactionWindow);
  api.on("input", observeInput);
  api.on("before_agent_start", handleBeforeAgentStart);
  api.on("message_start", handleMessageStart);
  api.on("tool_execution_start", observeChildCall);
  api.on("agent_before_settle", handleBeforeSettle);
  api.on("ui_prompt_start", handleAttention);
  api.on("agent_settled", (event, ctx) => {
    const settle = ctx?.sessionManager && streamSettles.get(ctx.sessionManager);
    const request = wakeRequest();
    const result = handleSettled(event, ctx);
    if (!settle) return result;
    if (result instanceof Promise) return result.finally(() => settle(request));
    settle(request);
    return result;
  });
}

/** Read the session branch, for events that carry no context of their own. */
function projectedFromView(ctx: SupervisorContext | undefined): unknown[] {
  try {
    const projection = ctx?.sessionManager?.buildSessionProjection?.();
    const messages = projection?.messages;
    return Array.isArray(messages) ? messages : [];
  } catch {
    return [];
  }
}

/**
 * Read the persisted session entries, for restoring provenance on reload.
 *
 * Prefers the current BRANCH so a reloaded session recovers only what its own
 * branch records, falling back to the whole entry list when no branch reader
 * exists. A throwing or absent reader yields an empty list, which restores
 * nothing and so can only make a later WAIT unverified.
 */
function readSessionEntries(view: ReadonlySessionView | undefined): unknown[] {
  try {
    if (typeof view?.getBranch === "function") {
      const branch = view.getBranch();
      if (Array.isArray(branch)) return branch;
    }
    if (typeof view?.getEntries === "function") {
      const entries = view.getEntries();
      if (Array.isArray(entries)) return entries;
    }
    return [];
  } catch {
    return [];
  }
}

/** Pi extension factory (default export). */
export default function sessionSupervisorExtension(pi: SupervisorApi): void {
  registerSessionSupervisor(pi);
}
