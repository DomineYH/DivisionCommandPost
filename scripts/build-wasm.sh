#!/usr/bin/env bash
# Builds the rules core for the browser. The app, vitest and `engines` all load this one .wasm. Not committed.
set -euo pipefail
cd "$(dirname "$0")/.."

need=$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' crates/wasm/Cargo.toml)
have=$(wasm-bindgen --version 2>/dev/null || echo "none")
if [ "$have" != "wasm-bindgen $need" ]; then
  echo "build-wasm: needs the wasm-bindgen CLI $need, the version of the crate; found: $have" >&2
  echo "build-wasm: cargo install wasm-bindgen-cli --version $need --locked" >&2
  exit 1
fi

cargo build -q --release -p rules-wasm --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir src/api/core/pkg target/wasm32-unknown-unknown/release/rules_wasm.wasm
# The glue is an ES module. Node would otherwise guess that, with a warning.
echo '{ "type": "module" }' > src/api/core/pkg/package.json
