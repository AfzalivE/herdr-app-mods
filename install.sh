#!/bin/sh
# Links the mods into the Herdr app and switches to a clone of the `main` layout
# whose Changes panel shows `branch-changes` instead of the shipped `changes` mod.
set -eu

repo=$(cd "$(dirname "$0")" && pwd)
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
herdr_app=$(command -v herdr-app || echo /Applications/Herdr.app/Contents/MacOS/Herdr)
layout=main-branch-changes

"$herdr_app" check "$repo/mods/branch-changes"
ln -sfn "$repo/mods/branch-changes" "$app_home/mods/branch-changes"

if [ ! -f "$app_home/layouts/$layout.json" ]; then
  "$herdr_app" do layout.clone "{\"name\":\"main\",\"as\":\"$layout\"}"
fi

python3 -I - "$app_home/layouts/$layout.json" <<'EOF'
import json, sys

path = sys.argv[1]
with open(path) as f:
    layout = json.load(f)

def walk(node):
    if node.get("id") == "changes":
        node["content"] = {"mod": "branch-changes"}
        return True
    return any(walk(child) for child in node.get("children", []))

if not walk(layout):
    sys.exit(f"{path}: no block with id 'changes'")
with open(path, "w") as f:
    json.dump(layout, f, indent=2)
    f.write("\n")
EOF

"$herdr_app" do layout.switch "{\"name\":\"$layout\"}"
"$herdr_app" status
