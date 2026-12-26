#!/usr/bin/env bash
# newtab.sh <group_id> <title> <cwd>  — open the tab of a group in the host's own workspace; prints "<tab_id> <pane_id>".
# Without --workspace herdr opens the tab in whichever workspace has the focus.
set -euo pipefail
herdr tab create --workspace "$HERDR_WORKSPACE_ID" --cwd "$3" --label "$1 $2" --no-focus |
  python3 -c 'import json,sys; r=json.load(sys.stdin)["result"]; print(r["tab"]["tab_id"], r["root_pane"]["pane_id"])'
