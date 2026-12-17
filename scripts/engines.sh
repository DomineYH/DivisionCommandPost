#!/usr/bin/env bash
# Rules core: ban floats and unordered containers, run the native tests, then compare the same smoke hash
# from a native build and a wasm-bindgen build run in Node.
set -euo pipefail
cd "$(dirname "$0")/.."

# float_arithmetic catches operators only, so grep catches the types. The wasm target lints the cfg(wasm32) code.
cargo clippy -q -p rules-core --all-targets
cargo clippy -q -p rules-core --target wasm32-unknown-unknown
if grep -rnE '\b(f32|f64)\b|HashMap|HashSet|BinaryHeap|sort_unstable|std::time' crates/core/src; then
  echo "engines: forbidden construct in crates/core/src" >&2
  exit 1
fi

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
