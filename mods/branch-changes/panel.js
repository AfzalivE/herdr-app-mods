import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, panes, focused, exec, watchFolder, theme, settings, shared, setShared, run } from "herdr";
import { FILE_LIMIT, COMMIT_LIMIT, repoRoot, loadChanges, viewKey, currentKey } from "./git.js";

// The side panel: the scope, the branch's commits and the changed files. A file click shows
// its diff in the review pane to the right of the terminal, which it opens when the tab has none.
export class Panel {
  constructor(cx) {
    this.files = []; this.commits = []; this.message = ""; this.handle = cx.focus_handle();
    this.scope = localStorage.getItem("scope") === "branch" ? "branch" : "uncommitted"; this.commit = null;
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commitChanges(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
  }

  render(cx) {
    if (key() !== this.context) this.refresh(cx);
    const t = theme(), add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const branchScope = this.scope === "branch", enabled = Boolean(!branchScope && this.message.trim() && this.root && !this.busy && !this.loading);
    const empty = this.error || (this.loading ? "Loading changes…" : !this.root ? "No folder" : this.commit ? "This commit changes no files" : branchScope ? "No changes on this branch" : "No uncommitted changes");
    const current = this.root ? shared(currentKey(this.root, this.on)) : null;
    return v_flex().id("branch-changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`))
        .when(this.files.length > 0, (e) => e.child(div().id("open-review").h(22).px(8).flex().items_center().rounded(5).text_size(11).cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.review(null)).child("Review"))))
      .child(h_flex().h(34).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border)
        .child(this.scopeButton("uncommitted", "Uncommitted", t)).child(this.scopeButton("branch", "Branch", t))
        .child(div().flex_1().min_w(0))
        .when(branchScope && Boolean(this.base), (e) => e.child(div().min_w(0).truncate().text_size(11).text_color(t.dim)
          .child(`${this.branch} vs ${this.base.ref} · ${this.commits.length}${this.commits.length === COMMIT_LIMIT ? "+" : ""} commits`))))
      .when(branchScope && Boolean(this.base), (e) => e.child(v_flex().id("branch-commits").flex_none().h(Math.min(160, (this.commits.length + 1) * 26 + 12)).overflow_y_scrollbar().p(6).border_b(1).border_color(t.border)
        .child(this.commitRow("commit-all", null, t))
        .children(this.commits.map((c) => this.commitRow(`commit-${c.hash}`, c, t)))))
      .child(v_flex().id("changes-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.files.map((f) => {
        const parts = f.path.split("/"), name = parts.pop(), shown = f.path === current;
        return h_flex().id(`change-${f.path}`).h(28).flex_none().pl(6).pr(8).gap(8).items_center().rounded(7).cursor_pointer().border_l(2).border_color(shown ? t.accent : "#00000000")
          .when(shown, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click(() => this.review(f.path))
          .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
          .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
          .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
      })).when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(empty))))
      .when(this.limited, (el) => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child(`Showing the first ${FILE_LIMIT.toLocaleString()} changed files`)))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .when(!branchScope, (e) => e.child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commitChanges(cx)).child(this.busy ? "Committing…" : "Commit"))));
  }

  // Shows the file (or the first one) in the tab's review pane, opening one right of the
  // focused pane when the tab has none.
  review(path) {
    if (!this.root) return;
    const f = focused(), open = panes().some((p) => p.mod === "branch-changes" && p.tab === f?.tab);
    this.publish({ path: path ?? this.files[0]?.path ?? null, n: Date.now() });
    if (!open) run("pane.split", { direction: "right", ...(f?.pane ? { pane: f.pane } : {}), mod: "branch-changes", props: { view: "review", root: this.root, on: this.on ?? null } });
  }

  // Tells the review pane the scope and commit, and the last pick when there is one.
  publish(jump) {
    const name = viewKey(this.root, this.on), last = shared(name);
    const view = { scope: this.scope, commit: this.commit, jump: jump ?? last?.jump ?? null };
    if (JSON.stringify(view) !== JSON.stringify(last)) setShared(name, view);
  }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          if (this.watched === root) this.refresh(cx);
        }
      } catch { this.watched = null; }
    });
  }

  selection() { return `${this.scope}:${this.commit ?? ""}`; }

  refresh(cx) {
    if (this.loading || this.busy) return;
    const { cwd, on } = location(), context = key(), selection = this.selection();
    if (context !== this.context) {
      this.context = context; this.root = null; this.files = []; this.commits = []; this.base = null; this.branch = null; this.commit = null;
      this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.watched = null; this.limited = false;
    }
    if (!cwd) return;
    this.loading = true;
    const stale = () => key() !== context || this.selection() !== selection;
    cx.spawn(async (cx) => {
      try {
        const root = await repoRoot(cwd, on);
        if (stale()) return;
        if (!root) { this.root = null; this.files = []; this.commits = []; this.error = "Not a git repository"; return; }
        const changes = await loadChanges(root, on, this.scope, this.commit);
        if (stale()) return;
        Object.assign(this, { root, on, branch: changes.branch, base: changes.base, commits: changes.commits, commit: changes.commit,
          files: changes.files, limited: changes.limited, error: changes.error });
        this.publish(null);
        this.watch(root, cx);
      } catch (e) { if (key() === context) this.error = String(e); }
      finally {
        this.loading = false;
        if (key() === context && this.selection() !== selection) this.refresh(cx);
        cx.notify();
      }
    });
  }

  // A new scope or commit shows a new file list.
  select(scope, commit, cx) {
    if (scope === this.scope && commit === this.commit) return;
    this.scope = scope; this.commit = commit; localStorage.setItem("scope", scope);
    this.files = []; this.note = null; this.error = null;
    if (this.root) this.publish(null);
    this.refresh(cx);
    cx.notify();
  }

  commitChanges(cx) {
    if (this.scope !== "uncommitted" || !this.message.trim() || !this.root || this.busy || this.loading || this.context !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (key() === context) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (key() === context) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  scopeButton(scope, label, t) {
    const on = this.scope === scope;
    return div().id(`scope-${scope}`).h(22).px(8).flex().items_center().rounded(5).text_size(11).cursor_pointer()
      .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.select(scope, null, cx)).child(label);
  }

  commitRow(id, commit, t) {
    const on = (commit?.hash ?? null) === this.commit;
    return h_flex().id(id).h(26).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
      .when(on, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.select("branch", commit?.hash ?? null, cx))
      .when(Boolean(commit), (e) => e.child(div().flex_none().font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.dim).child(commit.short))
        .child(div().flex_1().min_w(0).truncate().child(commit.subject))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(commit.when)))
      .when(!commit, (e) => e.child(div().flex_1().min_w(0).truncate().child("All changes"))
        .child(div().flex_none().text_size(11).text_color(t.dim).child("commits + working tree")));
  }
}

// Where the focused terminal is. A focused mod pane (such as the review pane) has no folder,
// so its tab's first terminal stands in for it.
function location() {
  const space = spaces().find((s) => s.active), f = focused(), all = panes();
  let pane = f?.pane ? all.find((p) => p.pane === f.pane) : null;
  if (pane && !pane.terminal) pane = all.find((p) => p.tab === pane.tab && p.terminal && p.cwd) ?? pane;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
