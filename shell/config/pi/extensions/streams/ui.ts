/** Stream management is interactive only. Zellij is not the message transport. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { projectRoot } from "../session-supervisor/xdev-intake.ts";
import { messageText, readDeclaredMarker } from "../session-supervisor/marker.ts";
import { PM, streamLabel } from "./role.ts";
import { bounded, memberState, OVERDUE, type Owner, type Store, type StatusRow, type Stream } from "./store.ts";

/** W3 and w3 are the same stream. Other names are lower case. */
export function canonicalStream(input: string): string {
  const name = input.trim().normalize("NFC").toLowerCase();
  return /^[a-z]{1,3}\d+$/.test(name) ? name.toUpperCase() : name;
}
export function streamName(input: string): string {
  const name = canonicalStream(input);
  if (!name) throw Error("Stream name is required.");
  if (name === PM) throw Error(`The name ${name} is reserved.`);
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,63}$/u.test(name))
    throw Error("Start with a letter or number. Use up to 64 letters, numbers, dots, underscores or hyphens.");
  return name;
}

export function onlineStreams(rows: StatusRow[]) {
  return rows.filter(r => r.stream !== PM && r.live).map(r => r.stream);
}

function age(ms: number) {
  return ms < 60_000 ? `${Math.floor(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m`;
}

export function describeProject(p: ReturnType<Store["projectStatus"]>) {
  return [`Project: ${p.status}`, p.hold ?? (p.quietMs !== undefined && `quiet ${age(p.quietMs)}`),
    p.uncertain && "check original receipts; activity unknown"].filter(Boolean).join(" · ");
}

export function progress(r: StatusRow) {
  const parts = [], last = r.latest;
  if (r.activityAgeMs !== undefined && r.progressAgeMs !== undefined) {
    parts.push(`${r.item ? `item ${r.item} · ` : ""}activity ${age(r.activityAgeMs)} ago · reported progress ${age(r.progressAgeMs)} ago`);
    if (r.wait || r.due) parts.push(`${r.wait || "estimated check"}${r.due ? ` · ${new Date(r.due).toISOString()}` : ""}`);
    if (r.stalled) parts.push("possible stall");
  }
  if (r.active) parts.push(`started #${r.active}${!r.live || r.heartbeatAgeMs > OVERDUE ? "; outcome unknown" : ""}`);
  if (r.unknown) parts.push(`#${r.unknown} received; no historical report, check outcome`);
  if (r.unconfirmed) parts.push(`check delivery #${r.claimed} (${r.unconfirmed} unconfirmed)`);
  if (r.pending) parts.push(`${r.pending} queued for ${age(r.oldestPendingAgeMs ?? 0)} (next #${r.queued})`);
  if (r.unread) parts.push(`${r.unread} unread from result ${r.firstUnread}`);
  if (last) parts.push(`last result ${last.id}${last.dispatch ? ` for #${last.dispatch}` : ""}: ${last.outcome}${last.declared ? `, declared ${last.declared}` : ""} ${new Date(last.created).toISOString()}${last.previous ? " (previous session)" : ""}`);
  return parts.join(" · ");
}

export function describeState(r: StatusRow) {
  const state = memberState(r);
  const label = state === r.state ? `${state} ${age(r.stateAgeMs)}` : !r.live && r.state !== "idle" ? `${state} (last: ${r.state})` : state;
  return [label, progress(r)].filter(Boolean).join(" · ");
}

export function describe(r: StatusRow) {
  return `${streamLabel(r.stream)} · ${describeState(r)}`;
}

/** Status lines with titles, so a PM can tell streams apart after a restart or compaction. */
export function describeStreams(rows: StatusRow[], streams: Stream[]) {
  const known = new Map(streams.map(s => [s.name, s]));
  return [...rows.map(r => {
    const s = r.stream === PM ? undefined : known.get(r.stream);
    return s && s.status !== "new" ? `${describe(r)} · ${s.status}: ${s.title}` : describe(r);
  }), ...streams.filter(s => s.status === "open" && !rows.some(r => r.stream === s.name)).map(s => `${s.name} · not started · open: ${s.title}`)];
}

export function priority(r: StatusRow) {
  if (!r.live || r.unconfirmed || r.unknown || r.heartbeatAgeMs > OVERDUE || ["waiting", "blocked", "error", "interrupted", "needs review"].includes(r.state)) return 0;
  return r.unread || r.pending || r.state !== "idle" ? 1 : 2;
}

async function zellij(pi: ExtensionAPI, args: string[]) {
  const result = await pi.exec("zellij", ["action", ...args], { timeout: 5000 });
  if (result.code !== 0) throw Error(result.stderr || "Zellij action failed");
}

export type StreamMenu = { args: string; onRoster?: (names: string[]) => void; disable?: () => void };

export async function streamsMenu(pi: ExtensionAPI, ctx: ExtensionContext, db: Store, owner: Owner | undefined, menu: StreamMenu,
  attach: (group: string, stream: string) => void, leave: () => void) {
  const ui = ctx.ui;
  const join = /^join(?:\s+(\S+)(?:\s+([0-9a-f-]{36}))?)?$/i.exec(menu.args);
  if (menu.args && !join) throw Error("Use /streams or /streams join <name>.");
  if (owner && join) throw Error(`Already registered as ${streamLabel(owner.stream)}. Use /streams → Leave group before switching.`);
  if (!owner) {
    if (!join) {
      const make = "Make this session PM";
      const role = await ui.select("Streams", [make, "Join a stream by hand"]);
      if (!role) return;
      if (role === make) return attach(db.ensureGroup(projectRoot(ctx.cwd).repo), PM);
    }
    const groups = db.groups();
    if (!groups.length) return ui.notify("No group found. Make another Pi the PM first. Both must use the same Pi agent directory.", "warning");
    if (!join?.[1]) {
      if (ui.getEditorText() === "") ui.setEditorText("/streams join ");
      const hint = join ? "Stream name is required." : "Type a stream name and press Enter.";
      return ui.notify(`${hint} Example: /streams join api`, join ? "warning" : "info");
    }
    const stream = streamName(join[1]);
    // The PM names its project: a stream may work in another folder.
    const own = projectRoot(ctx.cwd).repo, given = groups.find(g => join[2] ? g.id === join[2] : g.project === own);
    if (join[2] && !given) throw Error("That PM project no longer exists.");
    const project = given ? given.project : groups.length === 1 ? groups[0].project : await ui.select(`Join as ${stream} · PM project`, groups.map(g => g.project));
    const group = groups.find(g => g.project === project);
    if (!group) return;
    attach(group.id, stream);
    ui.notify(`Joined as ${streamLabel(stream)} · ${group.project}`, "info");
    return;
  }
  const current = db.member(owner);
  if (!current) throw Error("This stream has changed owners. Reopen /streams.");
  const repair = "Check unconfirmed delivery", exit = "Leave group";
  const rows = db.status(owner.group).filter(r => r.stream !== owner.stream);
  const pm = owner.stream === PM;
  // Pi selectors are snapshots. Refresh only the top-level list, never a name input or confirmation.
  const refresh = new AbortController();
  if (pm) {
    const roster = onlineStreams(rows).join(",");
    menu.onRoster = names => { if (names.join(",") !== roster) refresh.abort(); };
  }
  rows.sort((a,b) => priority(a) - priority(b));
  const share = "Share last answer";
  const close = "Close project", inspect = "Inspect work card";
  const goal = pm ? db.goal(owner) : undefined;
  const options = [...(current.unconfirmed ? [repair] : []), ...rows.map(describe), ...(!pm ? [share] : []),
    ...(goal && goal.status !== "closed" ? [close] : []), inspect, exit];
  const project = db.projectStatus(owner.group, [current, ...rows]);
  const action = await ui.select(`Streams · ${describe(current)} · ${describeProject(project)}`, options, { signal: refresh.signal });
  menu.onRoster = undefined;
  if (refresh.signal.aborted) return streamsMenu(pi, ctx, db, owner, menu, attach, leave);
  if (!action) return;
  if (action === close && goal) {
    if (!await ui.confirm("Close this project?", "Its open streams are dropped. Work already started runs to its end.")) return;
    if (db.goal(owner)?.id !== goal.id) throw Error("Project changed. Reopen /streams.");
    menu.disable?.();
    return ui.notify("Project closed. Started stream work may still be running.", "info");
  }
  if (action === inspect) {
    const dispatch = Number(await ui.input("Dispatch ID (see started # or last result)"));
    if (!dispatch) return;
    const stream = pm ? db.detail(owner.group, dispatch)?.stream : owner.stream;
    const a = stream && db.card(owner, dispatch, stream);
    if (!a) throw Error("No work card available for that dispatch.");
    await ui.select(`Unverified #${dispatch} · ${stream}\n${JSON.stringify(a, null, 2)}`, ["Back"]);
    return;
  }
  if (action === share && !pm) {
    const last = () => ctx.sessionManager.getBranch().findLast(e => e.type === "message" && e.message.role === "assistant");
    const entry = last();
    if (!ctx.isIdle() || entry?.type !== "message" || entry.message.role !== "assistant" || entry.message.stopReason !== "stop")
      throw Error("Wait for a finished answer on this branch.");
    const text = messageText(entry.message), preview = bounded(text);
    if (!preview.trim() || preview.includes("\0")) throw Error("No visible text to share.");
    if (!await ui.confirm("Share this answer with the PM?", preview + (preview !== text ? "\n[truncated to 48 KiB]" : ""))) return;
    if (!ctx.isIdle() || last()?.id !== entry.id) throw Error("Answer changed. Reopen /streams.");
    db.share(owner, entry.id, text, readDeclaredMarker(entry.message)?.status.toUpperCase());
    return ui.notify("Answer shared with the PM.", "info");
  }
  if (action === exit) {
    if (await ui.confirm("Leave this group?", "Stop automatic delivery here. The mailbox stays available for a replacement.")) leave();
    return;
  }
  if (action === repair) {
    if (!ctx.isIdle()) throw Error("Wait for the current turn to finish before checking delivery.");
    const claim = db.unconfirmed(owner);
    if (!claim) return;
    const text = claim.ids.map(id => {
      const item = db.detail(owner.group, id)!;
      return `${item.from} · ${item.source}: ${item.body.slice(0, 500)}`;
    }).join("\n");
    const retry = "Retry (may repeat work)", hold = "Verified not run (do not retry)";
    const option = db.repairOption(owner, claim), choices = ["Keep on hold", "Already received"];
    if (option) choices.push(option === "retry" ? retry : hold);
    const answer = await ui.select(`Check the original session: ${claim.session}\n${text}`, choices);
    if (answer === "Already received") db.resolve(owner, claim.batch, "received");
    if (answer === retry && await ui.confirm("Retry this delivery?", "Only retry if the original turn did not run."))
      db.resolve(owner, claim.batch, "retry");
    if (answer === hold && await ui.confirm("Set aside this delivery?", "This contract cannot run here. Confirm only after verifying the original turn never ran. Nothing will be resent."))
      db.resolve(owner, claim.batch, "held");
    return;
  }
  const selected = rows.find(r => describe(r) === action);
  if (!selected) return;
  if (!selected.live) return ui.notify("This session is closed. The PM reopens it with the next contract.", "warning");
  if (!selected.pane || !current.zellij || selected.zellij !== current.zellij)
    return ui.notify(`${selected.stream} · ${selected.zellij ?? "outside Zellij"} · ${selected.session}`, "info");
  if (await ui.select(describe(selected), ["Go to pane", "Back"]) !== "Go to pane") return;
  const latest = db.statusOf(owner.group, selected.stream);
  if (!latest?.live || latest.pid !== selected.pid || latest.session !== selected.session || latest.pane !== selected.pane || latest.zellij !== current.zellij)
    throw Error("Stream moved. Reopen /streams.");
  await zellij(pi, ["focus-pane-id", selected.pane]);
}
