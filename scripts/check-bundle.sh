#!/usr/bin/env bash
# After `next build`: fails if the browser is sent anything of the fake server, which signs in whoever asks.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d .next/static ] || { echo "check-bundle: no build" >&2; exit 1; }
if grep -rlF -e 'dcp.dev.signIn' -e 'Gemini Pro (가짜)' .next/static; then
  echo "check-bundle: the fake server is in the build. NEXT_PUBLIC_GAME_API must not be \"fake\" here." >&2
  exit 1
fi
echo "check-bundle: no fake server"
