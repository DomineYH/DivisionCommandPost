#!/usr/bin/env bash
# Rules core: ban floats and unordered containers, run the native tests, then compare a native build and a wasm-bindgen
# build run in Node: the result hashes of every module, and the end hashes of the fixed replays.
set -euo pipefail
cd "$(dirname "$0")/.."

# float_arithmetic catches operators only, so grep catches the types and the literal suffixes (1.5_f64, 1f32).
# The wasm target lints the cfg(wasm32) code.
cargo clippy -q --workspace --all-targets
cargo clippy -q -p rules-core --target wasm32-unknown-unknown
if grep -rnE '(^|[^A-Za-z])(f32|f64)\b|HashMap|HashSet|BinaryHeap|sort_unstable|std::time' crates/core/src; then
  echo "engines: forbidden construct in crates/core/src" >&2
  exit 1
fi

node scripts/gen-core-data.mjs --check
cargo test --workspace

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

cargo build -q --release -p rules-replay
for replay in crates/replay/fixtures/*.json; do
  # Fails by itself if the end hash is not the one in the file.
  native=$(target/release/rules-replay hash "$replay")
  target/release/rules-replay bytes "$replay" > target/replay.bin
  wasm=$(node -e 'console.log(require("./target/wasm-pkg/rules_core.js").replayHash(require("fs").readFileSync("target/replay.bin")))')
  echo "$(basename "$replay") $native"
  if [ "$native" != "$wasm" ]; then
    echo "engines: the replay ends in $wasm in WASM" >&2
    exit 1
  fi
done
echo "engines: native and WASM replays end in the recorded hashes"
