#!/usr/bin/env bash
# Rules core: native tests, then the same smoke hash from a native build and a wasm-bindgen build run in Node.
set -euo pipefail
cd "$(dirname "$0")/.."

cargo test -p rules-core
native=$(cargo run -q -p rules-core --example smoke_hash)

cargo build -q -p rules-core --release --target wasm32-unknown-unknown
wasm-bindgen --target nodejs --out-dir target/wasm-pkg target/wasm32-unknown-unknown/release/rules_core.wasm
wasm=$(node -e 'console.log(require("./target/wasm-pkg/rules_core.js").smokeHash())')

echo "native hash: $native"
echo "wasm hash:   $wasm"
if [ "$native" != "$wasm" ]; then
  echo "engines: native and WASM hashes differ" >&2
  exit 1
fi
