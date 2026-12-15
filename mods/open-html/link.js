import { exec } from "herdr";

// The app that opens https: URLs, so HTML files go to the browser even when an editor owns .html.
const DEFAULT_BROWSER = `ObjC.import("AppKit");
$.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")).path.js`;

/** @type {import("herdr").HandleLink} */
export async function handleLink({ link, source }) {
  if (source.machine || !link.path) return "pass";
  const browser = await exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", DEFAULT_BROWSER]);
  const app = browser.stdout.trim();
  if (browser.code !== 0 || !app) return "pass";
  const r = await exec("/usr/bin/open", ["-a", app, link.path]);
  return r.code === 0 ? "handled" : "pass";
}
