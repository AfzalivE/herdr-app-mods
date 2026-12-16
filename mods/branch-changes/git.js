import { exec, readTextFile } from "herdr";

// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "core.quotePath=false"];
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
export const FILE_LIMIT = 1000, COMMIT_LIMIT = 200;
const LINE_LIMIT = 1500, UNTRACKED_LIMIT = 300;

// What the panel and the review pane of one repository share: the panel's scope, commit, chosen
// base and last file pick ({path, n}), and the file the review pane shows at its top.
export const viewKey = (root, on) => `branch-changes.view:${on ?? ""}:${root}`;
export const currentKey = (root, on) => `branch-changes.current:${on ?? ""}:${root}`;
// The review pane's viewed files ({selection, files: {path: viewed}}), and the panel's requests
// to mark one ({selection, path, viewed, n}).
export const viewedKey = (root, on) => `branch-changes.viewed:${on ?? ""}:${root}`;
export const markKey = (root, on) => `branch-changes.mark:${on ?? ""}:${root}`;
// Which changes a view shows: its scope, commit and base.
export const selection = (view) => `${view.scope}:${view.commit ?? ""}:${view.base ?? ""}`;
// The base a repository's Branch scope compares with, when someone chose one (this mod's storage).
export const baseKey = (root, on) => `base:${on ?? ""}:${root}`;

export async function repoRoot(cwd, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
  return top.code === 0 ? top.stdout.trim() : null;
}

// The files a scope changes: since the fork point for "branch" (its commits and the working
// tree), against HEAD for "uncommitted", or one branch commit. The fork point is from `baseRef`
// when given, else from the default branch. A commit no longer on the branch falls back to the
// whole branch.
export async function loadChanges(root, on, scope, commit, baseRef = null) {
  const git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
  const head = await git(["rev-parse", "--verify", "HEAD"]), hasHead = head.code === 0;
  const branch = hasHead ? (await git(["rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim() : null;
  let base = null, commits = [];
  if (scope === "branch" && hasHead) {
    base = await findBase(git, baseRef);
    if (base) {
      const log = await git(["log", "--no-color", `--max-count=${COMMIT_LIMIT}`, "--format=%H%x1f%h%x1f%s%x1f%ar%x1e", `${base.commit}..HEAD`]);
      if (log.code !== 0) throw new Error(log.stderr);
      commits = log.stdout.split("\x1e").map((c) => c.trim()).filter(Boolean).map((c) => {
        const [hash, short, subject, when] = c.split("\x1f");
        return { hash, short, subject, when };
      });
    }
  }
  if (scope !== "branch" || !commits.some((c) => c.hash === commit)) commit = null;
  const result = { branch, base, commits, commit, args: null, files: [], limited: false, error: null };
  if (scope === "branch" && !base) {
    result.error = !hasHead ? "No commits yet" : baseRef ? `Cannot compare with ${baseRef}` : "No default branch to compare with (origin/HEAD, main or master)";
    return result;
  }
  // One git command shape for every scope; `--` and the paths go after it.
  const args = commit ? ["show", "--format=", "--diff-merges=first-parent", commit]
    : ["diff", scope === "branch" ? base.commit : hasHead ? "HEAD" : EMPTY_TREE];
  // Renames and copies follow git's diff.renames; such a file keeps its old path in `from`.
  const names = await git([...args, "--name-status", "-z"]);
  if (names.code !== 0) throw new Error(names.stderr);
  const numstat = await git([...args, "--numstat", "-z"]);
  if (numstat.code !== 0) throw new Error(numstat.stderr);
  const stats = parseNumstat(numstat.stdout);
  const entries = parseNames(names.stdout).map(({ status, path, from }) => ({ path, from, status, fresh: false, ...(stats[path] ?? { add: 0, del: 0 }) }));
  if (!commit) {
    const untracked = await git(["ls-files", "--others", "--exclude-standard", "-z"]);
    if (untracked.code !== 0) throw new Error(untracked.stderr);
    for (const path of untracked.stdout.split("\0").filter(Boolean)) entries.push({ path, status: "A", fresh: true, add: 0, del: 0 });
    entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  }
  return { ...result, args, files: entries.slice(0, FILE_LIMIT), limited: entries.length > FILE_LIMIT };
}

// Every file's diff lines from its first hunk, by path: one git run for the tracked files,
// a read for each untracked one. Sets `add` on untracked files.
export async function loadDiffs(root, on, args, files) {
  const diffs = {}, wanted = new Set(files.filter((f) => !f.fresh).map((f) => f.path));
  if (wanted.size) {
    const r = await exec("git", [...READ, ...args, "--no-ext-diff", "--no-textconv", "--no-color"], { cwd: root, on });
    if (r.code !== 0) throw new Error(r.stderr);
    for (const { path, lines } of splitFiles(r.stdout)) {
      if (!wanted.has(path)) continue;
      const file = files.find((f) => f.path === path), first = lines.findIndex((l) => l.startsWith("@@"));
      diffs[path] = first < 0 ? [file.binary ? "Binary file changed" : file.from ? `${file.status === "C" ? "Copied" : "Renamed"} from ${file.from} without changes` : "No text diff (mode or empty file)"] : clip(lines.slice(first));
    }
  }
  for (const [i, file] of files.filter((f) => f.fresh).entries()) {
    if (i >= UNTRACKED_LIMIT) { diffs[file.path] = ["Not loaded (too many new files)"]; continue; }
    const text = await readTextFile(`${root}/${file.path}`, { on }).catch(() => null);
    if (text === null) diffs[file.path] = ["Cannot preview this file (binary, too large, or unreadable)"];
    else if (text.includes("\0")) diffs[file.path] = ["Binary file · no text diff"];
    else {
      file.add = countLines(text);
      diffs[file.path] = file.add ? clip([`@@ -0,0 +1,${file.add} @@`, ...text.replace(/\n$/, "").split("\n").map((l) => `+${l}`)]) : ["Empty file"];
    }
  }
  return diffs;
}

// Local and remote branches, most recently committed first, without remotes' HEAD.
export async function listRefs(root, on) {
  const r = await exec("git", [...READ, "for-each-ref", "--sort=-committerdate", "--format=%(refname:short)%09%(symref)", "refs/heads", "refs/remotes"], { cwd: root, on });
  if (r.code !== 0) throw new Error(r.stderr);
  return r.stdout.split("\n").map((l) => l.split("\t")).filter(([ref, symref]) => ref && !symref).map(([ref]) => ref);
}

// A changed file's new side, as lines: the commit's version, else the working tree's. Null when
// it cannot be read as text.
export async function loadSource(root, on, commit, path) {
  let text;
  if (commit) {
    const r = await exec("git", [...READ, "show", `${commit}:${path}`], { cwd: root, on });
    text = r.code === 0 ? r.stdout : null;
  } else text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
  if (text === null || text.includes("\0")) return null;
  return text.replace(/\n$/, "").split("\n");
}

// The branch's fork point from `baseRef`, or from the default branch: origin's HEAD, else main or master.
async function findBase(git, baseRef) {
  const remote = baseRef ? null : await git(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const refs = baseRef ? [baseRef] : [remote.code === 0 ? remote.stdout.trim() : null, "origin/main", "origin/master", "main", "master"].filter(Boolean);
  for (const ref of refs) {
    const base = await git(["merge-base", "HEAD", ref]);
    if (base.code === 0) return { ref, commit: base.stdout.trim() };
  }
  return null;
}

// A file's header is `diff --git a/P b/P`, so P is either half; a renamed or copied file's new
// path comes from its `rename to` or `copy to` line instead.
function splitFiles(out) {
  const files = [];
  let current = null;
  for (const line of out.replace(/\n$/, "").split("\n")) {
    if (line.startsWith("diff --git ")) {
      const rest = line.slice(11), half = rest.slice(0, (rest.length - 1) / 2);
      current = { path: half.replace(/^"?a\//, "").replace(/"$/, ""), lines: [] };
      files.push(current);
    } else if (current) {
      const moved = !current.lines.some((l) => l.startsWith("@@")) && /^(rename|copy) to (.*)$/.exec(line);
      if (moved) current.path = moved[2].replace(/^"(.*)"$/, "$1");
      current.lines.push(line);
    }
  }
  return files;
}

function clip(lines) {
  const kept = lines.slice(0, LINE_LIMIT).map((l) => l.length > 4000 ? l.slice(0, 4000) + "… (line truncated)" : l);
  if (lines.length > LINE_LIMIT) kept.push(`… ${lines.length - LINE_LIMIT} more diff lines not shown`);
  return kept;
}

const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;

// `--name-status -z`: status, path, ...; a rename or copy (R100, C75) has its old path, then its new one.
function parseNames(out) {
  const parts = out.split("\0"), names = [];
  for (let i = 0; i + 1 < parts.length;) {
    const status = parts[i][0];
    if (!status) { i++; continue; }
    if (status === "R" || status === "C") { names.push({ status, from: parts[i + 1], path: parts[i + 2] }); i += 3; }
    else { names.push({ status, path: parts[i + 1] }); i += 2; }
  }
  return names;
}

// `--numstat -z`: `add\tdel\tpath`; a rename or copy has `add\tdel\t` with an empty path, then its old
// and new paths as their own fields.
function parseNumstat(out) {
  const stats = {}, parts = out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const [a, d, ...rest] = parts[i].split("\t");
    if (!rest.length) continue;
    let path = rest.join("\t");
    if (!path) { path = parts[i + 2]; i += 2; }
    stats[path] = { add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" };
  }
  return stats;
}
