import { image, svg } from "gpui-kit";
import { exec, appHome, home, shared, setShared } from "herdr";
import { FINDER, installedApps, shellPath } from "./apps.js";

// Each app's icon, from its `icon` (an app or an image file), else from the app its command opens,
// else from an installed app of its name. They are drawn into PNGs under ~/.config/herdr-app, where
// `image()` reads, and shared as `{ "<name>\n<command>": "open-in/icons/<file>.png" }`.
export const ICONS = "open-in.icons";
const DIR = "open-in/icons";

export const iconOf = (app) => shared(ICONS)?.[`${app.name}\n${app.command}`] ?? null;

// An app's icon, `size` px square, or a plain glyph in `color` while it has none.
export function appIcon(app, size, color, file = iconOf(app)) {
  return file ? image(file).size(size).flex_none()
    : svg(app.builtin ? "mods/open-in/folder.svg" : "mods/open-in/app-window.svg").size(size - 2).flex_none().text_color(color);
}

export async function loadIcons(apps) {
  const all = [...apps, FINDER];
  const files = await renderIcons(await sources(all));
  setShared(ICONS, Object.fromEntries(all.map((app, i) => [`${app.name}\n${app.command}`, files[i]]).filter(([, file]) => file)));
}

// Draws the icons of these files (apps, or images) as 128 px PNGs, kept until the file changes.
// Gives the PNG of each, relative to ~/.config/herdr-app, or null for a file that is not there.
export async function renderIcons(files) {
  if (!files.some(Boolean)) return files.map(() => null);
  const r = await exec("osascript", ["-l", "JavaScript", "-e", RENDER, `${appHome()}/${DIR}`, ...files.map((f) => f ?? "")]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "osascript failed");
  const names = r.stdout.split("\n");
  return files.map((_, i) => names[i] && names[i] !== "-" ? `${DIR}/${names[i]}` : null);
}

// Where each app's icon comes from: its own, the app that `open -a` names, the app bundle that
// holds the command's program (the `zed` CLI is in Zed.app), else the installed app of its name.
async function sources(apps) {
  const installed = await installedApps().catch(() => []);
  const named = (name) => {
    const lower = name.toLowerCase();
    return (installed.find((a) => a.name.toLowerCase() === lower) ?? installed.find((a) => a.name.toLowerCase().startsWith(`${lower} `)))?.path ?? null;
  };
  const bundles = await programBundles(apps.map((a) => a.command.trim().split(/\s+/)[0].replace(/^["']|["']$/g, "")));
  return apps.map((app, i) => {
    if (app.icon) return app.icon.replace(/^~(?=\/|$)/, home());
    const opened = app.command.match(/^open\s+-a\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
    const target = opened?.[1] ?? opened?.[2] ?? opened?.[3];
    if (target) return target.includes("/") ? target.replace(/^~(?=\/)/, home()) : named(target);
    return bundles[i] ?? named(app.name);
  });
}

// The app bundle that holds each program, found on the login shell's PATH and through symlinks.
async function programBundles(programs) {
  const script = 'export PATH="$1"; shift; for w; do printf "%s\\n" "$(p=$(command -v -- "$w" 2>/dev/null) && readlink -f -- "$p" 2>/dev/null)"; done';
  const r = await exec("/bin/sh", ["-c", script, "open-in", await shellPath(), ...programs]).catch(() => null);
  const lines = r?.stdout.split("\n") ?? [];
  return programs.map((_, i) => lines[i]?.match(/^(.*?\.app)\//)?.[1] ?? null);
}

// JXA for osascript: argv is the folder for the PNGs, then the files. Names each PNG after the
// file's path and modification time, and prints one name per file ("-" when it is missing).
const RENDER = `ObjC.import("AppKit");
function run(argv) {
  const [dir, ...files] = argv, fm = $.NSFileManager.defaultManager;
  fm.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(dir, true, $(), $());
  return files.map((src) => {
    if (!src || !fm.fileExistsAtPath(src)) return "-";
    const time = fm.attributesOfItemAtPathError(src, $()).fileModificationDate.timeIntervalSince1970;
    let hash = 5381;
    for (const c of src) hash = (hash * 33 + c.charCodeAt(0)) >>> 0;
    const file = hash.toString(36) + "-" + Math.round(time) + ".png", dst = dir + "/" + file;
    if (!fm.fileExistsAtPath(dst)) {
      let image = /\\.app\\/?$/.test(src) ? null : $.NSImage.alloc.initWithContentsOfFile(src);
      if (!image || image.isNil()) image = $.NSWorkspace.sharedWorkspace.iconForFile(src);
      const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 128, 128, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
      $.NSGraphicsContext.saveGraphicsState;
      $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
      image.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, 128, 128), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1);
      $.NSGraphicsContext.restoreGraphicsState;
      rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({})).writeToFileAtomically(dst, true);
    }
    return file;
  }).join("\\n");
}`;
