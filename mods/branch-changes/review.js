import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { watchFolder, theme, settings, shared, setShared } from "herdr";
import { loadChanges, loadDiffs, viewKey, currentKey } from "./git.js";

const FILE_ROW = 32, GAP_ROW = 24, LINE_ROW = 20;

// The review pane: every changed file's diff in one list, for the repository in its props.
// It follows the panel's scope, commit and file picks, and tells the panel which file is at its top.
export class Review {
  constructor({ root, on }, cx) {
    this.root = root; this.on = on ?? null;
    this.files = []; this.diffs = {}; this.collapsed = new Set(); this.rows = []; this.sizes = []; this.tops = []; this.width = 300;
    this.scroll = VirtualListScrollHandle.new();
    this.refresh(cx);
    this.watch(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
    cx.timer.every(200, () => this.trackCurrent());
  }

  render(cx) {
    const t = theme(), view = this.view();
    if (selection(view) !== this.selection) this.refresh(cx);
    this.jump(view);
    const add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const commit = this.commits?.find((c) => c.hash === this.commit);
    const title = commit ? `${commit.short} ${commit.subject}` : this.scope === "branch" ? (this.base ? `${this.branch} vs ${this.base.ref}` : "Branch") : "Uncommitted changes";
    const empty = this.error || (this.loading && !this.files.length ? "Loading changes…" : "No changes");
    return v_flex().id("branch-review").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .child(h_flex().h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(title))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} files`))
        .child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      .child(div().flex_1().min_h(0).relative()
        .child(div().id("review-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(this.width).h_full().child(v_virtual_list("review-diff", this.rows.length, this.sizes, (i) => this.rows[i].key,
            (range) => this.rows.slice(range.start, range.end).map((row) => this.row(row, t))).track_scroll(this.scroll)
            .on_item_click((key, cx) => { if (key.startsWith("f:")) this.toggle(key.slice(2), cx); }).size_full())))
        .child(Scrollbar.vertical("review-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.files.length, (e) => e.child(div().absolute().top(8).px(12).text_color(t.dim).child(empty))));
  }

  view() { return shared(viewKey(this.root, this.on)) ?? { scope: "uncommitted", commit: null, jump: null }; }

  watch(cx) {
    if (this.on) return;
    cx.spawn(async (cx) => {
      try { for (;;) { await watchFolder(this.root); this.refresh(cx); } } catch { /* the timer still refreshes */ }
    });
  }

  refresh(cx) {
    if (this.loading) { this.again = true; return; }
    const view = this.view(), current = selection(view);
    if (current !== this.selection) { this.files = []; this.diffs = {}; this.collapsed.clear(); this.build(); }
    this.selection = current; this.scope = view.scope; this.loading = true; this.again = false;
    cx.spawn(async (cx) => {
      try {
        const changes = await loadChanges(this.root, this.on, view.scope, view.commit);
        const diffs = changes.args ? await loadDiffs(this.root, this.on, changes.args, changes.files) : {};
        if (this.selection !== current) return;
        Object.assign(this, { branch: changes.branch, base: changes.base, commits: changes.commits, commit: changes.commit, files: changes.files, diffs, error: changes.error });
        this.build();
      } catch (e) { if (this.selection === current) this.error = String(e); }
      finally {
        this.loading = false;
        if (this.again || selection(this.view()) !== this.selection) this.refresh(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  // Flattens the files into list rows: a header per file, then its hunks with the count of
  // unchanged lines skipped before each one.
  build() {
    const rows = [], sizes = [];
    let width = 300;
    const push = (row, size) => { rows.push(row); sizes.push(size); };
    this.files.forEach((file, fi) => {
      push({ kind: "file", key: `f:${file.path}`, file, fi }, FILE_ROW);
      if (this.collapsed.has(file.path)) return;
      const lines = this.diffs[file.path];
      if (!lines) return push({ kind: "note", key: `n:${file.path}`, text: "Loading…", fi }, LINE_ROW);
      let old = 0, next = 0, expected = 1;
      lines.forEach((line, li) => {
        const k = `${li}:${file.path}`, match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
        if (match) {
          old = +match[1]; next = +match[2];
          const skipped = next - expected, context = match[3];
          if (skipped > 0 || context) push({ kind: "gap", key: k, text: [skipped > 0 ? `⋯ ${skipped} unchanged line${skipped === 1 ? "" : "s"}` : "⋯", context].filter(Boolean).join("   "), fi }, GAP_ROW);
          return;
        }
        width = Math.max(width, line.length * 7.5 + 70);
        const kind = line[0], text = line.slice(1) || " ";
        if (kind === "-") push({ kind, key: k, number: old++, text, fi }, LINE_ROW);
        else if (kind === "+") { push({ kind, key: k, number: next++, text, fi }, LINE_ROW); expected = next; }
        else if (kind === " ") { old++; push({ kind, key: k, number: next++, text, fi }, LINE_ROW); expected = next; }
        else if (kind !== "\\") push({ kind: "note", key: k, text: line, fi }, LINE_ROW);
      });
    });
    let top = 0;
    this.tops = sizes.map((s) => { const at = top; top += s; return at; });
    this.rows = rows; this.sizes = sizes; this.width = width;
  }

  // Scrolls to the panel's last pick once its file is listed.
  jump(view) {
    const jump = view.jump;
    if (!jump || jump.n === this.jumped || !jump.path) return;
    if (!this.files.some((f) => f.path === jump.path)) { if (!this.loading) this.jumped = jump.n; return; }
    this.jumped = jump.n;
    if (this.collapsed.delete(jump.path)) this.build();
    const index = this.rows.findIndex((r) => r.kind === "file" && r.file.path === jump.path);
    if (index >= 0) this.scroll.scroll_to_item(index, "top");
  }

  // The file whose rows are at the top of the list.
  trackCurrent() {
    if (!this.rows.length) return;
    const y = this.scroll.offset().y + 1;
    let lo = 0, hi = this.tops.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.tops[mid] <= y) lo = mid; else hi = mid - 1; }
    const file = this.files[this.rows[lo].fi];
    if (file) this.setCurrent(file.path);
  }

  setCurrent(path) {
    const name = currentKey(this.root, this.on);
    if (shared(name) !== path) setShared(name, path);
  }

  toggle(path, cx) {
    if (!this.collapsed.delete(path)) this.collapsed.add(path);
    this.build();
    cx.notify();
  }

  row(row, t) {
    if (row.kind === "file") {
      const { file } = row, parts = file.path.split("/"), name = parts.pop(), open = !this.collapsed.has(file.path);
      return h_flex().id(row.key).w_full().h(FILE_ROW).flex_none().px(10).gap(8).items_center().bg(t.raised).border_t(1).border_b(1).border_color(t.border).cursor_pointer().text_size(13)
        .child(div().w(12).flex_none().text_color(t.dim).child(open ? "▾" : "▸"))
        .child(div().w(14).flex_none().text_size(11).text_color(file.status === "A" ? t.ansi2 : file.status === "D" ? t.ansi1 : t.blocked).child(file.status))
        .child(div().flex_none().font_semibold().child(name))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(parts.join("/")))
        .child(div().flex_1())
        .when(file.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${file.add}`)))
        .when(file.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${file.del}`)));
    }
    const mono = settings().font_family ?? "JetBrains Mono";
    if (row.kind === "gap") return div().font_family(mono).w_full().h(GAP_ROW).flex_none().flex().items_center().px(12).truncate().bg(t.background).text_color(t.dim).text_size(11).child(row.text);
    if (row.kind === "note") return div().w_full().h(LINE_ROW).flex_none().px(12).truncate().text_color(t.dim).child(row.text);
    const { kind, number, text } = row;
    return h_flex().w_full().h(LINE_ROW).flex_none().gap(10).border_l(3).font_family(mono).text_size(12)
      .border_color(kind === "+" ? t.ansi2 : kind === "-" ? t.ansi1 : "#00000000")
      .when(kind === "+", (e) => e.bg(t.ansi2 + "22")).when(kind === "-", (e) => e.bg(t.ansi1 + "22"))
      .child(div().w(36).flex_none().text_right().text_color(t.dim).child(String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }
}

const selection = (view) => `${view.scope}:${view.commit ?? ""}`;
