import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, focused, theme, settings, layout, shared, setShared, openOverlay, closeOverlay, props, checking, run } from "herdr";
import { loadStack } from "./prs.js";

// A "PRs N" button at the right end of the top bar: the pull requests of the focused terminal's
// branch stack. While that stack loads, the button is disabled and shows a spinner. A click opens
// this mod again as an overlay with the list. The button's copy loads the stack and shares it; the
// overlay's copy reads it. With no button, the copy narrows its layout block (BLOCK) to nothing.
const STACK = "branch-prs.stack", POPUP_WIDTH = 380, MOTION = { duration: 180, easing: "ease-out" };
// The block is as wide as the button and the space after it, so the top bar's buttons sit evenly.
const BLOCK = "prs", BLOCK_WIDTH = 84, GAP = 3, EDGE = 10;
// The popup's state, written by its copy: {open: true, id} while shown, then {open: false, at}.
// The button asks an open one to close by setting CLOSE to the time.
const POPUP = "branch-prs.popup", CLOSE = "branch-prs.close";

export default class BranchPrs extends View {
  init(_props, cx) {
    this.view = props()?.overlay ? new Popup(cx) : new Button(cx);
  }

  render(cx) { return this.view.render(cx); }

  async close() {
    if (this.view instanceof Popup) setShared(POPUP, { open: false, at: Date.now() });
  }
}

class Button {
  constructor(cx) {
    if (checking()) return;
    this.load(cx);
    cx.timer.every(5000, (cx) => this.load(cx));
    cx.timer.every(180000, (cx) => this.load(cx, true));
  }

  render(cx) {
    const t = theme();
    if (place().id !== this.loaded) this.load(cx);
    const { stack, pending, shown } = this.state();
    return h_flex().size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .when(shown, (e) => e.child(h_flex().id("branch-prs").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(t.chrome)
        .on_size_change((size) => { this.width = size.width / (Number(settings().zoom) || 1); this.fit(); })
        .when(pending, (e) => e.disabled(true).text_color(t.dim)
          .child(svg("mods/branch-prs/spinner.svg").size(14).flex_none().spin(800))
          .child("PRs"))
        .when(!pending, (e) => e.text_color(t.muted).hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (e, cx) => { this.box = buttonBox(e); cx.stop_propagation(); })
          .on_click((_e, cx) => this.toggle(stack, cx))
          .child(svg("mods/branch-prs/pull-request.svg").size(14).flex_none())
          .child(stack.error ? "PRs" : `PRs ${stack.list.length}`))));
  }

  // Closes an open popup, else opens one under the button. The press on the button is outside the
  // popup, so the popup may be closing for it already, or have just closed: then it stays closed.
  toggle(stack, cx) {
    const popup = shared(POPUP);
    if (popup?.open) return setShared(CLOSE, Date.now());
    if (Date.now() - (popup?.at ?? 0) < 400) return;
    this.load(cx, true);
    const height = Math.min(420, 52 + (stack.list?.length || 1) * 31);
    openOverlay({ mod: "branch-prs", kind: "window", frame: "none", width: POPUP_WIDTH, height, props: { height }, ...below(this.box) });
  }

  // The stack for the focused branch, whether it is still loading, and whether the button shows.
  state() {
    const stack = shared(STACK), current = stack?.for === place().id, pending = Boolean(this.loading && !current);
    return { stack, pending, shown: pending || Boolean(current && (stack.list?.length || stack.error)) };
  }

  // Loads the stack when the focused branch changed, or every time when `force`, then fits the block.
  load(cx, force = false) {
    const { id, cwd, on, branch } = place();
    if (cwd && branch && branch !== "HEAD" && !this.loading && (force || id !== this.loaded)) {
      this.loading = true; this.loaded = id;
      cx.spawn(async (cx) => {
        try { setShared(STACK, { for: id, list: await loadStack(cwd, on, branch) }); }
        catch (e) { setShared(STACK, { for: id, error: String(e.message ?? e).split("\n")[0] }); }
        finally {
          this.loading = false;
          this.fit();
          cx.notify();
        }
      });
    }
    this.fit();
  }

  // Fits the block to the button, and to nothing while the button is hidden. A zero-width block
  // stays in the layout, so this copy keeps running and can widen it again.
  fit() {
    const px = this.state().shown ? (this.width ? Math.ceil(this.width) + trailingGap() : BLOCK_WIDTH) : 0;
    if (checking() || px === this.fitted) return;
    this.fitted = px;
    run("layout.resize", { id: BLOCK, px });
  }
}

// The list, opened as a window overlay so it can animate out too: a popup overlay goes at once on
// a press outside it. It closes itself instead, on a press outside, Esc, the button, or a pick.
class Popup {
  constructor(cx) {
    this.id = props().overlay; this.height = props().height ?? 300; this.opened = Date.now();
    this.handle = cx.focus_handle(); this.shown = false; this.closing = false;
    setShared(POPUP, { open: true, id: this.id });
    // Drawn collapsed first, so the change to shown runs its transitions.
    cx.timer.after(16, (cx) => { this.shown = true; this.handle.focus(); cx.notify(); });
  }

  render(cx) {
    const t = theme();
    if ((shared(CLOSE) ?? 0) > this.opened) this.hide(cx);
    return div().size_full().child(div().id("branch-prs-card").w_full().h(this.shown ? this.height : 0).opacity(this.shown ? 1 : 0)
      .transition("height", MOTION).transition("opacity", MOTION)
      .rounded(10).border_1().border_color(t.border).bg(t.raised).shadow_lg().overflow_hidden()
      .track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { this.hide(cx); cx.notify(); } })
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { this.hide(cx); cx.notify(); })
      .child(list(shared(STACK), t, (pr, cx) => { cx.open_url(pr.url); this.hide(cx); cx.notify(); })));
  }

  // Collapses, then closes once the transitions are done.
  hide(cx) {
    if (this.closing) return;
    this.closing = true; this.shown = false;
    cx.timer.after(MOTION.duration + 20, () => closeOverlay(this.id));
  }
}

// Where the button is, in window pixels, from the press on it.
function buttonBox(e) {
  if (!e.local_position) return null;
  const x = e.position.x - e.local_position.x, y = e.position.y - e.local_position.y;
  return { x, y, width: e.bounds?.width ?? 0, height: e.bounds?.height ?? 0 };
}

// Under the button, right edges lined up, so the popup leaves it in view. `at` is in window
// pixels and `width` in the script's, hence the zoom.
function below(box) {
  if (!box) return {};
  const zoom = Number(settings().zoom) || 1;
  return { at: { x: Math.max(8, box.x + box.width - POPUP_WIDTH * zoom), y: box.y + box.height + 4 * zoom } };
}

// The popup: one row per PR, bottom of the stack first; a click opens it in the browser.
function list(stack, t, onPick) {
  const prs = stack?.list ?? [], tone = (pr) => pr.state === "MERGED" ? t.ansi5 : pr.state === "CLOSED" ? t.ansi1 : pr.isDraft ? t.dim : t.ansi2;
  return v_flex().h((props().height ?? 300) - 2).w_full().flex_none().p(6).gap(1).text_color(t.foreground).text_size(13)
    .child(h_flex().h(28).flex_none().px(8).gap(8).items_center()
      .child(div().text_size(12).text_color(t.muted).child("Pull Requests"))
      .child(div().px(6).rounded(8).bg(t.hover).text_size(11).text_color(t.muted).child(String(prs.length))))
    .when(Boolean(stack?.error), (e) => e.child(div().px(8).py(6).text_size(12).text_color(t.ansi1).child(stack.error)))
    .when(!stack?.error && !prs.length, (e) => e.child(div().px(8).py(6).text_size(12).text_color(t.dim).child("No pull requests for this branch")))
    .child(v_flex().id("pull-list").flex_1().min_h(0).overflow_y_scrollbar().gap(1).children(prs.map((pr) =>
      h_flex().id(`pull-${pr.number}`).h(30).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
        .when(pr.current, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => onPick(pr, cx))
        .child(svg("mods/branch-prs/pull-request.svg").size(14).flex_none().text_color(tone(pr)))
        .child(div().flex_none().font_semibold().child(`#${pr.number}`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(pr.title)))));
}

// The focused terminal's folder, branch and machine. A focused mod pane has no folder, so its
// tab's first terminal stands in for it.
function place() {
  const space = spaces().find((s) => s.active), f = focused(), all = panes();
  let pane = f?.pane ? all.find((p) => p.pane === f.pane) : null;
  if (pane && !pane.terminal) pane = all.find((p) => p.tab === pane.tab && p.terminal && p.cwd) ?? pane;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  const cwd = pane?.cwd || f?.cwd || space?.folder, branch = pane?.branch ?? null;
  return { id: `${on ?? ""}:${cwd}:${branch}`, cwd, on, branch };
}

// The space after the button: the tab bar's gap before another shown block, else its edge padding.
function trailingGap() {
  const bar = find(layout(), "top-bar")?.children ?? [], at = bar.findIndex((c) => c.id === BLOCK);
  return at >= 0 && bar.slice(at + 1).some((c) => !c.hidden && c.size?.px !== 0) ? GAP : EDGE;
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}
