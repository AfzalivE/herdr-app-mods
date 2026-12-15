import { loadIcons } from "./icons.js";
import { exec, appHome, readTextFile, writeTextFile, setShared, spaces, panes, focused } from "herdr";

// The apps in the Open in menu, as written in open-in.json:
// `{ "apps": [{ "name", "command", "icon"? }] }`, where `icon` is an app or an image file.
// Every copy reads them from shared state; `loadApps` refreshes it from the file, then the icons.
export const APPS = "open-in.apps";
export const FINDER = { name: "Finder", command: "open", icon: "/System/Library/CoreServices/Finder.app", builtin: true };

const configPath = () => `${appHome()}/open-in.json`;
let saved = null; // the file's text as last read or written: what `writeTextFile` expects

export async function loadApps() {
  saved = await readTextFile(configPath());
  let apps;
  try { apps = parse(saved); } catch (e) { throw new Error(`open-in.json: ${e.message ?? e}`); }
  setShared(APPS, apps);
  loadIcons(apps).catch(() => {});
  return apps;
}

export async function saveApps(apps) {
  const text = JSON.stringify({ apps }, null, 2) + "\n";
  await writeTextFile(configPath(), text, saved);
  saved = text;
  setShared(APPS, apps);
  loadIcons(apps).catch(() => {});
}

function parse(text) {
  const apps = text ? JSON.parse(text).apps : [];
  return Array.isArray(apps) ? apps.filter((a) => a?.name && a?.command)
    .map(({ name, command, icon }) => ({ name: String(name), command: String(command), ...(icon ? { icon: String(icon) } : {}) })) : [];
}

// Opens `folder` with an app: its command, then the folder as one more argument. The command runs
// in the background so an app that stays in the foreground keeps running; an exit within a second
// is reported, with what it wrote to stderr.
export async function openIn(app, folder) {
  const script = `export PATH="$1"; dir=$2; err=$(mktemp)
eval "$3 \\"\\$dir\\"" </dev/null >/dev/null 2>"$err" &
p=$!; n=0
while kill -0 "$p" 2>/dev/null && [ "$n" -lt 10 ]; do sleep 0.1; n=$((n + 1)); done
if kill -0 "$p" 2>/dev/null; then rm -f "$err"; exit 0; fi
wait "$p"; s=$?; cat "$err" >&2; rm -f "$err"; exit "$s"`;
  const r = await exec("/bin/sh", ["-c", script, "open-in", await shellPath(), folder, app.command]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `${app.command} exited with ${r.code}`);
}

// The PATH of the user's interactive login shell. Herdr's PATH can miss what the shell's startup
// files add (mise, asdf, ~/.bin), which the commands are likely to use.
let path = null;
export function shellPath() {
  path ??= (async () => {
    const shell = (await exec("/bin/sh", ["-c", 'printf %s "${SHELL:-/bin/sh}"'])).stdout.trim() || "/bin/sh";
    const r = await exec(shell, ["-lic", 'printf "\\n__PATH__%s" "$PATH"'], { timeout: 15000 });
    const found = r.stdout.split("__PATH__").at(-1).trim();
    if (!found) throw new Error("Cannot read PATH from the login shell");
    return found;
  })().catch((e) => { path = null; throw e; });
  return path;
}

// The worktree that holds `cwd`, else `cwd` itself.
export async function worktreeOf(cwd) {
  const r = await exec("git", ["rev-parse", "--show-toplevel"], { cwd }).catch(() => null);
  return r?.code === 0 && r.stdout.trim() ? r.stdout.trim() : cwd;
}

// The apps in the usual application folders, `{ name, path }` by name, the first of a name only.
export async function installedApps() {
  const r = await exec("/bin/sh", ["-c", 'ls -1d /Applications/*.app /Applications/*/*.app "$HOME"/Applications/*.app /System/Applications/*.app /System/Applications/Utilities/*.app 2>/dev/null']);
  const byName = new Map();
  for (const path of r.stdout.split("\n").filter(Boolean)) {
    const name = path.split("/").at(-1).replace(/\.app$/, "");
    if (!byName.has(name)) byName.set(name, { name, path });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const appCommand = (name) => `open -a ${/^[\w.-]+$/.test(name) ? name : `"${name.replace(/(["\\$`])/g, "\\$1")}"`}`;

// The focused terminal's folder, and its machine (null on this computer). A focused mod pane has no
// folder, so its tab's first terminal stands in for it.
export function place() {
  const space = spaces().find((s) => s.active), f = focused(), all = panes();
  let pane = f?.pane ? all.find((p) => p.pane === f.pane) : null;
  if (pane && !pane.terminal) pane = all.find((p) => p.tab === pane.tab && p.terminal && p.cwd) ?? pane;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on };
}
