import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle, ScrollHandle, TextareaState, Textarea, InputState, Input } from "gpui-base";
import { watchFolder, theme, settings, shared, setShared, checking } from "herdr";
import { loadChanges, loadDiffs, loadSource, viewKey, currentKey, viewedKey, markKey, selection } from "./git.js";
import { loadComments, saveComments, target, format, pasteToAgent } from "./comments.js";
import { dismissed, justDismissed } from "./popup.js";
import { loadTags } from "./tags.js";
import { loadViewed, saveViewed, viewedId } from "./viewed.js";

// The list takes at most 10,000 rows; files past this many stay folded until clicked.
const MAX_ROWS = 9800;
const FILE_ROW = 32, GAP_ROW = 22, LINE_ROW = 20, GUTTER = 55;
// Where a line's text starts in its row: the border, the "+" column, the number and a space.
const TEXT_LEFT = 3 + 16 + 36 + 10;
const MAX_MATCHES = 5000, MAX_REFERENCES = 500, NAV = { w: 460, list: 300 };
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
// A gap row's buttons, after the gutter: all hidden lines, or 10 more under the hunk above or
// over the hunk below. Gaps of up to `all` lines get only the first.
const GAP = { left: GUTTER + 10, top: 3, height: 16, step: 10, all: 20 };
const COMMENT_HEAD = 26, COMMENT_LINE = 18, COMMENT_PAD = 10, COMMENT_LINES = 12;
// The comment box is a list row, and rows take no handlers: the list's own press handler finds
// its buttons by these offsets from the row's top left.
const BOX = { row: 168, card: 12, inset: 10, text: 88, buttonsTop: 130, buttonsHeight: 26 };
const BOX_BUTTONS = [{ id: "save", label: "Save", hint: "↵", w: 70 }, { id: "cancel", label: "Cancel", hint: "Esc", w: 84 }, { id: "delete", label: "Delete", hint: null, w: 64 }];
// A comment card's edit and delete icons, at its top right while the pointer is on it.
const CARD = { left: 12, max: 720, inset: 8, top: COMMENT_PAD / 2 + 1, icon: 22 };
const CARD_BUTTONS = [{ id: "edit", w: CARD.icon }, { id: "delete", w: CARD.icon }];
// A file header's Viewed checkbox, at its right end, inside the header's 10px padding.
const VIEWED = { w: 72, right: 10 };
const isLine = (row) => row?.kind === "+" || row?.kind === "-" || row?.kind === " ";

// The review pane: every changed file's diff in one list, for the repository in its props.
// It follows the panel's scope, commit and file picks, and tells the panel which file is at its top.
// The "+" on a line number (clicked, or dragged over a range) opens a comment box under the lines;
// comments go to the tab's agent. The header of the file at the top stays there while its lines
// scroll under it. Its Viewed checkbox folds a file until its diff changes. Dragging over the
// lines' text selects it for copying, and
// Cmd-F finds text in the lines shown. Cmd-click on a name goes to its definition in the
// changed files (from Universal Ctags), or lists its references in the review.
export class Review {
  constructor({ root, on }, cx) {
    this.root = root; this.on = on ?? null;
    this.files = []; this.diffs = {}; this.collapsed = new Set(); this.rows = []; this.sizes = []; this.tops = []; this.width = 300;
    this.comments = loadComments(this.root, this.on); this.selected = null; this.hover = null; this.editing = null;
    this.hoverCard = null; this.listOpen = false; this.hoverItem = null; this.bodyWidth = 600; this.bodyHeight = 400;
    // The definitions or references list ({title, items, x, y}), the name under the pointer while
    // Cmd is held ({index, start, end}), and the places navigation left, latest last.
    this.nav = null; this.link = null; this.trail = [];
    // Unchanged lines shown between hunks, by path: the diff they apply to and {top, bottom} per gap.
    // The new side of each file whose gaps were opened, as lines (null: unreadable).
    this.expanded = new Map(); this.sources = new Map();
    // The ids of the files marked viewed (see viewed.js), each shown file's id by path, and the ids
    // already folded for being viewed, so a viewed file opened by hand stays open.
    this.viewed = loadViewed(this.root, this.on); this.viewIds = new Map(); this.viewFolded = new Set();
    // The last viewed state told to the panel, and its last request to mark a file, already done.
    this.published = null; this.marked = shared(markKey(this.root, this.on))?.n;
    // Files folded only for the row limit (`limited`), and those clicked open anyway, latest first.
    this.limited = new Set(); this.wanted = [];
    // The text selection, {anchor, head}, each {key, col}: a row and a character in its text.
    // Lines are drawn in a monospace font, `charWidth` pixels a character.
    this.text = null; this.charWidth = 7.2; this.keyIndex = new Map();
    this.finding = false; this.findFocused = false; this.matches = []; this.match = -1; this.matchRows = new Map();
    this.findInput = InputState.new({ placeholder: "Find in changes" });
    this.findInput.on("change", (_e, cx) => { this.search(); this.revealMatch(); cx.notify(); });
    this.findInput.on("submit", (e, cx) => this.step(e.shift ? -1 : 1, cx));
    this.findInput.on("focus", () => { this.findFocused = true; });
    this.findInput.on("blur", () => { this.findFocused = false; });
    this.scroll = VirtualListScrollHandle.new(); this.scrollX = ScrollHandle.new(); this.handle = cx.focus_handle();
    this.composer = TextareaState.new({ placeholder: "Leave a comment", rows: 4 });
    this.composer.on("submit", (_e, cx) => this.saveComment(cx));
    if (checking()) return;
    this.refresh(cx);
    this.watch(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
    cx.timer.every(200, (cx) => { this.trackCurrent(); this.trackSticky(cx); });
  }

  render(cx) {
    const t = theme(), view = this.view();
    if (selection(view) !== this.selection) this.refresh(cx);
    this.jump(view);
    this.applyMark(cx);
    const add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const viewedCount = this.files.filter((f) => this.isViewed(f.path)).length;
    const commit = this.commits?.find((c) => c.hash === this.commit);
    const title = commit ? `${commit.short} ${commit.subject}` : this.scope === "branch" ? (this.base ? `${this.branch} vs ${this.base.ref}` : "Branch") : "Uncommitted changes";
    const empty = this.error || (this.loading && !this.files.length ? "Loading changes…" : "No changes");
    this.range = this.textRange();
    this.sticky = this.stickyState(); this.stickyShown = stickyKey(this.sticky);
    return v_flex().id("branch-review").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_modifiers_changed((e, cx) => { if (!e.modifiers.platform && this.link) { this.link = null; cx.notify(); } })
      .child(h_flex().h(36).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(title))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted)
          .child(viewedCount ? `${viewedCount}/${this.files.length} viewed` : `${this.files.length} files`))
        .child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      .when(this.finding, (e) => e.child(this.findBar(t)))
      .child(div().id("review-body").flex_1().min_h(0).relative()
        .on_mouse_down("left", (e, cx) => this.press(e, cx))
        .on_mouse_move((e, cx) => this.move(e, cx))
        .on_mouse_up("left", (e, cx) => this.lift(e, cx))
        .on_window_mouse_up("left", (_e, cx) => this.release(cx))
        .on_scroll_wheel((_e, cx) => this.trackSticky(cx))
        .on_size_change((size, cx) => {
          const zoom = Number(settings().zoom) || 1, width = size.width / zoom;
          this.bodyHeight = size.height / zoom;
          if (Math.abs(width - this.bodyWidth) > 1) { this.bodyWidth = width; cx.notify(); }
        })
        .on_hover((hovered, cx) => {
          if (hovered || (this.hover === null && this.hoverCard === null && !this.hoverButton)) return;
          this.hover = null; this.hoverCard = null; this.hoverButton = null;
          cx.notify();
        })
        .child(div().id("review-diff-x").size_full().overflow_x_scrollbar().track_scroll(this.scrollX)
          .child(div().w_full().min_w(this.width).h_full().child(v_virtual_list("review-diff", this.rows.length, this.sizes, (i) => this.rows[i].key,
            (range) => this.rows.slice(range.start, range.end).map((row, k) => this.row(row, range.start + k, t))).track_scroll(this.scroll)
            .on_item_click((key, cx) => this.clickItem(key, cx)).size_full())))
        .when(Boolean(this.sticky), (e) => e.child(this.stickyHeader(t)))
        .child(Scrollbar.vertical("review-diff").viewport_from_layout().absolute().inset_0())
        .child(div().id("review-char-probe").absolute().top(0).left(0).opacity(0).whitespace_nowrap().font_family(monoFont()).text_size(12)
          .on_size_change((size, cx) => {
            const width = size.width / (Number(settings().zoom) || 1) / 100;
            if (width > 0 && Math.abs(width - this.charWidth) > 0.01) { this.charWidth = width; this.build(); cx.notify(); }
          })
          .child("0".repeat(100)))
        .when(!this.rows.length, (e) => e.child(div().absolute().top(8).px(12).text_color(t.dim).child(empty)))
        .when(this.listOpen && this.comments.length > 0, (e) => e.child(this.commentList(t)))
        .when(Boolean(this.nav), (e) => e.child(this.navList(t))))
      .when(this.comments.length > 0 || Boolean(this.note), (e) => e.child(this.commentBar(t)));
  }

  // The panel is told nothing is viewed once no review pane shows it.
  close() { setShared(viewedKey(this.root, this.on), null); }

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
    if (current !== this.selection) { this.files = []; this.diffs = {}; this.collapsed.clear(); this.viewFolded.clear(); this.viewIds = new Map(); this.selected = null; this.build(); }
    this.selection = current; this.scope = view.scope; this.loading = true; this.again = false;
    cx.spawn(async (cx) => {
      try {
        const changes = await loadChanges(this.root, this.on, view.scope, view.commit, view.base ?? null);
        const diffs = changes.args ? await loadDiffs(this.root, this.on, changes.args, changes.files) : {};
        if (this.selection !== current) return;
        Object.assign(this, { branch: changes.branch, base: changes.base, commits: changes.commits, commit: changes.commit, files: changes.files, diffs, error: changes.error });
        this.foldViewed();
      } catch (e) { if (this.selection === current) this.error = String(e); }
      finally {
        this.loading = false;
        if (this.selection === current) { this.build(); this.publishViewed(); }
        if (this.again || selection(this.view()) !== this.selection) this.refresh(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  // Folds the files marked viewed, once per diff, after their diffs load.
  foldViewed() {
    this.viewIds = new Map(this.files.filter((f) => this.diffs[f.path]).map((f) => [f.path, viewedId(f, this.diffs[f.path])]));
    for (const [path, id] of this.viewIds) {
      if (this.viewed.has(id) && !this.viewFolded.has(id)) { this.collapsed.add(path); this.viewFolded.add(id); }
    }
  }

  isViewed(path) { return this.viewed.has(this.viewIds.get(path)); }

  // Marks a file viewed and folds it, or unmarks and opens it. From the sticky header, the folded
  // header then shows at the top.
  setViewed(path, viewed, cx, top = false) {
    const id = this.viewIds.get(path);
    if (!id) return;
    this.viewed.delete(id);
    if (viewed) { this.viewed.add(id); this.viewFolded.add(id); this.collapsed.add(path); this.wanted = this.wanted.filter((p) => p !== path); }
    else this.unfold(path);
    saveViewed(this.root, this.on, this.viewed);
    this.publishViewed();
    this.selected = null;
    this.build();
    const at = this.keyIndex.get(`f:${path}`);
    if (top && at !== undefined) this.scroll.scroll_to_item(at, "top");
    cx.notify();
  }

  // Tells the panel which of the shown files are viewed, when that changed.
  publishViewed() {
    const state = { selection: this.selection, files: Object.fromEntries([...this.viewIds.keys()].map((path) => [path, this.isViewed(path)])) };
    const text = JSON.stringify(state);
    if (text === this.published) return;
    this.published = text;
    setShared(viewedKey(this.root, this.on), state);
  }

  // Marks a file as the panel asked, once per request, when the request is for these changes.
  // Called from render, so the change runs after it.
  applyMark(cx) {
    const mark = shared(markKey(this.root, this.on));
    if (!mark || mark.n === this.marked) return;
    this.marked = mark.n;
    if (mark.selection === this.selection) cx.spawn(async (cx) => this.setViewed(mark.path, mark.viewed, cx));
  }

  // Flattens the files into list rows: a header per file, its hunks with the count of unchanged
  // lines skipped before each one, and each comment under the line it is anchored to. A comment
  // whose line is gone shows under its file's header, or at the top when its file is gone.
  // Past MAX_ROWS, files stay folded; ones clicked open get their rows first.
  build() {
    const rows = [], sizes = [], paths = new Set(this.files.map((f) => f.path));
    let width = 300;
    const push = (row) => { rows.push(row); sizes.push(row.size); };
    const editing = this.editing;
    const commentRow = (c, fi, outdated) => editing?.id === c.id ? composerRow(fi) : { kind: "comment", key: `c:${c.id}`, comment: c, fi, outdated, size: commentSize(c) };
    const composerRow = (fi) => ({ kind: "composer", key: "composer", fi, size: BOX.row });
    const fresh = editing && !editing.id ? editing.target : null;
    const sections = this.files.map((file, fi) => {
      if (this.collapsed.has(file.path)) return [];
      const lines = this.diffs[file.path];
      if (!lines) return [{ kind: "note", key: `n:${file.path}`, text: "Loading…", fi, size: LINE_ROW }];
      const comments = this.comments.filter((c) => c.path === file.path), draft = fresh?.path === file.path ? fresh : null;
      const body = this.fileBody(file, fi, lines), section = [];
      for (const r of body) if (isLine(r)) width = Math.max(width, r.text.length * this.charWidth + TEXT_LEFT + 25);
      const at = (c, r) => isLine(r) && (r.kind === "-") === (c.side === "old") && r.number === c.line;
      comments.filter((c) => !body.some((r) => at(c, r))).forEach((c) => section.push(commentRow(c, fi, true)));
      if (draft && !body.some((r) => at(draft, r))) section.push(composerRow(fi));
      for (const r of body) {
        section.push(r);
        comments.filter((c) => at(c, r)).forEach((c) => section.push(commentRow(c, fi, false)));
        if (draft && at(draft, r)) section.push(composerRow(fi));
      }
      return section;
    });
    const orphans = this.comments.filter((c) => !paths.has(c.path)).map((c) => commentRow(c, -1, true));
    let budget = MAX_ROWS - orphans.length - this.files.length;
    this.wanted = this.wanted.filter((p) => paths.has(p) && !this.collapsed.has(p));
    const order = [...this.wanted.map((p) => this.files.findIndex((f) => f.path === p)), ...this.files.keys()];
    const shown = new Set();
    this.limited = new Set();
    for (const fi of order) {
      if (shown.has(fi) || this.limited.has(this.files[fi].path)) continue;
      const section = sections[fi], wanted = this.wanted.includes(this.files[fi].path);
      if (section.length <= budget) { shown.add(fi); budget -= section.length; }
      else if (wanted && budget > 1) {
        sections[fi] = [...section.slice(0, budget - 1), { kind: "note", key: `n:${this.files[fi].path}`, text: "… too many rows to show the rest; fold other files to see more", fi, size: LINE_ROW }];
        shown.add(fi); budget = 0;
      } else this.limited.add(this.files[fi].path);
    }
    if (orphans.length && !this.files.length) push({ kind: "note", key: "n:orphans", fi: -1, size: LINE_ROW,
      text: this.error ?? (this.loading ? "Loading changes…" : "No changes. These comments are on files that no longer change.") });
    orphans.forEach(push);
    this.files.forEach((file, fi) => {
      push({ kind: "file", key: `f:${file.path}`, file, fi, limited: this.limited.has(file.path), size: FILE_ROW });
      if (shown.has(fi)) sections[fi].forEach(push);
    });
    // A selection stays on the same lines, or goes when they do.
    if (this.selected) {
      const from = rows.findIndex((r) => r.key === this.rows[this.selected.from]?.key), to = rows.findIndex((r) => r.key === this.rows[this.selected.to]?.key);
      this.selected = from >= 0 && to >= 0 ? { fi: rows[from].fi, from, to } : null;
    }
    let top = 0;
    this.tops = sizes.map((s) => { const at = top; top += s; return at; });
    this.rows = rows; this.sizes = sizes; this.width = width;
    this.keyIndex = new Map(rows.map((r, i) => [r.key, i]));
    if (this.text && !(this.keyIndex.has(this.text.anchor.key) && this.keyIndex.has(this.text.head.key))) this.text = null;
    this.search();
  }

  // A file's diff rows. Before each hunk, and after the last one when the file may go on, is a
  // gap of unchanged lines: the part opened from the file's new side shows as context lines,
  // and the rest as a row with buttons to show more.
  fileBody(file, fi, lines) {
    const path = file.path, signature = lines.join("\n");
    if (this.expanded.get(path)?.signature !== signature) { this.expanded.set(path, { signature, gaps: {} }); this.sources.delete(path); }
    const opened = this.expanded.get(path).gaps, source = this.sources.get(path);
    const body = [];
    let old = 0, next = 0, expected = 1, hunks = 0, trailing = 0;
    const gap = (key, from, to, context) => {
      const known = to !== null, total = known ? to - from + 1 : null;
      if (known && total <= 0) return;
      const open = opened[key] ?? { top: 0, bottom: 0 };
      const top = source && known ? Math.min(open.top, total) : 0, bottom = source && known ? Math.min(open.bottom, total - top) : 0;
      const line = (n) => ({ kind: " ", key: `e:${n}:${path}`, number: n, text: source[n - 1] || " ", fi, size: LINE_ROW });
      for (let n = from; n < from + top; n++) body.push(line(n));
      const hidden = known ? total - top - bottom : null;
      if (hidden !== 0) body.push({ kind: "gap", key: `g:${key}:${path}`, path, gap: key, hidden, from, to, first: from + top, last: known ? to - bottom : null, buttons: gapButtons(hidden, key !== "end"), context, fi, size: GAP_ROW });
      for (let n = to - bottom + 1; known && n <= to; n++) body.push(line(n));
    };
    lines.forEach((text, li) => {
      const k = `${li}:${path}`, match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(text);
      if (match) {
        old = +match[1]; next = +match[2]; hunks++; trailing = 0;
        gap(`h${next}`, expected, next - 1, match[3]);
        return;
      }
      const kind = text[0], rest = text.slice(1) || " ";
      if (kind === "-") { body.push({ kind, key: k, number: old++, text: rest, fi, size: LINE_ROW }); trailing = 0; }
      else if (kind === "+") { body.push({ kind, key: k, number: next++, text: rest, fi, size: LINE_ROW }); expected = next; trailing = 0; }
      else if (kind === " ") { old++; body.push({ kind, key: k, number: next++, text: rest, fi, size: LINE_ROW }); expected = next; trailing++; }
      else if (kind !== "\\") body.push({ kind: "note", key: k, text, fi, size: LINE_ROW });
    });
    // A hunk ends with fewer context lines than git's three only at the end of the file.
    if (hunks && trailing >= 3 && file.status !== "D") gap("end", expected, source ? source.length : source === null ? expected - 1 : null, "");
    return body;
  }

  // Opens part of a gap: all of it, 10 more lines under the hunk above, or 10 over the hunk below.
  // Its file's new side is read the first time.
  expand(row, id, cx) {
    this.openGap(row, (open) => {
      if (id === "all") open.top = Number.MAX_SAFE_INTEGER;
      else if (id === "down") open.top += GAP.step;
      else if (id === "up") open.bottom += GAP.step;
    }, cx);
  }

  // Opens a gap down to line `n` with 3 lines past it, or up to it, whichever shows fewer.
  showLine(row, n, cx, then) {
    this.openGap(row, (open) => {
      const above = n - row.from + 4, below = row.to === null ? Infinity : row.to - n + 4;
      if (above - open.top <= below - open.bottom) open.top = Math.max(open.top, above);
      else open.bottom = Math.max(open.bottom, below);
    }, cx, then);
  }

  // Changes how much of a gap is open, reading its file's new side the first time, then `then(cx)`.
  openGap(row, change, cx, then = null) {
    const state = this.expanded.get(row.path);
    if (!state) return;
    change(state.gaps[row.gap] ??= { top: 0, bottom: 0 });
    const done = (cx) => { this.build(); then?.(cx); cx.notify(); };
    if (this.sources.has(row.path)) return done(cx);
    const path = row.path, selection = this.selection;
    cx.spawn(async (cx) => {
      const lines = await loadSource(this.root, this.on, this.commit, path).catch(() => null);
      if (this.selection !== selection || this.expanded.get(path) !== state) return;
      this.sources.set(path, lines);
      done(cx);
    });
  }

  // Scrolls to the panel's last pick once its file is listed.
  jump(view) {
    const jump = view.jump;
    if (!jump || jump.n === this.jumped || !jump.path) return;
    if (!this.files.some((f) => f.path === jump.path)) { if (!this.loading) this.jumped = jump.n; return; }
    this.jumped = jump.n;
    if (this.unfold(jump.path)) this.build();
    const index = this.rows.findIndex((r) => r.kind === "file" && r.file.path === jump.path);
    if (index >= 0) this.scroll.scroll_to_item(index, "top");
  }

  // The file whose rows are at the top of the list.
  trackCurrent() {
    if (!this.rows.length) return;
    const file = this.files[this.rows[this.rowAt(0)].fi];
    if (file) this.setCurrent(file.path);
  }

  setCurrent(path) {
    const name = currentKey(this.root, this.on);
    if (shared(name) !== path) setShared(name, path);
  }

  // The header of the file whose rows are at the top of the list, as {index, push}: its row, and
  // how far the next file's header pushes it up. Null over comments on files no longer changed.
  stickyState() {
    if (!this.rows.length) return null;
    const fi = this.rows[this.rowAt(0)].fi, file = this.files[fi];
    if (!file) return null;
    const next = this.files[fi + 1], below = next ? this.tops[this.keyIndex.get(`f:${next.path}`)] - this.scroll.offset().y : Infinity;
    return { index: this.keyIndex.get(`f:${file.path}`), push: Math.max(0, Math.round(FILE_ROW - below)) };
  }

  // Redraws when scrolling changed the sticky header. Scrolling does not render the view itself.
  trackSticky(cx) {
    if (stickyKey(this.stickyState()) !== this.stickyShown) cx.notify();
  }

  // The sticky header, over the list's top. A click on it folds its file, or on its checkbox marks
  // it viewed, like one on the header in the list, then shows the folded header at the top.
  stickyHeader(t) {
    const { index, push } = this.sticky, row = this.rows[index], path = row.file.path;
    const part = (e) => `${path}/${this.onViewed(e, true) ? "viewed" : "header"}`;
    return div().id("review-sticky").absolute().top(0).left(0).right(0).h(FILE_ROW - push).overflow_hidden()
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        this.stickyPressed = part(e); this.handle.focus();
        if (this.text) { this.text = null; cx.notify(); }
      })
      .on_mouse_up("left", (e, cx) => {
        const pressed = this.stickyPressed;
        if (pressed !== part(e)) return;
        cx.stop_propagation();
        this.stickyPressed = null;
        if (pressed.endsWith("/viewed")) return this.setViewed(path, !this.isViewed(path), cx, true);
        this.toggle(path, cx);
        const at = this.keyIndex.get(`f:${path}`);
        if (at !== undefined) this.scroll.scroll_to_item(at, "top");
      })
      .child(div().absolute().top(-push).left(0).right(0).child(this.fileRow(row, t, "review-sticky-file")));
  }

  // The row at `y` pixels below the top of the list's viewport.
  rowAt(y) {
    const at = this.scroll.offset().y + y + 1;
    let lo = 0, hi = this.tops.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.tops[mid] <= at) lo = mid; else hi = mid - 1; }
    return lo;
  }

  // Pointer positions are window pixels; rows are laid out in the script's.
  pointer(e) {
    if (!e.local_position || !this.rows.length) return null;
    const zoom = Number(settings().zoom) || 1, y = e.local_position.y / zoom;
    if (y > this.tops[this.tops.length - 1] + this.sizes[this.sizes.length - 1] - this.scroll.offset().y) return null;
    if (this.sticky && y < FILE_ROW - this.sticky.push) return { index: this.sticky.index, gutter: false, sticky: true };
    return { index: this.rowAt(y), gutter: e.local_position.x / zoom + this.scrollX.offset().x < GUTTER };
  }

  // A press on the "+" in a line's gutter starts a range; releasing it opens the comment box.
  // A press on a row's button only marks it; the button acts when released over it (`lift`).
  press(e, cx) {
    const at = this.pointer(e), kind = at && this.rows[at.index].kind;
    this.stickyPressed = null; this.viewedPress = null;
    if (kind === "file") {
      this.pressed = this.rowButton(e, at.index);
      if (this.pressed) this.viewedPress = this.pressed.key;
    }
    if (kind === "composer" || kind === "gap" || kind === "comment") {
      this.pressed = this.rowButton(e, at.index);
      return;
    }
    this.handle.focus();
    if (!at || !isLine(this.rows[at.index])) {
      if (this.text) { this.text = null; cx.notify(); }
      return;
    }
    if (!at.gutter && e.modifiers.platform) return this.navigate(at.index, this.column(e, at.index), false, cx);
    if (!at.gutter) return this.pressText(e, at.index, cx);
    if (this.editing) return;
    this.selected = { fi: this.rows[at.index].fi, from: at.index, to: at.index };
    this.dragging = true; this.note = null; this.text = null;
    cx.notify();
  }

  // A press on a line's text: one click starts a selection, two select a word, three the line.
  // Shift moves the selection's end to the press.
  pressText(e, index, cx) {
    const row = this.rows[index], col = this.column(e, index), point = (c) => ({ key: row.key, col: c });
    if (e.modifiers.shift && this.text) this.text.head = point(col);
    else if (e.click_count === 2) { const [start, end] = wordAt(row.text, col); this.text = { anchor: point(start), head: point(end) }; }
    else if (e.click_count >= 3) this.text = { anchor: point(0), head: point(row.text.length) };
    else this.text = { anchor: point(col), head: point(col) };
    this.selecting = e.click_count < 2;
    cx.notify();
  }

  // The character boundary nearest the pointer in a line row's text.
  column(e, index) {
    const zoom = Number(settings().zoom) || 1, x = e.local_position.x / zoom + this.scrollX.offset().x - TEXT_LEFT;
    return Math.max(0, Math.min(this.rows[index].text.length, Math.round(x / this.charWidth)));
  }

  move(e, cx) {
    const at = this.pointer(e), index = at && isLine(this.rows[at.index]) ? at.index : null;
    if (this.selecting && e.pressed_button === "left") {
      if (!at) return;
      const head = { key: this.rows[at.index].key, col: index === null ? 0 : this.column(e, index) };
      if (head.key !== this.text.head.key || head.col !== this.text.head.col) { this.text.head = head; cx.notify(); }
      return;
    }
    if (this.dragging && e.pressed_button === "left") {
      if (index !== null && this.rows[index].fi === this.selected.fi && index !== this.selected.to) { this.selected.to = index; cx.notify(); }
      return;
    }
    const card = at && this.rows[at.index].kind === "comment" ? at.index : null;
    const under = at && this.rowButton(e, at.index, at.sticky), button = under ? `${under.key}/${under.id}` : null;
    const link = e.modifiers.platform && index !== null && !at.gutter ? this.nameAt(index, this.column(e, index)) : null;
    const linkChanged = link?.index !== this.link?.index || link?.start !== this.link?.start;
    if (index !== this.hover || card !== this.hoverCard || button !== this.hoverButton || linkChanged) {
      this.hover = index; this.hoverCard = card; this.hoverButton = button; this.link = link;
      cx.notify();
    }
  }

  release(cx) {
    this.selecting = false;
    if (!this.dragging) return;
    this.dragging = false;
    this.startComment(cx);
  }

  lift(e, cx) {
    const pressed = this.pressed, at = this.pointer(e);
    this.pressed = null;
    if (!pressed || !at) return;
    const button = this.rowButton(e, at.index, at.sticky);
    if (button?.key === pressed.key && button.id === pressed.id) button.act(cx);
  }

  // The button under the pointer in a row that has them, with what it does: the comment box's
  // (the rest of the box belongs to its text field), a comment card's icons, or a gap's.
  // Which of a row's buttons the pointer is on, for its hover look.
  hovered(key) {
    const [rowKey, id] = this.hoverButton?.split(/\/(?=[^/]*$)/) ?? [];
    return rowKey === key ? id : null;
  }

  rowButton(e, index, sticky = false) {
    const row = this.rows[index];
    const found = (id, act) => id ? { key: row.key, id, act } : null;
    if (row.kind === "file") {
      const path = row.file.path;
      return found(this.viewIds.has(path) && this.onViewed(e, sticky) ? "viewed" : null, (cx) => this.setViewed(path, !this.isViewed(path), cx));
    }
    if (row.kind === "composer") {
      const id = this.buttonAt(e, index, BOX.card + BOX.inset, BOX.buttonsTop, BOX.buttonsHeight, this.boxButtons());
      return found(id, (cx) => id === "save" ? this.saveComment(cx) : id === "cancel" ? this.cancelComment(cx) : this.deleteComment(cx));
    }
    if (row.kind === "comment") {
      const left = CARD.left + this.cardWidth() - 1 - CARD.inset - (CARD.icon * 2 + 6), comment = row.comment;
      const id = this.buttonAt(e, index, left, CARD.top, CARD.icon, CARD_BUTTONS);
      return found(id, (cx) => id === "edit" ? this.editComment(comment.id, cx) : this.removeComment(comment.id, cx));
    }
    if (row.kind === "gap") {
      const id = this.buttonAt(e, index, GAP.left, GAP.top, GAP.height, row.buttons);
      return found(id, (cx) => this.expand(row, id, cx));
    }
    return null;
  }

  // Whether the pointer is on a file header's Viewed checkbox. A header's contents span the pane;
  // one in the list scrolls sideways with the diff.
  onViewed(e, sticky) {
    const x = e.local_position.x / (Number(settings().zoom) || 1);
    const right = this.bodyWidth - (sticky ? 0 : this.scrollX.offset().x) - VIEWED.right;
    return x >= right - VIEWED.w && x < right;
  }

  cardWidth() { return Math.max(240, Math.min(CARD.max, this.bodyWidth - 2 * CARD.left)); }

  // Which of a row's buttons, laid out left to right from (left, top) with 6px gaps, is under the press.
  buttonAt(e, index, left, top, height, buttons) {
    const zoom = Number(settings().zoom) || 1;
    let x = e.local_position.x / zoom + this.scrollX.offset().x - left;
    const y = e.local_position.y / zoom + this.scroll.offset().y - this.tops[index] - top;
    if (y < 0 || y > height) return null;
    for (const b of buttons) {
      if (x >= 0 && x < b.w) return b.id;
      x -= b.w + 6;
    }
    return null;
  }

  boxButtons() { return BOX_BUTTONS.filter((b) => b.id !== "delete" || this.editing?.id); }

  // A click on a file header folds it, unless it was on the Viewed checkbox, which acts on release.
  clickItem(key, cx) {
    if (key.startsWith("f:") && key !== this.viewedPress) this.toggle(key.slice(2), cx);
  }

  // Cmd-F finds, Cmd-G and Cmd-Shift-G step through the matches. Cmd-C and Cmd-A copy and select
  // the lines' text while the diff itself has the keyboard, not a text field. F12 goes to the
  // definition of the selected name, Shift-F12 lists its references, and Ctrl-minus goes back.
  key(e, cx) {
    const m = e.modifiers, cmd = m.platform && !m.control && !m.alt, key = e.key.toLowerCase(), diff = this.handle.is_focused();
    if (cmd && !m.shift && key === "f") this.openFind(cx);
    else if (key === "f12" && diff && this.text) this.navigate(this.keyIndex.get(this.text.head.key), this.text.head.col, m.shift, cx);
    else if (key === "-" && m.control && !m.platform && !m.alt) this.back(cx);
    else if (cmd && key === "g" && this.finding) this.step(m.shift ? -1 : 1, cx);
    else if (cmd && !m.shift && key === "c" && diff && this.range) cx.write_to_clipboard(this.selectedText());
    else if (cmd && !m.shift && key === "a" && diff) this.selectAll(cx);
    else if (key !== "escape" || !this.escape(cx)) return;
    cx.stop_propagation();
  }

  escape(cx) {
    if (this.nav) { this.nav = null; cx.notify(); }
    else if (this.finding && (this.findFocused || !this.editing)) this.closeFind(cx);
    else if (this.editing) this.cancelComment(cx);
    else if (this.listOpen) { this.listOpen = false; cx.notify(); }
    else if (this.text) { this.text = null; cx.notify(); }
    else return false;
    return true;
  }

  // The selection as row indices and columns, start first. Null when nothing is selected.
  textRange() {
    if (!this.text) return null;
    const at = ({ key, col }) => ({ index: this.keyIndex.get(key), col });
    let from = at(this.text.anchor), to = at(this.text.head);
    if (from.index === undefined || to.index === undefined) return null;
    if (to.index < from.index || (to.index === from.index && to.col < from.col)) [from, to] = [to, from];
    return from.index === to.index && from.col === to.col ? null : { from, to };
  }

  selectedText() {
    const range = this.textRange(), lines = [];
    if (!range) return "";
    for (let i = range.from.index; i <= range.to.index; i++) {
      const row = this.rows[i];
      if (!isLine(row)) continue;
      const text = row.text === " " ? "" : row.text;
      lines.push(text.slice(i === range.from.index ? range.from.col : 0, i === range.to.index ? range.to.col : text.length));
    }
    return lines.join("\n");
  }

  selectAll(cx) {
    const lines = this.rows.filter(isLine), first = lines[0], last = lines[lines.length - 1];
    if (!first) return;
    this.text = { anchor: { key: first.key, col: 0 }, head: { key: last.key, col: last.text.length } };
    cx.notify();
  }

  // Opens the find bar with its query selected, or the selected text when it is on one line.
  openFind(cx) {
    const picked = this.selectedText();
    if (picked && !picked.includes("\n")) this.findInput.set_value(picked);
    this.finding = true;
    this.findInput.set_selected_range({ start: 0, end: this.findInput.value().length });
    this.findInput.focus();
    this.search();
    this.revealMatch();
    cx.notify();
  }

  closeFind(cx) {
    this.finding = false;
    this.search();
    this.handle.focus();
    cx.notify();
  }

  // Finds the query, ignoring case, in the lines shown. The current match stays on the same text
  // while it still matches; otherwise it is the first one from the top of the view down.
  search() {
    const query = this.finding ? this.findInput.value().toLowerCase() : "", previous = this.matches[this.match];
    this.matches = []; this.matchRows = new Map(); this.match = -1;
    if (!query) return;
    for (let i = 0; i < this.rows.length && this.matches.length < MAX_MATCHES; i++) {
      const row = this.rows[i];
      if (!isLine(row)) continue;
      const text = row.text.toLowerCase();
      for (let at = text.indexOf(query); at >= 0 && this.matches.length < MAX_MATCHES; at = text.indexOf(query, at + query.length)) {
        const match = { index: i, key: row.key, start: at, end: at + query.length };
        this.matches.push(match);
        this.matchRows.set(i, [...this.matchRows.get(i) ?? [], match]);
      }
    }
    if (!this.matches.length) return;
    const same = previous ? this.matches.findIndex((m) => m.key === previous.key && m.start === previous.start) : -1;
    const top = this.rowAt(0);
    this.match = same >= 0 ? same : Math.max(0, this.matches.findIndex((m) => m.index >= top));
  }

  step(by, cx) {
    const n = this.matches.length;
    if (!n) return;
    this.match = (this.match + by + n) % n;
    this.revealMatch();
    cx.notify();
  }

  revealMatch() {
    const match = this.matches[this.match];
    if (match) this.scroll.scroll_to_item(match.index, "center");
  }

  selectedTarget() {
    const { from, to } = this.selected, rows = this.rows.slice(Math.min(from, to), Math.max(from, to) + 1).filter(isLine);
    return target(this.files[this.selected.fi].path, rows);
  }

  startComment(cx) {
    if (!this.selected) return;
    this.editing = { id: null, target: this.selectedTarget() };
    this.composer.set_value(""); this.composer.focus();
    this.build();
    cx.notify();
  }

  editComment(id, cx) {
    const comment = this.comments.find((c) => c.id === id);
    if (!comment) return;
    if (this.unfold(comment.path)) this.build();
    this.editing = { id, target: comment };
    this.composer.set_value(comment.body); this.composer.focus();
    this.build();
    this.reveal("composer");
    cx.notify();
  }

  saveComment(cx) {
    const body = this.composer.value().trim(), editing = this.editing;
    if (!editing) return;
    if (!body) return this.cancelComment(cx);
    const { path, side, line, ref, quote } = editing.target;
    this.comments = editing.id ? this.comments.map((c) => c.id === editing.id ? { ...c, body } : c)
      : [...this.comments, { id: String(Date.now()), path, side, line, ref, quote, body, scope: this.scopeLabel() }];
    this.finishEditing(cx);
  }

  deleteComment(cx) {
    this.comments = this.comments.filter((c) => c.id !== this.editing?.id);
    this.finishEditing(cx);
  }

  removeComment(id, cx) {
    if (this.editing?.id === id) return this.deleteComment(cx);
    this.comments = this.comments.filter((c) => c.id !== id);
    saveComments(this.root, this.on, this.comments);
    if (!this.comments.length) this.listOpen = false;
    this.build();
    cx.notify();
  }

  // Scrolls a comment's card (or the comment box) into the middle of the list.
  showComment(id, cx) {
    const comment = this.comments.find((c) => c.id === id);
    if (comment && this.unfold(comment.path)) this.build();
    this.reveal(this.editing?.id === id ? "composer" : `c:${id}`);
    cx.notify();
  }

  // Unfolds a file, putting it first for the row limit when that folded it. True if it was folded.
  unfold(path) {
    const limited = this.limited.has(path);
    if (limited) this.wanted = [path, ...this.wanted.filter((p) => p !== path)];
    return this.collapsed.delete(path) || limited;
  }

  reveal(key) {
    const index = this.rows.findIndex((r) => r.key === key);
    if (index >= 0) this.scroll.scroll_to_item(index, "center");
  }

  scopeLabel() {
    const commit = this.commits?.find((c) => c.hash === this.commit);
    return commit ? commit.short : this.scope === "branch" ? "Branch" : "Uncommitted";
  }

  cancelComment(cx) {
    this.editing = null; this.selected = null; this.composer.blur(); this.handle.focus();
    this.build();
    cx.notify();
  }

  finishEditing(cx) {
    saveComments(this.root, this.on, this.comments);
    this.editing = null; this.selected = null; this.composer.set_value(""); this.composer.blur(); this.handle.focus();
    this.build();
    cx.notify();
  }

  send(cx) {
    const text = `Review comments:\n\n${this.comments.map(format).join("\n\n")}\n`;
    this.note = pasteToAgent(text, cx);
    if (!this.note) { this.comments = []; this.listOpen = false; saveComments(this.root, this.on, []); this.build(); }
    cx.notify();
  }

  toggle(path, cx) {
    if (this.limited.has(path)) this.wanted = [path, ...this.wanted.filter((p) => p !== path)];
    else if (!this.collapsed.delete(path)) { this.collapsed.add(path); this.wanted = this.wanted.filter((p) => p !== path); }
    this.selected = null;
    this.build();
    cx.notify();
  }

  composerRow(t) {
    const { path, ref } = this.editing.target;
    return div().w_full().h(BOX.row).flex_none().pl(BOX.card).pr(12).pt(4).pb(4)
      .child(v_flex().w(720).h_full().rounded(8).border_1().border_color(t.accent).bg(t.raised).px(BOX.inset).pt(8).gap(6)
        .child(div().h(18).truncate().text_size(11).text_color(t.dim).child(`${this.editing.id ? "Edit comment on" : "Comment on"} ${path} ${ref}`))
        .child(div().h(BOX.text).flex_none().overflow_hidden().rounded(6).border_1().border_color(t.border).bg(t.background).px(8).py(4)
          .child(Textarea.new(this.composer).text_size(12).text_color(t.foreground)))
        .child(buttonStrip(this.boxButtons(), BOX.buttonsHeight, "save", this.hovered("composer"), t)));
  }

  // The name at a column of a line row, as {index, start, end}, or null on anything else.
  nameAt(index, col) {
    const row = this.rows[index];
    if (!isLine(row)) return null;
    const [start, end] = wordAt(row.text, col);
    return IDENTIFIER.test(row.text.slice(start, end)) ? { index, start, end } : null;
  }

  // Goes to the definition of the name at a line's column, when ctags finds one in the changed
  // files; lists them when there are several. On the definition itself, or with none, or with
  // `references`, it lists the name's references in the review instead.
  navigate(index, col, references, cx) {
    const at = index === undefined ? null : this.nameAt(index, col);
    if (!at) return;
    const row = this.rows[index], name = row.text.slice(at.start, at.end);
    const from = { path: this.files[row.fi].path, key: row.key, start: at.start, end: at.end };
    const place = { x: TEXT_LEFT + at.start * this.charWidth - this.scrollX.offset().x, y: this.tops[index] - this.scroll.offset().y };
    this.link = null;
    if (references) return this.showReferences(name, from, place, null, cx);
    const selection = this.selection, paths = this.files.filter((f) => f.status !== "D").map((f) => f.path);
    cx.spawn(async (cx) => {
      let tags;
      try { tags = await loadTags(this.root, this.on, this.commit, paths); } catch (e) { this.note = e.message ?? String(e); cx.notify(); return; }
      if (this.selection !== selection) return;
      this.note = null;
      const found = tags.filter((t) => t.name === name);
      const here = row.kind !== "-" && found.some((d) => d.path === from.path && d.line === row.number);
      if (!found.length || here) this.showReferences(name, from, place, here ? null : "No definition in the changes", cx);
      else if (found.length === 1) this.goToDefinition(found[0], name, from, cx);
      else {
        this.nav = { ...place, title: `${found.length} definitions of ${name}`, items: found.map((d) => ({
          definition: d, name, from, text: d.scope ? `${d.scope}.${d.name}` : d.name, where: `${d.kind} · ${d.path}:${d.line}` })) };
        cx.notify();
      }
    });
  }

  // Lists where the name is used as a whole word in the changes' lines, folded files included.
  showReferences(name, from, place, note, cx) {
    const items = [];
    this.files.forEach((file, fi) => {
      const lines = this.diffs[file.path];
      if (!lines) return;
      for (const row of this.fileBody(file, fi, lines)) {
        if (!isLine(row) || items.length >= MAX_REFERENCES) continue;
        for (const start of occurrences(row.text, name)) {
          if (row.key === from.key && start === from.start) continue;
          items.push({ target: { path: file.path, key: row.key, start, end: start + name.length }, from, text: row.text.trim(),
            where: `${file.path}:${row.number}${row.kind === "-" ? " (removed)" : ""}` });
        }
      }
    });
    const count = `${items.length}${items.length >= MAX_REFERENCES ? "+" : ""} reference${items.length === 1 ? "" : "s"} to ${name}`;
    this.nav = { ...place, title: note ? `${note} · ${count}` : count, items };
    cx.notify();
  }

  pick(item, cx) {
    this.nav = null;
    if (item.definition) this.goToDefinition(item.definition, item.name, item.from, cx);
    else this.goTo(item.target, item.from, cx);
  }

  // Shows a definition's line, opening the gap it is in when the review hides it.
  goToDefinition(definition, name, from, cx, opened = false) {
    const { path, line } = definition;
    if (this.unfold(path)) this.build();
    const fi = this.files.findIndex((f) => f.path === path);
    const row = this.rows.find((r) => r.fi === fi && (r.kind === "+" || r.kind === " ") && r.number === line);
    if (row) {
      const start = occurrences(row.text, name)[0] ?? 0;
      return this.goTo({ path, key: row.key, start, end: start + (row.text.startsWith(name, start) ? name.length : 0) }, from, cx);
    }
    const gap = this.rows.find((r) => r.kind === "gap" && r.fi === fi && line >= r.first && (r.last === null || line <= r.last));
    if (gap && !opened) return this.showLine(gap, line, cx, (cx) => this.goToDefinition(definition, name, from, cx, true));
    this.note = `${name} is defined at ${path}:${line}, which the review does not show`;
    cx.notify();
  }

  // Selects a name in a line and scrolls it to the middle, remembering `from` for going back.
  goTo(target, from, cx) {
    if (this.unfold(target.path)) this.build();
    const index = this.keyIndex.get(target.key);
    if (index === undefined) return;
    if (from) this.trail = [...this.trail.slice(-49), from];
    this.text = { anchor: { key: target.key, col: target.start }, head: { key: target.key, col: target.end } };
    this.scroll.scroll_to_item(index, "center");
    this.handle.focus();
    cx.notify();
  }

  back(cx) {
    const last = this.trail.pop();
    if (last) this.goTo(last, null, cx);
  }

  // The definitions or references, under the name they are for (over it, low in the pane).
  navList(t) {
    const { x, y, title, items } = this.nav, below = y + LINE_ROW + NAV.list + 40 < this.bodyHeight || y < this.bodyHeight / 2;
    const left = Math.max(8, Math.min(x - 8, this.bodyWidth - NAV.w - 8));
    return v_flex().absolute().left(left).w(NAV.w).rounded(10).border_1().border_color(t.border).bg(t.raised).shadow_lg().overflow_hidden()
      .when(below, (e) => e.top(y + LINE_ROW + 2)).when(!below, (e) => e.bottom(this.bodyHeight - y + 2))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { this.nav = null; cx.notify(); })
      .child(div().h(28).flex_none().px(10).flex().items_center().border_b(1).border_color(t.border).truncate().text_size(11).text_color(t.dim).child(title))
      .when(!items.length, (e) => e.child(div().px(10).py(8).text_size(12).text_color(t.dim).child("Nothing else in the review uses it")))
      .child(v_flex().id("review-nav-list").max_h(NAV.list).overflow_y_scrollbar().p(4).children(items.map((item, i) =>
        v_flex().id(`review-nav-${i}`).flex_none().px(8).py(4).rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.pick(item, cx))
          .child(div().truncate().font_family(monoFont()).text_size(12).child(item.text || " "))
          .child(div().truncate().text_size(11).text_color(t.dim).child(item.where)))));
  }

  findBar(t) {
    const query = this.findInput.value(), n = this.matches.length;
    const count = !query ? "" : n ? `${this.match + 1}/${n}${n >= MAX_MATCHES ? "+" : ""}` : "No results";
    return h_flex().h(36).flex_none().px(12).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().id("review-find").flex_1().min_w(0).h(26).px(8).flex().items_center().rounded(6).border_1().border_color(t.accent).cursor_text()
        .child(Input.new(this.findInput).h_full().text_size(12).text_color(t.foreground)))
      .child(div().flex_none().min_w(56).text_right().text_size(11).text_color(query && !n ? t.ansi1 : t.dim).child(count))
      .child(textButton("find-prev", "↑", t, (cx) => this.step(-1, cx)))
      .child(textButton("find-next", "↓", t, (cx) => this.step(1, cx)))
      .child(textButton("find-close", "✕", t, (cx) => this.closeFind(cx)));
  }

  commentBar(t) {
    const n = this.comments.length;
    return h_flex().flex_none().h(40).px(12).gap(8).items_center().border_t(1).border_color(t.border)
      .when(n > 0, (e) => e.child(h_flex().id("review-comments").h(26).px(8).gap(6).items_center().rounded_full().cursor_pointer().text_size(13).text_color(t.accent)
        .when(this.listOpen, (e) => e.bg(t.hover)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (!this.listOpen && justDismissed(this, "comments")) return;
          this.listOpen = !this.listOpen;
          cx.notify();
        })
        .child(svg("mods/branch-changes/comment.svg").size(14).flex_none().text_color(t.accent))
        .child(`${n} Comment${n === 1 ? "" : "s"}`)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.ansi1).child(this.note ?? ""))
      .when(n > 0, (e) => e.child(barButton("send", "Send to agent", null, t, (cx) => this.send(cx), true)));
  }

  // The comments by file, above the comment bar. A click shows one in the diff.
  commentList(t) {
    const paths = [...new Set([...this.files.map((f) => f.path), ...this.comments.map((c) => c.path)])].filter((p) => this.comments.some((c) => c.path === p));
    return div().absolute().left(12).bottom(8).w(380).rounded(12).border_1().border_color(t.border).bg(t.raised).shadow_lg().overflow_hidden()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { this.listOpen = false; dismissed(this, "comments"); cx.notify(); })
      .child(v_flex().id("review-comment-list").max_h(420).overflow_y_scrollbar().p(6).gap(2).children(paths.map((path) => {
        const comments = this.comments.filter((c) => c.path === path), parts = path.split("/"), name = parts.pop();
        return v_flex().flex_none().gap(2)
          .child(h_flex().h(32).flex_none().px(8).gap(8).items_center()
            .child(div().flex_none().font_semibold().text_size(14).child(name))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(parts.join("/")))
            .child(div().flex_none().size(20).rounded_full().bg(t.hover).flex().items_center().justify_center().text_size(11).child(String(comments.length))))
          .children(comments.map((c) => {
            const hovered = this.hoverItem === c.id;
            return v_flex().id(`review-item-${c.id}`).flex_none().px(8).py(6).gap(4).rounded(8).cursor_pointer().hover((s) => s.bg(t.hover))
              .on_hover((on, cx) => { if (on) this.hoverItem = c.id; else if (this.hoverItem === c.id) this.hoverItem = null; cx.notify(); })
              .on_click((_e, cx) => this.showComment(c.id, cx))
              .child(h_flex().h(22).gap(8).items_center().text_size(12).text_color(t.dim)
                .child(div().child(c.ref))
                .when(Boolean(c.scope), (e) => e.child(div().px(6).rounded(5).border_1().border_color(t.border).text_size(11).font_semibold().child(c.scope)))
                .child(div().flex_1())
                .when(hovered, (e) => e
                  .child(iconButton(`review-edit-${c.id}`, "pencil", t, (cx) => { this.listOpen = false; this.editComment(c.id, cx); }))
                  .child(iconButton(`review-delete-${c.id}`, "trash", t, (cx) => this.removeComment(c.id, cx)))))
              .child(div().text_size(13).child(c.body));
          }));
      })));
  }

  row(row, index, t) {
    const mono = monoFont();
    if (row.kind === "file") return this.fileRow(row, t, row.key);
    if (row.kind === "composer") return this.composerRow(t);
    if (row.kind === "comment") {
      const c = row.comment, lines = c.body.split("\n").slice(0, COMMENT_LINES), hovered = index === this.hoverCard;
      return div().w_full().h(row.size).flex_none().pl(CARD.left).py(COMMENT_PAD / 2)
        .child(v_flex().w(this.cardWidth()).h_full().rounded(8).border_1().border_l(3).border_color(t.accent).bg(t.raised).pl(10).pr(CARD.inset)
          .child(h_flex().h(COMMENT_HEAD - 4).gap(8).items_center().text_size(11).text_color(t.dim)
            .child(div().min_w(0).truncate().child(row.fi < 0 ? `${c.path} ${c.ref}` : c.ref))
            .when(Boolean(c.scope), (e) => e.child(div().px(5).rounded(4).border_1().border_color(t.border).font_semibold().child(c.scope)))
            .when(row.outdated, (e) => e.child(div().px(5).rounded(4).border_1().border_color(t.border).child("outdated")))
            .child(div().flex_1())
            .when(hovered, (e) => e.child(h_flex().gap(6)
              .child(iconFace("pencil", this.hovered(row.key) === "edit", t)).child(iconFace("trash", this.hovered(row.key) === "delete", t)))))
          .children(lines.map((l) => div().h(COMMENT_LINE).truncate().text_size(12).child(l || " "))));
    }
    if (row.kind === "gap") return h_flex().w_full().h(GAP_ROW).flex_none().pl(GAP.left).pt(GAP.top).gap(10).items_start()
      .child(h_flex().h(GAP.height).flex_none().gap(6).children(row.buttons.map((b) => {
        const hovered = this.hoverButton === `${row.key}/${b.id}`;
        return div().w(b.w).h_full().flex().items_center().justify_center().rounded_full().border_1().cursor_pointer().text_size(10)
          .border_color(hovered ? t.accent : t.border).bg(hovered ? t.hover : "#00000000").text_color(hovered ? t.foreground : t.dim).child(b.label);
      })))
      .when(Boolean(row.context), (e) => e.child(div().h(GAP.height).flex().items_center().min_w(0).truncate().font_family(mono).text_size(11).text_color(t.dim).child(row.context)));
    if (row.kind === "note") return div().w_full().h(LINE_ROW).flex_none().px(12).truncate().text_color(t.dim).child(row.text);
    const { kind, number, text } = row, s = this.selected;
    const picked = s && index >= Math.min(s.from, s.to) && index <= Math.max(s.from, s.to);
    const plus = index === this.hover && !this.dragging && !this.editing;
    return h_flex().w_full().h(LINE_ROW).flex_none().border_l(3).font_family(mono).text_size(12)
      .border_color(picked ? t.accent : kind === "+" ? t.ansi2 : kind === "-" ? t.ansi1 : "#00000000")
      .when(picked, (e) => e.bg(t.accent + "40"))
      .when(!picked && kind === "+", (e) => e.bg(t.ansi2 + "22")).when(!picked && kind === "-", (e) => e.bg(t.ansi1 + "22"))
      .child(div().w(16).flex_none().flex().items_center().justify_center()
        .when(plus, (e) => e.child(div().size(14).rounded(3).bg(t.accent).text_color("#ffffff").text_size(11).flex().items_center().justify_center().child("+"))))
      .child(div().w(36).flex_none().text_right().text_color(t.dim).child(String(number)))
      .child(div().w(10).flex_none())
      .child(div().flex_1().min_w(0).truncate().relative().when(this.link?.index === index, (e) => e.cursor_pointer()).when(this.link?.index !== index, (e) => e.cursor_text())
        .children(this.marks(index, text.length, t).map((m) => div().absolute().top(0).bottom(0).left(m.start * this.charWidth)
          .w(Math.max(m.end - m.start, 0.5) * this.charWidth).bg(m.color).when(Boolean(m.border), (e) => e.border_1().border_color(m.border))
          .when(Boolean(m.underline), (e) => e.border_b(1).border_color(m.underline))))
        .child(text));
  }

  fileRow(row, t, id) {
    const { file } = row, parts = file.path.split("/"), name = parts.pop(), open = !this.collapsed.has(file.path) && !row.limited;
    // The background spans the diff's width; the contents span the pane's, so the counts and
    // the Viewed box stay in view when long lines make the diff wider than the pane.
    return div().id(id).w_full().h(FILE_ROW).flex_none().bg(t.raised).border_t(1).border_b(1).border_color(t.border).cursor_pointer()
      .child(h_flex().w(this.bodyWidth).h_full().px(10).gap(8).items_center().text_size(13)
        .child(div().w(12).flex_none().text_color(t.dim).child(open ? "▾" : "▸"))
        .child(div().w(14).flex_none().text_size(11).text_color(file.status === "A" ? t.ansi2 : file.status === "D" ? t.ansi1 : t.blocked).child(file.status))
        .child(div().flex_none().font_semibold().child(name))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(file.from ? `← ${file.from}` : parts.join("/")))
        .child(div().flex_1())
        .when(row.limited, (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child("Large diff · click to show")))
        .when(file.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${file.add}`)))
        .when(file.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${file.del}`)))
        .when(this.viewIds.has(file.path), (e) => e.child(this.viewedBox(this.isViewed(file.path), this.hovered(row.key) === "viewed", t))));
  }

  // Drawn without handlers: `onViewed` finds it by its width.
  viewedBox(viewed, over, t) {
    return h_flex().w(VIEWED.w).h(22).flex_none().px(6).gap(6).items_center().rounded(5).text_size(11)
      .bg(over ? t.hover : "#00000000").text_color(viewed || over ? t.foreground : t.dim)
      .child(div().size(14).flex_none().flex().items_center().justify_center().rounded(3).border_1().text_size(10)
        .border_color(viewed ? t.accent : t.input).bg(viewed ? t.accent : "#00000000").text_color(t.accent_foreground).child(viewed ? "✓" : ""))
      .child("Viewed");
  }

  // What is drawn behind a line's text: find matches, the text selection, which takes a little
  // more past the text's end when it goes on to the next line, and the Cmd-hovered name's underline.
  marks(index, length, t) {
    const marks = (this.matchRows.get(index) ?? []).map((m) => m === this.matches[this.match]
      ? { start: m.start, end: m.end, color: t.ansi3 + "88", border: t.ansi3 } : { start: m.start, end: m.end, color: t.ansi3 + "40" });
    const range = this.range;
    if (range && index >= range.from.index && index <= range.to.index) {
      const start = index === range.from.index ? range.from.col : 0, end = index === range.to.index ? range.to.col : length + 0.5;
      if (end > start) marks.push({ start, end, color: t.selection });
    }
    if (this.link?.index === index) marks.push({ start: this.link.start, end: this.link.end, color: "#00000000", underline: t.accent });
    return marks;
  }
}

function textButton(id, label, t, onClick) {
  return div().id(`review-${id}`).size(24).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_size(12)
    .text_color(t.foreground).hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => onClick(cx))
    .child(label);
}

// Fixed-width buttons in a row, drawn without handlers: `buttonAt` finds them by the same widths.
function buttonStrip(buttons, height, primary, hovered, t) {
  return h_flex().h(height).flex_none().gap(6).items_center().children(buttons.map((b) => {
    const main = b.id === primary, over = b.id === hovered;
    return h_flex().w(b.w).h_full().gap(6).justify_center().items_center().rounded_full().cursor_pointer().text_size(12)
      .bg(main ? t.solid : over ? t.hover : t.raised).when(main && over, (e) => e.opacity(0.85))
      .border_1().border_color(over && !main ? t.accent : t.border).text_color(main ? t.solid_foreground : t.foreground)
      .child(b.label).when(Boolean(b.hint), (e) => e.child(div().text_size(11).text_color(main ? t.solid_foreground : t.dim).child(b.hint)));
  }));
}

// An icon in a list row: no handler, `buttonAt` finds it.
function iconFace(name, over, t) {
  return div().size(CARD.icon).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer().bg(over ? t.selected : t.hover)
    .child(svg(`mods/branch-changes/${name}.svg`).size(13).text_color(over ? t.accent : t.foreground));
}

function iconButton(id, name, t, onClick) {
  return div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded_full().cursor_pointer().hover((s) => s.bg(t.background))
    .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
    .child(svg(`mods/branch-changes/${name}.svg`).size(13).text_color(t.foreground));
}

function barButton(id, label, hint, t, onClick, primary = false) {
  return h_flex().id(`review-${id}`).h(26).px(10).gap(6).items_center().rounded_full().cursor_pointer().text_size(12)
    .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground).hover((s) => primary ? s.opacity(0.85) : s.bg(t.hover))
    .on_click((_e, cx) => onClick(cx))
    .child(label).when(Boolean(hint), (e) => e.child(div().text_size(11).text_color(primary ? t.solid_foreground : t.dim).child(hint)));
}

// The buttons of a gap of `hidden` lines (null: not known until the file is read).
function gapButtons(hidden, between) {
  const button = (id, label) => ({ id, label, w: Math.round(label.length * 5.8 + 14) });
  if (hidden === null) return [button("down", `+${GAP.step} more lines`)];
  const all = button("all", `+${hidden} more line${hidden === 1 ? "" : "s"}`);
  if (hidden <= GAP.all) return [all];
  return [all, button("down", `+${GAP.step} ↓`), ...(between ? [button("up", `+${GAP.step} ↑`)] : [])];
}

// The word around column `col`, as [start, end].
function wordAt(text, col) {
  const word = /[\w$]/;
  let start = col, end = col;
  while (start > 0 && word.test(text[start - 1])) start--;
  while (end < text.length && word.test(text[end])) end++;
  return start === end ? [col, Math.min(col + 1, text.length)] : [start, end];
}

// Where `name` starts as a whole word in `text`.
function occurrences(text, name) {
  const starts = [], word = /[\w$]/;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
    if (!word.test(text[at - 1] ?? "") && !word.test(text[at + name.length] ?? "")) starts.push(at);
  }
  return starts;
}

const monoFont = () => settings().font_family ?? "JetBrains Mono";
const commentSize = (c) => COMMENT_HEAD + COMMENT_LINE * Math.min(COMMENT_LINES, c.body.split("\n").length) + COMMENT_PAD + 4;
const stickyKey = (sticky) => sticky ? `${sticky.index}:${sticky.push}` : "";
