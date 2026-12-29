/** Frozen delegation and the small, explicitly shared subset of a stream's state. IDs are 1-based and append-only. */
export type Contract = { goal: string; deliverable: string; scope: string; accept: string[]; needs?: string[]; oracle?: boolean };
export type Patch = { done?: number[]; add?: string[]; current?: number; next?: string; evidence?: string[]; lessons?: string[];
  waitingFor?: string; checkAt?: number; coordinate?: string };
export type Card = { rev: number; todo: string[]; done: number[]; current?: number; evidence: string[]; lessons: string[];
  next?: string; waitingFor?: string; checkAt?: number; coordinate?: string; updates: string[];
  question?: number; answerIndex?: number; pmWait?: boolean };
export type Assignment = { contract: Contract; card: Card; autonomous: boolean; goal?: string;
  reply?: { question: number; fact: string; status: "saved" | "presented" | "settled unseen" } };
export type SendOptions = { contract?: Contract; afterResult?: number; gap?: string; basis?: string };
export type Decision = { result: number; disposition: string; basis: string; gap?: string; conclusion?: string; oracleNotRequired?: string };

// Index the actual request, not the PM's paraphrase. These are review units, not inferred instructions.
export function obligations(request: string) {
  return request.split(/\n+|(?<=[。！？；;])|(?<=[.!?])\s+/u).map(s => s.trim()).filter(Boolean);
}

// A registration reminder, not a budget parser. Never infer the owner, cap or authority.
// Only flag an explicit pooled read limit with one unambiguous project file in the same clause.
export function sharedReads(clauses: string[]) {
  return clauses.flatMap(clause => {
    if (!/所有参与者|全体|跨轨|所有轨|合计|共享(?:读取|查阅|预算|额度)|\b(?:(?:shared|combined) (?:reads?|limit|budget|allowance)|across (?:all )?(?:streams|agents)|in total)\b/i.test(clause) ||
        !/读取|查阅|\breads?\b/i.test(clause) || !/最多|限制|上限|一次|\b(?:once|limit|at most|budget)\b/i.test(clause)) return [];
    const files = [...new Set(clause.match(/[\w./-]+\.[a-z][\w-]*/gi))];
    return files.length === 1 && !files[0].startsWith("/") && !files[0].includes("..") && !clause.includes("://") ? files : [];
  });
}

const kind = Symbol.for("TypeBox.Kind");
const string = { [kind]: "String", type: "string", minLength: 1 };
const integer = { [kind]: "Integer", type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const ids = { [kind]: "Array", type: "array", items: integer, minItems: 1, uniqueItems: true };
const strings = { ...ids, items: string };
export const contractSchema = { [kind]: "Object", type: "object", additionalProperties: false,
  properties: { goal: string, deliverable: string, accept: strings, needs: { ...strings, description: "Name known dependencies and who provides them, e.g. data: v3 manifest." },
    scope: { ...string, description: "Ownership, applicable category-wide scope and binding boundaries only. Name the affected operation and duration of each local limit. Examples are not caps; contracts grant no protected authority." },
    oracle: { [kind]: "Boolean", type: "boolean", description: "Only for a binding independent Oracle requirement, not a PM preference. A witnessed stream run proves completion, not the verdict." } },
  required: ["goal", "deliverable", "scope", "accept"] };
export type Note = { action: "ask" | "inform" | "reply"; target: string; text: string } | { action: "wait"; target: string; text?: "" };
export const noteFields = {
  action: { ...string, enum: ["ask", "inform", "reply", "wait"] },
  target: { ...string, description: "ask/inform: stream name or pm. reply: received Q ID. wait: Q ID returned by your ask. Never guess an ID." },
  text: { [kind]: "String", type: "string", description: "Required plain text (1 KiB) except for wait; omit when waiting." },
};
// Reject mixed calls before Pi echoes the obsolete arguments back as a template.
export function noteArguments(input: unknown) {
  const n = input as Note;
  if (!n || !noteFields.action.enum.includes(n.action) || Object.keys(n).some(k => !Object.hasOwn(noteFields, k)))
    throw Error('Not sent. Choose one action. For a status question use only {"action":"ask","target":"api","text":"What stage is confirmed?"} with the actual stream and question. Never guess a Q ID.');
  return n;
}
export function validateNote(n: Note) {
  noteArguments(n);
  const plain = (v: unknown) => text(v) && Buffer.byteLength(v) <= 1024 && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v);
  if (!plain(n.target)) throw Error("Supply a stream name, pm or the matching Q ID.");
  if ((n.action === "reply" || n.action === "wait") && !/^Q[1-9]\d{0,14}$/.test(n.target))
    throw Error("Target the received question ID for reply or your own question ID for wait (Q number).");
  if (n.action === "wait" ? n.text !== undefined && n.text !== "" : !plain(n.text))
    throw Error("Supply 1 KiB or less of nonempty plain text for ask, inform or reply. Omit text for wait.");
}
export const checkpointFields = {
  revision: { ...integer, minimum: 0, description: "Observed revision, not the next one. Each dispatch starts at 0. Omit to use the projected revision." },
  done: { ...ids, description: "Verified completed IDs with evidence. ID 1 is the deliverable; keep it open while blocked." }, add: strings,
  current: { ...integer, description: "Next actionable unfinished ID. Omit on completion or with waitingFor." },
  waitingFor: { ...string, description: "Only if all open items are blocked: dependency and release condition." },
  next: string, evidence: strings, lessons: strings, checkAt: integer, coordinate: { ...string, description: "Ask the PM one current question about a changed cross-stream dependency, goal conflict or required project decision (including scope). State the decision needed and evidence. Replaces the previous question; do not rephrase to re-ask. Not local progress, fixes or specialist questions." } };
export type Check = Omit<Decision, "disposition"> & { action: "accept" | "pending" };
export const decisionFields = { result: integer, action: { ...string, enum: ["accept", "pending"] }, basis: string,
  gap: { ...string, description: "Only for pending: what remains unresolved." },
  conclusion: { ...string, description: "Only for accept, when the whole stream is finished: the answer in one or two sentences for the stream list. First compare the evidence with the user's own words. Omit while more work is due on this stream." },
  oracleNotRequired: { ...string, description: "Only for accept if the user mentioned Oracle but did not require it, explain why. Never waive a required review." } };
export function decision(input: Check): Decision {
  const { action, ...fields } = input;
  if (Object.keys(input).some(k => !Object.hasOwn(decisionFields, k)) ||
      (action === "accept" ? "gap" in fields : action !== "pending" || "conclusion" in fields || "oracleNotRequired" in fields))
    throw Error("Use accept, with a conclusion if the stream is finished, or pending with a gap. Do not mix their fields.");
  return { ...fields, disposition: action === "accept" ? "accepted" : "pending" };
}
export const text = (s: unknown): s is string => typeof s === "string" && !!s.trim() && !s.includes("\0");
const list = (a: unknown) => Array.isArray(a) && a.length && a.every(text);
const checkSize = (data: unknown) => { if (Buffer.byteLength(JSON.stringify(data)) > 8192) throw Error("Contract and checkpoint each have an 8 KiB limit."); };
export function assignment(input?: Contract): Assignment {
  const c = input ?? { goal: "Answer the original handoff only", deliverable: "Requested response", scope: "Original handoff only",
    accept: ["Answer or verify as requested"] };
  for (const k of ["goal", "deliverable", "scope"] as const) if (!text(c[k])) throw Error(`Missing contract ${k}.`);
  if ("current" in c || "todo" in c) throw Error("Omit todo and current. The stream plans execution.");
  if (!list(c.accept) || (c.needs !== undefined && !list(c.needs))) throw Error("Expected nonempty contract items.");
  const contract = { goal: c.goal, deliverable: c.deliverable, scope: c.scope, accept: c.accept, needs: c.needs, oracle: c.oracle };
  checkSize(contract);
  const a = { contract, autonomous: !!input, card: { rev: 0, todo: [c.deliverable], current: 1, done: [], evidence: [], lessons: [], updates: [] } };
  validateCard(a); return a;
}
export function remaining(c: Card) { return c.todo.map((_, i) => i + 1).filter(id => !c.done.includes(id)); }
function essential({ contract: c, card: s }: Assignment) {
  return `Goal: ${c.goal}\nDeliver: ${c.deliverable}\nScope: ${c.scope}${c.oracle ? "\nRequired before DONE: consult your own Oracle independently on the deliverable in this dispatch. Report the verdict and evidence. Prior runs do not count." : ""}\nRevision ${s.rev}; open IDs: ${remaining(s).join(",") || "none"}; current: ${s.current ? `${s.current}. ${s.todo[s.current - 1]}` : s.waitingFor || "verify and report"}`;
}
export function validateCard(a: Assignment) {
  checkSize(a.card);
  if (Buffer.byteLength(essential(a)) > 1800) throw Error("Shorten the goal, scope or current task to fit the 2 KiB working context.");
}
export function compact(a: Assignment) {
  const { contract: c, card: s } = a;
  let summary = essential(a), facts = false;
  const question = s.question ? { id: s.question, question: s.coordinate, answerIndex: s.answerIndex } : undefined;
  for (const [label, data] of Object.entries({ "PM question": question, "PM facts (not permissions)": s.updates, Accept: c.accept, Needs: c.needs,
    Wait: s.waitingFor, Next: s.next, Evidence: s.evidence, Lessons: s.lessons, Todo: s.todo })) {
    if (!data || (Array.isArray(data) && !data.length)) continue;
    const line = `\n${label}: ${JSON.stringify(data)}`;
    if (Buffer.byteLength(summary + line) > 1950) return { summary: `${summary}\nMore items: read stream_checkpoint({}) before acting.`, facts };
    summary += line;
    if (data === s.updates) facts = true;
  }
  return { summary, facts };
}
export function merge(a: Assignment, patch: Patch, now: number) {
  const s = a.card, before = JSON.stringify([s.done, s.evidence, s.lessons]);
  for (const k of ["next", "waitingFor", "coordinate"] as const) if (patch[k] !== undefined && !text(patch[k])) throw Error(`Invalid ${k}`);
  for (const [key, values] of [["todo", patch.add], ["evidence", patch.evidence], ["lessons", patch.lessons]] as const) {
    if (values === undefined) continue;
    if (!list(values)) throw Error(`Invalid ${key}`);
    for (const value of values) if (!s[key].includes(value.trim())) s[key].push(value.trim());
  }
  for (const id of patch.done ?? []) {
    if (!Number.isSafeInteger(id) || !s.todo[id - 1]) throw Error("Unknown done item.");
    if (!s.done.includes(id)) s.done.push(id);
  }
  const open = remaining(s), old = s.current;
  if (patch.current !== undefined && !open.includes(patch.current)) throw Error("current must identify an unfinished item. Omit it when all items are done.");
  if (patch.current && patch.waitingFor) throw Error("Omit current when all work is blocked; otherwise omit waitingFor and continue ready work.");
  if (patch.waitingFor && !open.length) throw Error("No remaining work to wait for.");
  if (patch.waitingFor || patch.current || !open.length || s.pmWait || (a.autonomous && patch.coordinate)) s.waitingFor = patch.waitingFor;
  s.current = s.waitingFor ? undefined : patch.current ?? (old && open.includes(old) ? old : open[0]);
  if (old !== s.current || !open.length) s.next = undefined;
  if (patch.next) s.next = patch.next;
  const progress = before !== JSON.stringify([s.done, s.evidence, s.lessons]);
  if (progress) s.checkAt = undefined;
  if (patch.checkAt !== undefined) {
    if (s.checkAt || !Number.isSafeInteger(patch.checkAt) || patch.checkAt <= now || patch.checkAt > now + 3_600_000 || !s.evidence.length)
      throw Error("Use one checkAt within the next hour with a run/evidence reference per milestone.");
    s.checkAt = patch.checkAt;
  }
  if (patch.coordinate) {
    if (!a.autonomous && !progress && !patch.waitingFor) throw Error("Escalation needs a changed dependency or evidence.");
    s.coordinate = patch.coordinate.trim();
  }
  s.pmWait = (a.autonomous && !!patch.coordinate && !!patch.waitingFor) || undefined;
  s.rev++; validateCard(a); return progress;
}
/** Project evidence, not the stream's internal work breakdown or trial history. */
export function delivery({ contract, card, autonomous, reply }: Assignment, declared?: string) {
  const { evidence, waitingFor, coordinate, question, checkAt } = card;
  return { contract, autonomous, evidence, waitingFor, coordinate, question, reply, checkAt, unfinished: remaining(card).length,
    gaps: gaps({ contract, card, autonomous }, declared, true) };
}
export function gaps(a: Assignment, declared?: string, countOnly = false) {
  const c = a.card, open = remaining(c);
  return [!c.rev && "no checkpoint", !c.evidence.length && "no checkpoint evidence",
    open.length && `unfinished: ${countOnly ? open.length : open.join(",")}${declared === "DONE" ? " (conflicts with DONE)" : ""}`].filter(Boolean);
}
