import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, panes, focused, exec, watchFolder, theme, settings, shared, setShared, run, checking } from "herdr";
import { dismissed, justDismissed } from "./popup.js";
import { fileIcon } from "./fileicons.js";
import { FILE_LIMIT, COMMIT_LIMIT, repoRoot, loadChanges, listRefs, viewKey, currentKey, baseKey, viewedKey, markKey, selection } from "./git.js";

// The side panel: the scope, the branch's commits and the changed files. A file click shows
// its diff in the review pane to the right of the terminal, which it opens when the tab has none.
// While a review pane shows these changes, each file has its Viewed checkbox, which the review keeps.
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
    this.baseRef = null; this.refs = []; this.picking = false;
    this.baseFilter = InputState.new({ placeholder: "Filter branches" });
    this.baseFilter.on("change", (_e, cx) => cx.notify());
    this.baseFilter.on("submit", (_e, cx) => { const [first] = this.matchingRefs(); if (first) this.pickBase(first, cx); });
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
  }

  render(cx) {
    if (key() !== this.context) this.refresh(cx);
    const t = theme(), add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const branchScope = this.scope === "branch", enabled = Boolean(!branchScope && this.message.trim() && this.root && !this.busy && !this.loading);
    const empty = this.error || (this.loading ? "Loading changes…" : !this.root ? "No folder" : this.commit ? "This commit changes no files" : branchScope ? "No changes on this branch" : "No uncommitted changes");
    const current = this.root ? shared(currentKey(this.root, this.on)) : null;
    const reviewed = this.root ? shared(viewedKey(this.root, this.on)) : null;
    const viewed = reviewed?.selection === this.selection() ? reviewed.files : {};
    return v_flex().id("branch-changes").relative().size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.confirming) { this.confirming = null; cx.stop_propagation(); cx.notify(); }
        else if (e.key === "escape" && this.picking) { this.closePicker(); cx.stop_propagation(); cx.notify(); }
        else if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Changes"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`))
        .when(this.files.length > 0, (e) => e.child(div().id("open-review").h(22).px(8).flex().items_center().rounded_full().text_size(11).cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => this.review(null)).child("Review"))))
      .child(h_flex().h(34).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border)
        .child(this.scopeButton("uncommitted", "Uncommitted", t)).child(this.scopeButton("branch", "Branch", t))
        .child(div().flex_1().min_w(0))
        .when(branchScope && Boolean(this.root), (e) => e.child(h_flex().min_w(0).gap(4).items_center().text_size(11).text_color(t.dim)
          .child(div().min_w(0).truncate().child(`${this.branch ?? ""} vs`))
          .child(h_flex().id("base-picker").flex_none().h(20).px(6).gap(4).items_center().rounded_full().cursor_pointer().text_color(t.foreground)
            .when(this.picking, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.togglePicker(cx))
            .child(this.base?.ref ?? this.baseRef ?? "…").child(div().text_color(t.dim).child("▾")))
          .when(Boolean(this.base), (e) => e.child(div().flex_none().child(`· ${this.commits.length}${this.commits.length === COMMIT_LIMIT ? "+" : ""} commits`))))))
      .when(branchScope && Boolean(this.base), (e) => e.child(v_flex().id("branch-commits").flex_none().h(Math.min(160, (this.commits.length + 1) * 26 + 12)).overflow_y_scrollbar().p(6).border_b(1).border_color(t.border)
        .child(this.commitRow("commit-all", null, t))
        .children(this.commits.map((c) => this.commitRow(`commit-${c.hash}`, c, t)))))
      .child(v_flex().id("changes-list").flex_1().min_h(0).overflow_y_scrollbar().p(6)
        .on_size_change((size, cx) => {
          const width = size.width / (Number(settings().zoom) || 1);
          if (Math.abs(width - (this.listWidth ?? 0)) > 1) { this.listWidth = width; cx.notify(); }
        }).children(this.files.map((f) => this.fileRow(f, current, viewed[f.path], t)))
        .when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(empty))))
      .when(this.limited, (el) => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child(`Showing the first ${FILE_LIMIT.toLocaleString()} changed files`)))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .when(!branchScope, (e) => e.child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded_full().bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commitChanges(cx)).child(this.busy ? "Committing…" : "Commit"))))
      .when(this.picking && branchScope, (e) => e.child(this.basePicker(t)));
  }

  // The base list under the Branch row: "Auto" (the default branch), then every branch, filtered.
  basePicker(t) {
    const option = (id, label, detail, ref) => h_flex().id(id).h(28).flex_none().px(8).gap(8).items_center().rounded_full().cursor_pointer().hover((s) => s.bg(t.hover))
      .when(ref === this.baseRef, (e) => e.bg(t.selected))
      .on_click((_e, cx) => this.pickBase(ref, cx))
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(Boolean(detail), (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(detail)));
    const refs = this.matchingRefs();
    return div().absolute().top(80).right(10).w(300).rounded(10).border_1().border_color(t.border).bg(t.raised).shadow_lg().overflow_hidden()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { this.closePicker(); dismissed(this, "base"); cx.notify(); })
      .child(v_flex().p(6).gap(4)
        .child(div().id("base-filter").h(30).flex_none().px(8).flex().items_center().rounded(6).border_1().border_color(t.border).bg(t.background)
          .child(Input.new(this.baseFilter).h_full().text_size(12).text_color(t.foreground)))
        .child(v_flex().id("base-refs").max_h(300).overflow_y_scrollbar().gap(1)
          .when(!this.baseFilter.value().trim(), (e) => e.child(option("base-auto", "Auto", "origin/HEAD, main, master", null)))
          .children(refs.slice(0, 200).map((ref) => option(`base-${ref}`, ref, null, ref)))
          .when(!refs.length && Boolean(this.baseFilter.value().trim()), (e) => e.child(div().px(8).py(6).text_color(t.dim).child("No matching branch")))));
  }

  matchingRefs() {
    const words = this.baseFilter.value().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.refs.filter((ref) => ref !== this.branch && words.every((w) => ref.toLowerCase().includes(w)));
  }

  togglePicker(cx) {
    if (this.picking) { this.closePicker(); cx.notify(); return; }
    if (justDismissed(this, "base")) return;
    this.picking = true; this.baseFilter.set_value(""); this.baseFilter.focus();
    const root = this.root, on = this.on;
    cx.spawn(async (cx) => {
      try { const refs = await listRefs(root, on); if (this.root === root) this.refs = refs; }
      catch (e) { this.note = `Cannot list branches: ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  closePicker() { this.picking = false; this.baseFilter.blur(); this.handle.focus(); }

  // A chosen base (null: the default branch) is kept for the repository and starts from all changes.
  pickBase(ref, cx) {
    this.closePicker();
    if (!this.root || ref === this.baseRef) return cx.notify();
    if (ref) localStorage.setItem(baseKey(this.root, this.on), ref);
    else localStorage.removeItem(baseKey(this.root, this.on));
    this.baseRef = ref; this.commit = null; this.files = []; this.commits = []; this.base = null; this.error = null;
    this.publish(null);
    this.refresh(cx);
    cx.notify();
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
    const view = { scope: this.scope, commit: this.commit, base: this.baseRef, jump: jump ?? last?.jump ?? null };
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

  selection() { return selection({ scope: this.scope, commit: this.commit, base: this.baseRef }); }

  refresh(cx) {
    if (this.loading || this.busy) return;
    const { cwd, on } = location(), context = key();
    let selection = this.selection();
    if (context !== this.context) {
      this.context = context; this.root = null; this.files = []; this.commits = []; this.base = null; this.branch = null; this.commit = null; this.baseRef = null; this.picking = false;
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
        // A repository's chosen base is read when it is first shown; then pickBase keeps it.
        const baseRef = root === this.root ? this.baseRef : localStorage.getItem(baseKey(root, on));
        const changes = await loadChanges(root, on, this.scope, this.commit, baseRef);
        if (stale()) return;
        this.baseRef = baseRef; selection = this.selection();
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

  // A changed file. In the Uncommitted scope, hovering shows a discard button; it asks in the row
  // before throwing the changes away.
  // Asks the review pane to mark a file viewed or not.
  markViewed(path, viewed) {
    setShared(markKey(this.root, this.on), { selection: this.selection(), path, viewed, n: Date.now() });
  }

  // `viewed` is undefined while no review pane shows the file.
  fileRow(f, current, viewed, t) {
    const parts = f.path.split("/"), name = parts.pop(), shown = f.path === current;
    const row = h_flex().id(`change-${f.path}`).h(28).flex_none().pl(6).pr(4).gap(8).items_center().rounded(7).border_l(2);
    if (this.confirming === f.path) {
      return row.border_color(t.ansi1).bg(t.raised)
        .on_mouse_down_out((_e, cx) => { this.confirming = null; cx.notify(); })
        .child(div().flex_1().min_w(0).truncate().text_size(12).child(f.fresh || f.status === "A" || f.status === "C" ? `Delete ${name}?` : `Discard changes to ${name}?`))
        .child(smallButton(`discard-yes-${f.path}`, f.fresh || f.status === "A" || f.status === "C" ? "Delete" : "Discard", t.ansi1, t, (cx) => this.discard(f, cx)))
        .child(smallButton(`discard-no-${f.path}`, "Cancel", null, t, (cx) => { this.confirming = null; cx.notify(); }));
    }
    const discardable = this.scope === "uncommitted" && !this.busy, hovered = this.hoverFile === f.path;
    const { icon, color } = fileIcon(name), [letter, tone] = statusMark(f, t);
    // The folder loses its start, not its end, when the row is short: the nearest folders say most.
    const checkable = viewed !== undefined;
    const room = Math.floor(((this.listWidth ?? 360) - 12 - 6 - 16 - 8 - name.length * 7.4 - 8 - 14 - 8 - (discardable ? 28 : 0) - (checkable ? 28 : 0) - 8) / 6.4);
    const folder = f.from ? `← ${f.from}` : parts.join("/"), shortFolder = folder.length <= room ? folder : room > 2 ? `…${folder.slice(folder.length - room + 1)}` : "";
    return row.cursor_pointer().border_color(shown ? t.accent : "#00000000")
      .when(shown, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click(() => this.review(f.path))
      .on_hover((on, cx) => { if (on) this.hoverFile = f.path; else if (this.hoverFile === f.path) this.hoverFile = null; cx.notify(); })
      .child(svg(icon).size(16).flex_none().text_color(color ?? t.muted))
      .child(div().flex_none().max_w_full().truncate().text_size(13).when(Boolean(viewed), (e) => e.text_color(t.dim)).child(name))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(shortFolder))
      .when(discardable, (e) => e.child(div().id(`discard-${f.path}`).size(20).flex_none().flex().items_center().justify_center().rounded(5)
        .when(!hovered, (e) => e.opacity(0)).text_color(t.muted).hover((s) => s.bg(t.raised).text_color(t.ansi1))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.confirming = f.path; cx.notify(); })
        .child(svg("mods/branch-changes/discard.svg").size(13))))
      .when(checkable, (e) => e.child(div().id(`viewed-${f.path}`).size(20).flex_none().flex().items_center().justify_center().rounded(5).hover((s) => s.bg(t.raised))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.markViewed(f.path, !viewed); })
        .child(div().size(14).flex().items_center().justify_center().rounded(3).border_1().text_size(10)
          .border_color(viewed ? t.accent : t.input).bg(viewed ? t.accent : "#00000000").text_color(t.accent_foreground).child(viewed ? "✓" : ""))))
      .child(div().w(14).flex_none().text_right().font_semibold().text_size(12).text_color(tone).child(letter));
  }

  // Puts a file back as it is in HEAD: a new or copied file is removed (untracked ones deleted), a
  // renamed one goes back to its old path, any other is restored in the index and the working tree.
  discard(f, cx) {
    if (!this.root || this.busy || this.scope !== "uncommitted") return;
    const root = this.root, on = this.on, context = this.context;
    const args = f.fresh ? ["clean", "-f", "--", f.path] : f.status === "A" || f.status === "C" ? ["rm", "-f", "--", f.path]
      : f.status === "R" ? ["restore", "--source=HEAD", "--staged", "--worktree", "--", f.from, f.path]
      : ["restore", "--source=HEAD", "--staged", "--worktree", "--", f.path];
    this.busy = true; this.confirming = null; this.note = null;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", args, { cwd: root, on });
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
      } catch (e) { if (key() === context) this.note = `Discard failed: ${e.message ?? e}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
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
    return div().id(`scope-${scope}`).h(22).px(8).flex().items_center().rounded_full().text_size(11).cursor_pointer()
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

// A file's status letter and color: Modified, Added, Deleted, Untracked, or C for a merge conflict.
function statusMark(f, t) {
  if (f.fresh) return ["U", t.ansi2];
  if (f.status === "U") return ["C", t.ansi1];
  if (f.status === "A") return ["A", t.ansi2];
  if (f.status === "D") return ["D", t.ansi1];
  return [f.status, t.ansi3];
}

function smallButton(id, label, color, t, onClick) {
  return div().id(id).h(22).px(8).flex().flex_none().items_center().rounded(5).cursor_pointer().text_size(11)
    .bg(color ?? t.background).text_color(color ? "#ffffff" : t.foreground).border_1().border_color(color ?? t.border)
    .hover((s) => color ? s.opacity(0.85) : s.bg(t.hover))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
    .child(label);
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
