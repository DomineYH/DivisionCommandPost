#!/usr/bin/env bash
# waitrep.sh <name> <report-file> — block until the report exists, the agent is blocked, or it stays idle 10 minutes without a report
# (a worker waiting for its own background shell also shows idle).
name=$1 f=$2 idle=0
for i in $(seq 1 345); do
  sleep 10
  [ -s "$f" ] && { sleep 10; echo REPORT; break; }
  s=$(herdr agent get "$name" 2>/dev/null | python3 -c 'import json,sys;print(json.load(sys.stdin)["result"]["agent"]["agent_status"])' 2>/dev/null)
  herdr agent read "$name" --source visible 2>/dev/null | tail -25 | grep -qiE 'quota limit reache|usage limit reached' && { echo QUOTA; break; }
  case $s in
    blocked) echo BLOCKED; break;;
    idle|done)
      # a question or a blocker line ends the wait at once
      herdr agent read "$name" --source visible 2>/dev/null | grep -qE '^[●[:space:]]*(NEEDS_DECISION|BLOCKED):' && { echo QUESTION; break; }
      # its own background shells still run (often queued on the heavy lock): it will wake by itself
      herdr agent read "$name" --source visible 2>/dev/null | tail -6 | grep -qE '· [0-9]+ shells?|● \[[0-9:]{8}\]' && { idle=0; continue; }
      idle=$((idle+1)); [ $idle -ge 60 ] && { echo IDLE; break; };;
    *) idle=0;;
  esac
done
herdr agent read "$name" --source visible | tail -c 900
