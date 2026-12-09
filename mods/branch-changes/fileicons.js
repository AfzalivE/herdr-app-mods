// A file's icon: an outline file icon for its kind (code, JSON, text, script, image), tinted in its
// language's color; Kotlin gets its own outlined mark. `color` is null for the muted text color.
const ICONS = "mods/branch-changes/icons";
const CODE = {
  kt: "#7F52FF", kts: "#7F52FF", java: "#ED8B00", scala: "#DC322F", groovy: "#4298B8", gradle: "#5CB4C9",
  py: "#3776AB", go: "#00ADD8", swift: "#F05138", rs: "#DEA584", c: "#5C8DBC", h: "#5C8DBC", cpp: "#00599C", cc: "#00599C", hpp: "#00599C",
  m: "#438EFF", mm: "#438EFF", cs: "#9B4F96", fs: "#378BBA",
  js: "#E5C447", mjs: "#E5C447", cjs: "#E5C447", jsx: "#61DAFB", ts: "#3178C6", tsx: "#3178C6", mts: "#3178C6",
  dart: "#0175C2", rb: "#CC342D", php: "#777BB4", lua: "#6B8FD6", zig: "#F7A41D", ex: "#9B6BB3", exs: "#9B6BB3",
  erl: "#A90533", hs: "#8F7CC4", ml: "#EC6813", jl: "#9558B2", r: "#276DC3", pl: "#39457E", nix: "#7EBAE4",
  tf: "#844FBA", prisma: "#5A67D8", sql: "#E38C00", vue: "#41B883", svelte: "#FF3E00", astro: "#FF5D01",
  html: "#E34C26", css: "#563D7C", scss: "#C6538C", luau: "#00A2FF",
  xml: null, yml: null, yaml: null, toml: null, ini: null, properties: null,
};
const TEXT = { md: "#519ABA", mdx: "#519ABA", txt: null, rst: null, adoc: null };
const SCRIPT = { sh: "#89E051", bash: "#89E051", zsh: "#89E051", fish: "#89E051", ps1: "#5391FE" };
const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif"]);
const NAMES = { dockerfile: ["file-code", "#2496ED"], makefile: ["file-terminal", null], license: ["file-text", null] };

export function fileIcon(name) {
  const [icon, color] = kind(name.toLowerCase());
  return { icon: `${ICONS}/${icon}.svg`, color };
}

function kind(name) {
  const ext = name.includes(".") ? name.split(".").pop() : "";
  if (NAMES[name]) return NAMES[name];
  if (name.endsWith(".gradle.kts")) return ["file-code", CODE.gradle];
  if (ext === "kt" || ext === "kts") return ["kotlin", CODE.kt];
  if (ext === "json" || ext === "jsonc" || ext === "json5") return ["file-json", "#CBCB41"];
  if (ext in TEXT) return ["file-text", TEXT[ext]];
  if (ext in SCRIPT) return ["file-terminal", SCRIPT[ext]];
  if (IMAGE.has(ext)) return ["file-image", "#A074C4"];
  if (ext in CODE) return ["file-code", CODE[ext]];
  return ["file", null];
}
