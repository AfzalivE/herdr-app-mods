import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, settings, shared, props, closeOverlay, pickFiles } from "herdr";
import { APPS, FINDER, loadApps, saveApps, installedApps, appCommand } from "./apps.js";
import { appIcon, iconOf, renderIcons } from "./icons.js";

// The Customize apps dialog: the apps of the Open in menu, with edit and delete buttons, and a
// form to add or edit one. Adding suggests the installed apps that match the typed name. An app's
// icon is found from its command unless one is chosen: an app or an image file.
export class Editor {
  constructor(cx) {
    this.editing = null; // null: the list; -1: a new app; else the index of the app in the form
    this.error = ""; this.installed = []; this.focus = null;
    this.icon = null; this.iconFile = null; // the chosen icon's file, and its PNG
    this.suggested = new Map(); // an installed app's path: its icon's PNG
    this.name = this.input(cx, "Name", "name");
    this.command = this.input(cx, "Command, e.g. zed --existing", "command");
    cx.spawn(async (cx) => {
      try { await loadApps(); } catch (e) { this.error = String(e.message ?? e); }
      this.installed = await installedApps().catch(() => []);
      cx.notify();
    });
  }

  close() { this.name.release(); this.command.release(); }

  render(_cx) {
    const t = theme(), apps = shared(APPS) ?? [];
    return v_flex().size_full().p(20).gap(14).bg(t.popover).text_color(t.foreground).text_size(13)
      .child(h_flex().gap(12).items_start()
        .child(v_flex().flex_1().min_w(0).gap(4)
          .child(div().text_size(15).font_semibold().child("Open in apps"))
          .child(div().text_size(12).text_color(t.muted).child("Apps in the Open in menu. Each command gets the worktree's folder as its last argument.")))
        .when(this.editing === null, (e) => e.child(button(t, "add", "Add app", (cx) => this.edit(-1, apps, cx), "mods/open-in/plus.svg"))))
      .when(Boolean(this.error), (e) => e.child(div().text_size(12).text_color(t.ansi1).child(this.error)))
      .child(this.editing === null ? this.list(t, apps) : this.form(t, apps))
      .child(h_flex().justify_end().gap(8)
        .when(this.editing !== null, (e) => e
          .child(button(t, "cancel", "Cancel", () => { this.editing = null; this.error = ""; }))
          .child(button(t, "save", "Save", (cx) => this.save(apps, cx), null, true)))
        .when(this.editing === null, (e) => e.child(button(t, "done", "Done", () => closeOverlay(props().overlay), null, true))));
  }

  list(t, apps) {
    const mono = settings().font_family ?? "JetBrains Mono";
    const row = (app, i) => h_flex().id(`app-${i}`).h(52).flex_none().gap(12).items_center().border_b(1).border_color(t.border)
      .child(tile(t, appIcon(app, 22, t.muted)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().child(app.name))
        .child(div().truncate().font_family(mono).text_size(11).text_color(t.dim).child(app.builtin ? "built in" : app.command)))
      .when(!app.builtin, (e) => e
        .child(iconButton(t, `edit-${i}`, "mods/open-in/pencil.svg", (cx) => this.edit(i, apps, cx)))
        .child(iconButton(t, `delete-${i}`, "mods/open-in/trash.svg", (cx) => this.store(apps.filter((_, j) => j !== i), cx))));
    return v_flex().id("apps").flex_1().min_h(0).overflow_y_scrollbar().children([...apps, FINDER].map(row));
  }

  form(t, apps) {
    const found = this.suggestions();
    return v_flex().flex_1().min_h(0).gap(10)
      .child(field(t, "Name", this.name, this.focus === "name"))
      .child(field(t, "Command", this.command, this.focus === "command", true))
      .child(this.iconField(t, apps))
      .when(found.length > 0, (e) => e
        .child(div().pt(4).text_size(11).text_color(t.dim).child("Installed apps"))
        .child(v_flex().id("installed").flex_1().min_h(0).overflow_y_scrollbar().children(found.map(({ name, path }) =>
          h_flex().id(`installed-${name}`).h(28).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { this.name.set_value(name); this.command.set_value(appCommand(name)); this.command.focus(); cx.notify(); })
            .child(appIcon({}, 16, t.muted, this.suggested.get(path)))
            .child(div().flex_1().min_w(0).truncate().child(name))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(appCommand(name)))))));
  }

  // The installed apps that match the typed name, while adding an app.
  suggestions() {
    const typed = this.name.value().trim().toLowerCase();
    return this.editing === -1 && typed ? this.installed.filter((a) => a.name.toLowerCase().includes(typed)).slice(0, 30) : [];
  }

  // Draws the icons of the suggestions that have none yet.
  suggestIcons(cx) {
    const missing = this.suggestions().map((a) => a.path).filter((p) => !this.suggested.has(p));
    if (!missing.length) return;
    for (const p of missing) this.suggested.set(p, null);
    cx.spawn(async (cx) => {
      const files = await renderIcons(missing).catch(() => []);
      missing.forEach((p, i) => this.suggested.set(p, files[i] ?? null));
      cx.notify();
    });
  }

  // The icon: the chosen one, or the one found from the command, with buttons to choose another
  // and to go back to the found one.
  iconField(t, apps) {
    const app = apps[this.editing], found = app && !app.icon ? iconOf(app) : null;
    return v_flex().gap(5).flex_none()
      .child(div().text_size(12).text_color(t.muted).child("Icon"))
      .child(h_flex().gap(10).items_center()
        .child(tile(t, appIcon({}, 22, t.muted, this.icon ? this.iconFile : found)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim)
          .child(this.icon ? this.icon.split("/").at(-1) : "From the app the command opens, or the installed app of its name"))
        .child(button(t, "icon-choose", "Choose…", (cx) => this.chooseIcon(cx)))
        .when(Boolean(this.icon), (e) => e.child(button(t, "icon-reset", "Automatic", () => { this.icon = null; this.iconFile = null; }))));
  }

  // Asks for an app or an image file, and draws its icon for the preview.
  chooseIcon(cx) {
    cx.spawn(async (cx) => {
      try {
        const [file] = (await pickFiles({ prompt: "Choose" })) ?? [];
        if (!file) return;
        [this.iconFile] = await renderIcons([file]);
        this.icon = file;
      } catch (e) { this.error = String(e.message ?? e); }
      cx.notify();
    });
  }

  // Opens the form on an app, or on a new one (-1).
  edit(i, apps, cx) {
    this.editing = i; this.error = "";
    this.icon = apps[i]?.icon ?? null; this.iconFile = null;
    if (this.icon) cx.spawn(async (cx) => { [this.iconFile] = await renderIcons([this.icon]).catch(() => [null]); cx.notify(); });
    this.name.set_value(apps[i]?.name ?? "");
    this.command.set_value(apps[i]?.command ?? "");
    this.name.focus();
  }

  save(apps, cx) {
    const app = { name: this.name.value().trim(), command: this.command.value().trim(), ...(this.icon ? { icon: this.icon } : {}) };
    if (!app.name || !app.command) { this.error = "An app needs a name and a command."; return cx.notify(); }
    this.store(this.editing === -1 ? [...apps, app] : apps.map((a, j) => j === this.editing ? app : a), cx);
  }

  // Writes the list. When the file changed since it was read, shows the error and the file's list.
  store(apps, cx) {
    cx.spawn(async (cx) => {
      try {
        await saveApps(apps);
        this.editing = null; this.error = "";
      } catch (e) {
        this.error = String(e.message ?? e);
        await loadApps().catch(() => {});
      }
      cx.notify();
    });
  }

  input(cx, placeholder, key) {
    const state = InputState.new({ placeholder });
    state.on("change", (_e, cx) => { if (key === "name") this.suggestIcons(cx); cx.notify(); });
    state.on("submit", (_e, cx) => this.save(shared(APPS) ?? [], cx));
    state.on("focus", (_e, cx) => { this.focus = key; cx.notify(); });
    state.on("blur", (_e, cx) => { if (this.focus === key) this.focus = null; cx.notify(); });
    return state;
  }
}

function tile(t, icon) {
  return div().size(32).flex_none().flex().items_center().justify_center().rounded(8).border_1().border_color(t.border).bg(t.background).child(icon);
}

function field(t, label, state, focused, mono = false) {
  return v_flex().gap(5).flex_none()
    .child(div().text_size(12).text_color(t.muted).child(label))
    .child(div().h(32).px(10).flex().items_center().rounded(6).border_1().border_color(focused ? t.accent : t.input).bg(t.background).cursor_text()
      .child(Input.new(state).h_full().w_full().text_size(13).text_color(t.foreground)
        .when(mono, (e) => e.font_family(settings().font_family ?? "JetBrains Mono"))));
}

function button(t, id, label, onClick, icon = null, primary = false) {
  return h_flex().id(id).h(30).px(12).gap(6).flex_none().items_center().justify_center().rounded(6).cursor_pointer().text_size(13)
    .when(primary, (e) => e.bg(t.solid).text_color(t.solid_foreground))
    .when(!primary, (e) => e.border_1().border_color(t.input).bg(t.background).hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => { onClick(cx); cx.notify(); })
    .when(Boolean(icon), (e) => e.child(svg(icon).size(14).flex_none()))
    .child(label);
}

function iconButton(t, id, icon, onClick) {
  return div().id(id).size(28).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => { onClick(cx); cx.notify(); })
    .child(svg(icon).size(15));
}
