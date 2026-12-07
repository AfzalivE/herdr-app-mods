import { exec } from "herdr";

const FIELDS = "number,title,state,isDraft,headRefName,baseRefName,url";

// The pull requests of a branch's stack, from the bottom up: the PR of the branch it is based on
// (and of that one's base, down to the default branch), its own, then the PRs based on it, and
// on those. Ordered bottom to top; `branch`'s own PR is marked `current`.
export async function loadStack(root, on, branch) {
  const r = await exec(await ghPath(on), ["pr", "list", "--state", "all", "--limit", "300", "--json", FIELDS], { cwd: root, on, timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || "gh pr list failed");
  return stack(JSON.parse(r.stdout), branch);
}

// Where gh is on a machine. Herdr's PATH can miss tools that the shell's startup files add (mise,
// asdf), so when `gh` alone does not start, the user's interactive login shell finds it.
const found = new Map();
async function ghPath(on) {
  const key = on ?? "";
  if (!found.has(key)) found.set(key, locate(on).catch((e) => { found.delete(key); throw e; }));
  return found.get(key);
}

async function locate(on) {
  if (await exec("gh", ["--version"], { on }).then((r) => r.code === 0, () => false)) return "gh";
  const shell = (await exec("/bin/sh", ["-c", 'printf %s "${SHELL:-/bin/sh}"'], { on })).stdout.trim() || "/bin/sh";
  const r = await exec(shell, ["-lic", "command -v gh"], { on, timeout: 15000 });
  const path = r.stdout.split("\n").map((l) => l.trim()).reverse().find((l) => l.startsWith("/"));
  if (!path) throw new Error("Cannot find gh: install the GitHub CLI or add it to your shell's PATH");
  return path;
}

function stack(pulls, branch) {
  // One PR per head branch: an open one, else the newest.
  const byHead = new Map();
  for (const pr of pulls) {
    const best = byHead.get(pr.headRefName);
    if (!best || rank(pr) > rank(best)) byHead.set(pr.headRefName, pr);
  }
  const seen = new Set(), below = [], above = [];
  for (let head = branch, pr; (pr = byHead.get(head)) && !seen.has(head); head = pr.baseRefName) {
    seen.add(head);
    below.unshift(pr);
  }
  // Only a branch with a PR of its own is part of a stack; the default branch would collect them all.
  for (const queue = byHead.has(branch) ? [branch] : []; queue.length;) {
    const base = queue.shift();
    for (const pr of byHead.values()) {
      if (pr.baseRefName !== base || seen.has(pr.headRefName)) continue;
      seen.add(pr.headRefName);
      above.push(pr);
      queue.push(pr.headRefName);
    }
  }
  return [...below, ...above].map((pr) => ({ ...pr, current: pr.headRefName === branch }));
}

const rank = (pr) => (pr.state === "OPEN" ? 1e9 : 0) + pr.number;
