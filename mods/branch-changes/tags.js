import { exec } from "herdr";

export const MISSING = "Install universal-ctags to go to definitions: brew install universal-ctags";

// The definitions in the new side of `paths`, from Universal Ctags: [{name, path, line, kind, scope}].
// The new side is the commit's version, else the working tree's; a commit's files are written
// to a temporary folder first, since ctags reads only files.
export async function loadTags(root, on, commit, paths) {
  if (!paths.length) return [];
  const ctags = await ctagsPath(on);
  const r = commit
    ? await exec("/bin/sh", ["-c", FROM_COMMIT, "sh", ctags, commit, ...paths], { cwd: root, on, timeout: 30000 })
    : await exec(ctags, [...OPTIONS, ...paths], { cwd: root, on, timeout: 30000 });
  if (r.code !== 0 && !r.stdout) throw new Error((r.stderr || "ctags failed").trim());
  return r.stdout.split("\n").flatMap((line) => {
    try {
      const tag = JSON.parse(line);
      return tag._type === "tag" && tag.line ? [{ name: tag.name, path: tag.path, line: tag.line, kind: tag.kind ?? "", scope: tag.scope ?? null }] : [];
    } catch { return []; }
  });
}

const OPTIONS = ["--options=NONE", "--output-format=json", "--fields=+n", "--sort=no", "-f", "-"];

// $1 ctags, $2 the commit, then the paths. Files the commit lacks are left out.
const FROM_COMMIT = `
ctags="$1"; commit="$2"; shift 2
dir=$(mktemp -d) || exit 1
trap 'rm -rf "$dir"' EXIT
for p; do mkdir -p "$dir/$(dirname "$p")" && git --no-optional-locks show "$commit:$p" > "$dir/$p" 2>/dev/null || rm -f "$dir/$p"; done
cd "$dir" && "$ctags" ${OPTIONS.join(" ")} "$@" 2>/dev/null
exit 0
`;

// Where Universal Ctags is on a machine. macOS's own /usr/bin/ctags is a different program, and
// Herdr's PATH can miss Homebrew's, so the user's login shell looks through every ctags it knows.
// A failed lookup is not kept: the next one looks again, after an install.
const found = new Map();
function ctagsPath(on) {
  const key = on ?? "";
  if (!found.has(key)) found.set(key, locate(on).catch((e) => { found.delete(key); throw e; }));
  return found.get(key);
}

async function locate(on) {
  const universal = (r) => r.code === 0 && r.stdout.includes("Universal Ctags");
  if (await exec("ctags", ["--version"], { on }).then(universal, () => false)) return "ctags";
  const shell = (await exec("/bin/sh", ["-c", 'printf %s "${SHELL:-/bin/sh}"'], { on })).stdout.trim() || "/bin/sh";
  const r = await exec(shell, ["-lic", 'for c in $(which -a uctags ctags 2>/dev/null); do "$c" --version 2>/dev/null | grep -q "Universal Ctags" && { echo "$c"; break; }; done'], { on, timeout: 15000 });
  const path = r.stdout.split("\n").map((l) => l.trim()).reverse().find((l) => l.startsWith("/"));
  if (!path) throw new Error(MISSING);
  return path;
}
