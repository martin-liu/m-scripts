/** The one place that opens a session for a stream: where the PM runs, in the stream's folder. */
import { existsSync, readFileSync } from "node:fs";

export type Exec = (command: string, args: string[], options: { timeout: number }) => Promise<{ code: number; stdout: string; stderr: string }>;
export type Launch = { group: string; name: string; folder: string; session?: string };

/** Pi Web runs every session in its own server, so its local API is the only way to add one there. */
async function piWeb(path: string, body?: object) {
  const { PORT, PI_WEB_HOSTNAME: host = "", PI_WEB_PASSWORD: password } = process.env;
  const name = !host || host === "0.0.0.0" || host === "::" || host === "[::]" ? "127.0.0.1" : host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const origin = `http://${name}:${PORT}`;
  const response = await fetch(origin + path, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000), headers: {
    "content-type": "application/json", origin, ...(password ? { authorization: `Basic ${Buffer.from(`pi:${password}`).toString("base64")}` } : {}) } });
  if (response.ok) return response.json().catch(() => undefined);
  const reason = await response.json().then((r: any) => r?.error, () => undefined);
  throw Error(`Pi Web did not answer for the session (${response.status}${reason ? `: ${reason}` : ""}).`);
}

const inPiWeb = () => !!(globalThis as any)[Symbol.for("@agegr/pi-web/session-liveness/v1")] && !!process.env.PORT;
/** A session already open in this Pi Web would not notice that it now belongs to a stream. */
export const running = async (id: string): Promise<boolean> => inPiWeb() && (await piWeb(`/api/agent/${encodeURIComponent(id)}?systemPrompt=0`))?.running === true;

export async function launch(exec: Exec, l: Launch) {
  // A session that never had a conversation has no file to reopen.
  const saved = l.session && existsSync(l.session) ? l.session : undefined;
  if (inPiWeb()) {
    if (!saved) return void await piWeb("/api/agent/new", { cwd: l.folder, type: "prompt", message: `/streams join ${l.name} ${l.group}` });
    const id = JSON.parse(readFileSync(saved, "utf8").split("\n", 1)[0]).id;
    return void await piWeb(`/api/agent/${encodeURIComponent(id)}`, { type: "get_state" });
  }
  if (!process.env.ZELLIJ_SESSION_NAME)
    throw Error(`Cannot open a session for ${l.name} from this terminal. Use Pi Web or Zellij, or ask the user to run /streams join ${l.name} in another Pi.`);
  const join = JSON.stringify({ group: l.group, stream: l.name });
  const command = saved ? ["pi", "--session", saved] : ["env", `PI_STREAM_JOIN=${join}`, "pi"];
  // One at a time, so parallel handoffs share the tab instead of each creating one.
  const next = queue.then(() => openPane(exec, l.folder, command));
  queue = next.catch(() => {});
  return next;
}

let queue: Promise<unknown> = Promise.resolve();
/** One background tab holds every stream, stacked. It never takes focus and disappears with its last pane. */
async function openPane(exec: Exec, folder: string, command: string[]) {
  const zellij = (...args: string[]) => exec("zellij", ["action", ...args], { timeout: 5000 });
  const open = ["--no-focus", "--close-on-exit", "--cwd", folder];
  const tabs = await zellij("list-tabs", "--json");
  if (tabs.code !== 0) throw Error(tabs.stderr || "Zellij could not list its tabs.");
  const tab = JSON.parse(tabs.stdout).find((t: { name: string }) => t.name === "streams")?.tab_id;
  let result = tab === undefined ? undefined : await zellij("new-pane", "--tab-id", String(tab), "--stacked", ...open, "--", ...command);
  // Its last pane may have just closed the tab.
  if (!result || /tab not found/i.test(result.stderr + result.stdout)) result = await zellij("new-tab", "--name", "streams", ...open, "--", ...command);
  if (result.code !== 0) throw Error(result.stderr || "Zellij could not open a pane.");
}
