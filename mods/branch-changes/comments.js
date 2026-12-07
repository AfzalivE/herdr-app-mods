import { agents, panes, focused, run } from "herdr";

// Review comments on diff lines, kept per repository until they are sent to the tab's agent.
// A comment is anchored to the last line of its range: {path, side: "new" | "old", line}.

export const storageKey = (root, on) => `comments:${on ?? ""}:${root}`;

export function loadComments(root, on) {
  try { return JSON.parse(localStorage.getItem(storageKey(root, on)) ?? "[]"); } catch { return []; }
}

export function saveComments(root, on, comments) {
  if (comments.length) localStorage.setItem(storageKey(root, on), JSON.stringify(comments));
  else localStorage.removeItem(storageKey(root, on));
}

// What a range of diff rows points at: its anchor, a line reference and the lines themselves.
export function target(path, rows) {
  const numbers = (side) => rows.filter((r) => (r.kind === "-") === (side === "old")).map((r) => r.number);
  const fresh = numbers("new"), old = numbers("old"), last = rows[rows.length - 1];
  const span = (n) => n.length ? `L${Math.min(...n)}${n.length > 1 ? `-${Math.max(...n)}` : ""}` : "";
  return {
    path, side: last.kind === "-" ? "old" : "new", line: last.number,
    ref: fresh.length ? span(fresh) : `${span(old)} (removed)`,
    quote: rows.map((r) => `${r.kind}${r.text === " " ? "" : r.text}`),
  };
}

export function format({ path, ref, quote, body }) {
  return [`${path}:${ref.replace(/ \(removed\)$/, "")}${ref.endsWith("(removed)") ? " (removed lines)" : ""}`, "```diff", ...quote, "```", ...(body ? [body] : [])].join("\n");
}

// Pastes into the agent of the focused tab (the review pane's own), else that tab's first
// terminal, without pressing Enter. The clipboard gets its text back afterwards.
export function pasteToAgent(text, cx) {
  const tab = focused()?.tab;
  const terminal = agents().find((a) => a.tab === tab)?.address ?? panes().find((p) => p.tab === tab && p.terminal)?.terminal;
  if (!terminal) return "No agent or terminal in this tab";
  const previous = cx.read_from_clipboard();
  cx.write_to_clipboard(text);
  run("pane.focus", { terminal });
  run("terminal.paste");
  if (previous !== undefined) cx.timer.after(1000, (cx) => cx.write_to_clipboard(previous));
  return null;
}
