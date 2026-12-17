#!/usr/bin/env bash
# Rules core: ban floats and unordered containers, run the native tests, then compare the per-module result hashes
# of a native build and a wasm-bindgen build run in Node.
set -euo pipefail
cd "$(dirname "$0")/.."

# float_arithmetic catches operators only, so grep catches the types and the literal suffixes (1.5_f64, 1f32).
# The wasm target lints the cfg(wasm32) code.
cargo clippy -q -p rules-core --all-targets
cargo clippy -q -p rules-core --target wasm32-unknown-unknown
if grep -rnE '(^|[^A-Za-z])(f32|f64)\b|HashMap|HashSet|BinaryHeap|sort_unstable|std::time' crates/core/src; then
  echo "engines: forbidden construct in crates/core/src" >&2
  exit 1
fi

node scripts/gen-core-data.mjs --check
cargo test -p rules-core

native=$(cargo run -q --release -p rules-core --example core_hashes)
cargo build -q -p rules-core --release --target wasm32-unknown-unknown
wasm-bindgen --target nodejs --out-dir target/wasm-pkg target/wasm32-unknown-unknown/release/rules_core.wasm
wasm=$(node -e 'console.log(require("./target/wasm-pkg/rules_core.js").coreHashes().trimEnd())')

echo "$native"
if ! diff <(echo "$native") <(echo "$wasm"); then
  echo "engines: native (<) and WASM (>) hashes differ" >&2
  exit 1
fi
echo "engines: native and WASM hashes match"
