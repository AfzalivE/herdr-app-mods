import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, settings, layout, shared, setShared, openOverlay, closeOverlay, props, checking, run, notify, nextCommand } from "herdr";
import { APPS, FINDER, loadApps, openIn, place, worktreeOf } from "./apps.js";
import { Editor } from "./editor.js";
import { appIcon } from "./icons.js";

// An "Open in" button for the top bar: a menu of apps that open the focused terminal's worktree.
// A click opens this mod again as an overlay with the menu; "Customize apps…" opens it as a dialog
// that edits the list. The button hides for a terminal on another machine: the apps run here.
// The block is as wide as the button and the space after it, so the top bar's buttons sit evenly.
const BLOCK = "open-in", BLOCK_WIDTH = 96, GAP = 3, EDGE = 10, POPUP_WIDTH = 240, ROW = 30, MOTION = { duration: 180, easing: "ease-out" };
// The menu's state, written by its copy: {open: true} while shown, then {open: false, at}. The
// button asks an open one to close by setting CLOSE to the time.
const POPUP = "open-in.popup", CLOSE = "open-in.close";

export default class OpenIn extends View {
  init(_props, cx) {
    this.view = props()?.editor ? new Editor(cx) : props()?.overlay ? new Menu(cx) : new Button(cx);
  }

  render(cx) { return this.view.render(cx); }

  async close() {
    if (this.view instanceof Menu) setShared(POPUP, { open: false, at: Date.now() });
    this.view.close?.();
  }
}

class Button {
  constructor(cx) {
    if (checking()) return;
    cx.spawn(async () => { await loadApps().catch(() => {}); });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "show") this.toggle();
        if (c === "customize") customize();
        cx.notify();
      }
    });
  }

  render(_cx) {
    const t = theme(), shown = this.shown();
    this.fit(shown);
    return h_flex().size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .when(shown, (e) => e.child(h_flex().id("open-in").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover))
        .on_size_change((size) => { this.width = size.width / (Number(settings().zoom) || 1); this.fit(this.shown()); })
        .on_mouse_down("left", (e, cx) => { this.box = buttonBox(e); cx.stop_propagation(); })
        .on_click(() => this.toggle())
        .child(svg("mods/open-in/folder-open.svg").size(14).flex_none())
        .child("Open in")
        .child(svg("mods/open-in/chevron-down.svg").size(12).flex_none())));
  }

  // Closes an open menu, else opens one under the button. The press on the button is outside the
  // menu, so the menu may be closing for it already, or have just closed: then it stays closed.
  toggle() {
    const popup = shared(POPUP);
    if (popup?.open) return setShared(CLOSE, Date.now());
    if (Date.now() - (popup?.at ?? 0) < 400) return;
    const { cwd, on } = place();
    if (on || !cwd) return notify({ title: "Open in", body: on ? "The focused terminal is on another machine." : "The focused terminal has no folder.", level: "warning" });
    loadApps().catch(() => {});
    const height = menuHeight((shared(APPS) ?? []).length);
    openOverlay({ mod: "open-in", kind: "window", frame: "none", width: POPUP_WIDTH, height, props: { cwd, height }, ...below(this.box) });
  }

  shown() { const { cwd, on } = place(); return Boolean(cwd && !on); }

  // Fits the block to the button, and to nothing while the button is hidden. A zero-width block
  // stays in the layout, so this copy keeps running and can widen it again.
  fit(shown) {
    const px = shown ? (this.width ? Math.ceil(this.width) + trailingGap() : BLOCK_WIDTH) : 0;
    if (checking() || px === this.fitted) return;
    this.fitted = px;
    run("layout.resize", { id: BLOCK, px });
  }
}

// The menu, opened as a window overlay so it can animate out too: a popup overlay goes at once on
// a press outside it. It closes itself instead, on a press outside, Esc, the button, or a pick.
class Menu {
  constructor(cx) {
    this.id = props().overlay; this.opened = Date.now(); this.at = -1;
    this.handle = cx.focus_handle(); this.shown = false; this.closing = false;
    setShared(POPUP, { open: true });
    // Drawn collapsed first, so the change to shown runs its transitions.
    cx.timer.after(16, (cx) => { this.shown = true; this.handle.focus(); cx.notify(); });
  }

  render(cx) {
    const t = theme(), apps = [...(shared(APPS) ?? []), FINDER], height = menuHeight(apps.length - 1);
    if ((shared(CLOSE) ?? 0) > this.opened) this.hide(cx);
    const row = (id, i, icon, label, pick) => h_flex().id(id).h(ROW).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .when(i === this.at, (e) => e.bg(t.hover)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { pick(); this.hide(cx); cx.notify(); })
      .child(div().size(16).flex_none().flex().items_center().justify_center().child(icon))
      .child(div().flex_1().min_w(0).truncate().child(label));
    return div().size_full().child(v_flex().id("open-in-menu").w_full().h(this.shown ? height : 0).opacity(this.shown ? 1 : 0)
      .transition("height", MOTION).transition("opacity", MOTION)
      .rounded(10).border_1().border_color(t.border).bg(t.raised).shadow_lg().overflow_hidden()
      .p(5).gap(1).text_size(13).text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e.key, apps, cx))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { this.hide(cx); cx.notify(); })
      .children(apps.map((app, i) => row(`app-${i}`, i, appIcon(app, 16, t.muted), app.name, () => this.open(app))))
      .child(div().h(1).my(3).flex_none().bg(t.border))
      .child(row("customize", apps.length, svg("mods/open-in/settings.svg").size(14).flex_none().text_color(t.muted), "Customize apps…", customize)));
  }

  // Arrows move through the items, Enter picks one, Esc closes.
  key(key, apps, cx) {
    if (key === "escape") this.hide(cx);
    else if (key === "down") this.at = (this.at + 1) % (apps.length + 1);
    else if (key === "up") this.at = (this.at <= 0 ? apps.length + 1 : this.at) - 1;
    else if (key === "enter" && this.at >= 0) { this.at < apps.length ? this.open(apps[this.at]) : customize(); this.hide(cx); }
    else return;
    cx.notify();
  }

  open(app) {
    const cwd = props().cwd;
    worktreeOf(cwd).then((folder) => openIn(app, folder))
      .catch((e) => notify({ title: `Could not open in ${app.name}`, body: String(e.message ?? e), level: "error" }));
  }

  // Collapses, then closes once the transitions are done.
  hide(cx) {
    if (this.closing) return;
    this.closing = true; this.shown = false;
    cx.timer.after(MOTION.duration + 20, () => closeOverlay(this.id));
  }
}

const customize = () => openOverlay({ mod: "open-in", kind: "dialog", width: 560, height: 520, props: { editor: true } });

// The apps, Finder, a divider and Customize, in the menu's padding and border.
const menuHeight = (apps) => 12 + (apps + 2) * (ROW + 1) + 7;

// Where the button is, in window pixels, from the press on it.
function buttonBox(e) {
  if (!e.local_position) return null;
  const x = e.position.x - e.local_position.x, y = e.position.y - e.local_position.y;
  return { x, y, width: e.bounds?.width ?? 0, height: e.bounds?.height ?? 0 };
}

// Under the button, right edges lined up. `at` is in window pixels and `width` in the script's,
// hence the zoom. From the palette, before any press on the button, the menu opens centered.
function below(box) {
  if (!box) return {};
  const zoom = Number(settings().zoom) || 1;
  return { at: { x: Math.max(8, box.x + box.width - POPUP_WIDTH * zoom), y: box.y + box.height + 4 * zoom } };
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
