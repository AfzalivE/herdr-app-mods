// Files marked viewed in the review pane, kept per repository as ids of a path and its diff: a file
// stays viewed until its diff changes, in whichever scope or commit shows that diff.

const LIMIT = 2000;
const storageKey = (root, on) => `viewed:${on ?? ""}:${root}`;

export function loadViewed(root, on) {
  try { return new Set(JSON.parse(localStorage.getItem(storageKey(root, on)) ?? "[]")); } catch { return new Set(); }
}

// Keeps the latest marks: the set is in the order files were marked.
export function saveViewed(root, on, viewed) {
  const ids = [...viewed].slice(-LIMIT);
  if (ids.length) localStorage.setItem(storageKey(root, on), JSON.stringify(ids));
  else localStorage.removeItem(storageKey(root, on));
}

export const viewedId = (file, lines) => `${file.path}\n${file.status}:${hash(lines.join("\n"))}`;

// FNV-1a, 32 bits.
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
