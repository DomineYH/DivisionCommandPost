#!/usr/bin/env bash
# launch.sh <name> <role> <pane> <order.md> [effort]  — start a worker in an existing pane and send its order.
# OVERRIDE="harness model effort" runs this one order on a model the user named.
# ponytail: handles the dialogs seen so far (agy folder trust, codex hooks review); add a case when a new one shows up.
set -u
root=$(dirname "$(git -C "$(dirname "$0")" rev-parse --path-format=absolute --git-common-dir)")  # the main checkout, also from a worktree
name=$1 role=$2 pane=$3 order=$4
set -- $(python3 "$root/.routing/resolve_models.py" --role "$role" | awk '$1=="harness"||$1=="model"||$1=="effort"{printf "%s ",$3}') ${5:-}
h=$1 m=$2 e=${4:-$3}
[ -n "${OVERRIDE:-}" ] && read -r h m e <<<"$OVERRIDE"  # "harness model effort" the user named for this one order
case $h in
  claude) args="--model $m --effort $e --permission-mode auto";;
  codex)  args="-m $m -c model_reasoning_effort=$e -a never -s workspace-write --add-dir $root/.routing/evidence --add-dir $HOME/.cache --add-dir $HOME/.cargo";;
  agy)    args="--model $m --effort $e --mode auto";;
  *) echo "unknown harness $h" >&2; exit 2;;
esac
msg="지시서 $order 를 읽고 그대로 수행하라. 보고 파일을 쓴 뒤 마지막 줄에 RESULT_SUBMITTED 줄을 출력하라."
# agy 1.6.1 drops input typed into its pane, so it gets the order as its first prompt.
if [ "$h" = agy ]; then
  herdr agent start "$name" --kind agy --pane "$pane" --timeout 60000 -- $args --no-server --prompt-interactive "$msg" >/dev/null 2>&1
  sleep 6; herdr agent read "$name" --source visible | grep -q "Do you trust" && { herdr agent send-keys "$name" enter >/dev/null; sleep 5; }
  echo "$name $h $m $e"; herdr agent read "$name" --source visible | tail -c 300; exit
fi
herdr agent start "$name" --kind "$h" --pane "$pane" --timeout 60000 -- $args >/dev/null 2>&1
for i in 1 2 3 4 5 6; do
  sleep 4
  scr=$(herdr agent read "$name" --source visible 2>/dev/null)
  case "$scr" in
    *"Hooks need review"*) herdr agent send-keys "$name" esc >/dev/null;;
    *"trust"*"folder"*|*"Trust"*) herdr agent send-keys "$name" enter >/dev/null;;
    *) st=$(herdr agent get "$name" | python3 -c 'import json,sys;print(json.load(sys.stdin)["result"]["agent"]["agent_status"])' 2>/dev/null)
       [ "$st" = idle ] || [ "$st" = done ] && break;;
  esac
done
herdr agent prompt "$name" "$msg" >/dev/null 2>&1 || { sleep 5; herdr agent send-keys "$name" enter >/dev/null; }
sleep 6; echo "$name $h $m $e $(herdr agent get "$name" | python3 -c 'import json,sys;print(json.load(sys.stdin)["result"]["agent"]["agent_status"])')"
