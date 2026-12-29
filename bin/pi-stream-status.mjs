#!/usr/bin/env node
// Read-only health check; does not open a Pi session, start a turn, or create a store.
import { parseArgs } from "node:util";
import { defaultStreamRoot, memberState, openReadOnlyStore } from "../shell/config/pi/extensions/streams/store.ts";
import { streamLabel, streamRole } from "../shell/config/pi/extensions/streams/role.ts";
import { describeProject, describeState } from "../shell/config/pi/extensions/streams/ui.ts";

const usage = "Usage: pi-stream-status.mjs [--root DIR] [--group ID] [--json]";
function age(ms) {
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h`;
  return `${Math.floor(ms / 86_400_000)}d`;
}
function printGroup({ id, project, streams, goal }) {
  console.log(`${project}  [${id}]  ${describeProject(goal)}`);
  if (!streams.length) console.log("  No registered streams.");
  for (const r of streams) {
    const mode = describeState(r);
    const mail = [`pending ${r.pending}${r.pending ? ` (oldest ${age(r.oldestPendingAgeMs)})` : ""}`,
      `unconfirmed ${r.unconfirmed}${r.unconfirmed ? ` (oldest ${age(r.oldestUnconfirmedAgeMs)}; inspect /streams, not resent)` : ""}`];
    console.log(`  ${streamLabel(r.stream)}: ${mode}; ${mail.join("; ")}; PID ${r.pid}; heartbeat ${age(r.heartbeatAgeMs)} ago${r.pane ? `; pane ${r.zellij ? `${r.zellij}/` : ""}${r.pane}` : ""}`);
  }
}
function main() {
  const { values } = parseArgs({ options: { root: { type: "string" }, group: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  if (values.help) { console.log(usage); return; }
  const store = openReadOnlyStore(values.root ?? defaultStreamRoot());
  try {
    const groups = (store?.groups() ?? []).filter(g => !values.group || g.id === values.group)
      .map(g => {
        const streams = store.status(g.id).map(r => {
          const activity = memberState(r);
          return { ...r, role: streamRole(r.stream), activity, idleMs: activity === "idle" ? r.stateAgeMs : undefined };
        });
        return { ...g, goal: store.projectStatus(g.id, streams), streams };
      });
    if (values.group && !groups.length) throw Error(`Unknown stream group: ${values.group}`);
    if (values.json) console.log(JSON.stringify(groups, null, 2));
    else if (groups.length) groups.forEach(printGroup);
    else console.log("No stream groups.");
  } finally { store?.close(); }
}
try { main(); } catch (err) { console.error(`pi-stream-status: ${err.message}`); process.exitCode = 1; }
