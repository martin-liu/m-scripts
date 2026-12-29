import type { Owner } from "./store.ts";

/** Pi reloads extensions separately. Share live hooks by session manager, never persisted grants. */
export const CHAT = "streams:chat";
export const UPDATES = "streams:updates";
export const DISPATCH = "streams:dispatch";
export const QUESTION = "streams:question";
export const ANSWER = "streams:answer";

function shared<T>(name: string): WeakMap<object, T> {
  return (globalThis as any)[Symbol.for(`pi:streams:${name}`)] ??= new WeakMap();
}

// The supervisor owns request identity, delivery verification and holds that block the inbox.
export const streamRequests = shared<() => { request: string; active: boolean }>("requests");
export const streamRechecks = shared<(request: string, key: string, quietMs: number, missed: boolean) => void>("rechecks");
export const streamStarts = shared<() => void>("starts");
export const streamContinuations = shared<(message: unknown) => boolean>("continuations");
export const streamHolds = shared<() => string | undefined>("holds");
export const streamWaitInfo = shared<() => { kind: string; due?: number } | undefined>("wait-info");
// A busy shutdown can leave a live token behind. Only the same Pi manager can finish releasing it.
export const streamReleases = shared<Owner>("releases");
// The bus owns the live role, pm waits (which must NOT block the inbox) and stream settlement.
export const streamControls = shared<{
  coordinating?: (request: string) => boolean;
  progress?: (request: string, waking?: boolean) => string | undefined;
  project?: () => { request: string; suspended: boolean; exited: boolean } | undefined;
  canResume?: (request: string) => boolean;
  hear?: (text: string, images?: any[]) => void;
  resume?: (previous: string, request: string, text: string) => void;
  retire: (reason: string) => void;
  replaceHuman?: () => void;
}>("controls");
export const PM = "pm";
// A pasted path such as /Users/me/log is a message, not a command.
export const slashCommand = /^\/[\w:.-]+(?:\s|$)/;
export function streamRole(stream: string) { return stream === PM ? "pm" : "stream"; }
export function streamLabel(stream: string) { return stream === PM ? "PM" : stream; }
export const streamRoles = shared<{ role?: ReturnType<typeof streamRole>; menu: boolean }>("roles");
export const streamWaits = shared<(request: string) => boolean | "question">("waits");
export const streamCanAsk = shared<() => boolean>("can-ask");
/** Live project or contract work stopped by a provider error that may pass by itself, unlike a login, quota or request problem. */
export const streamTransient = shared<(message: unknown, request: string) => boolean>("transient");
/** True while a provider outage holds this request. The supervisor retries it with backoff. */
export const streamOutages = shared<(request: string) => boolean>("outages");
/** Any armed scheduled task, including reminders unrelated to a contract. They only fire while the session is open. */
export const streamTimers = shared<() => boolean>("timers");
export const streamAnswers = shared<string>("answers");
export const streamSettles = shared<(request: string) => void>("settles");
// Probe before settlement; commit only after the supervisor has ruled out other wake owners.
export const streamHandbacks = shared<(request: string, commit: boolean) => boolean>("handbacks");
// Only the live bus can certify a terminating tool batch. Never trust a transcript flag.
export const streamParks = shared<{ request: string; call: string; quiet?: string }>("parks");
export const streamOracle = shared<() => string | undefined>("oracle");
export const streamStops = shared<string>("stops");
