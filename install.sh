#!/bin/sh
# Links the mods into the Herdr app and switches to a clone of the `main` layout whose Changes
# panel shows `branch-changes` instead of the shipped `changes` mod, with `open-in` and
# `branch-prs` at the right end of the top bar, and `open-html` handling Cmd-clicked HTML files.
set -eu

repo=$(cd "$(dirname "$0")" && pwd)
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
herdr_app=$(command -v herdr-app || echo /Applications/Herdr.app/Contents/MacOS/Herdr)
layout=main-branch-changes

for mod in "$repo"/mods/*/; do
  mod=${mod%/}
  "$herdr_app" check "$mod"
  ln -sfn "$mod" "$app_home/mods/$(basename "$mod")"
done

if [ ! -f "$app_home/layouts/$layout.json" ]; then
  "$herdr_app" do layout.clone "{\"name\":\"main\",\"as\":\"$layout\"}"
fi

python3 -I - "$app_home/layouts/$layout.json" <<'EOF'
import json, sys

path = sys.argv[1]
with open(path) as f:
    layout = json.load(f)

def find(node, id, parent=None):
    if node.get("id") == id:
        return node, parent
    for child in node.get("children", []):
        found = find(child, id, node)
        if found:
            return found
    return None

def need(id):
    found = find(layout, id)
    if not found:
        sys.exit(f"{path}: no block with id '{id}'")
    return found

need("changes")[0]["content"] = {"mod": "branch-changes"}

# The top bar becomes a row: the shipped tab bar, then the Open in and PRs buttons at its right end.
tabs, bar = need("tabs")
if bar.get("id") != "top-bar":
    row = {"id": "top-bar", "type": "row", "size": tabs.pop("size", {"px": 42}), "children": [tabs]}
    bar["children"][bar["children"].index(tabs)] = row
    bar = row
if not find(bar, "prs"):
    bar["children"].append({"id": "prs", "type": "block", "content": {"mod": "branch-prs"}, "size": {"px": 84}, "window_drag": True})
open_in = find(bar, "open-in")
open_in = open_in[0] if open_in else {"id": "open-in", "type": "block", "content": {"mod": "open-in"}, "size": {"px": 96}, "window_drag": True}
if open_in in bar["children"]:
    bar["children"].remove(open_in)
bar["children"].insert(bar["children"].index(find(bar, "prs")[0]), open_in)

link_handlers = layout.setdefault("link_handlers", [])
if "open-html" not in link_handlers:
    link_handlers.append("open-html")

with open(path, "w") as f:
    json.dump(layout, f, indent=2)
    f.write("\n")
EOF

"$herdr_app" do layout.switch "{\"name\":\"$layout\"}"
"$herdr_app" status
