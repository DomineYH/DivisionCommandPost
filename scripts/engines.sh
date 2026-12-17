#!/usr/bin/env bash
# Rules core: ban floats and unordered containers, run the native tests, then compare a native build and the WASM build
# that the browser loads, run in Node: the result hashes of every module, the end hashes of the fixed replays, and the JSON
# that the boundary gives out of them.
set -euo pipefail
cd "$(dirname "$0")/.."

# float_arithmetic catches operators only, so grep catches the types and the literal suffixes (1.5_f64, 1f32).
# The wasm target lints the code as the browser gets it.
cargo clippy -q --workspace --all-targets
cargo clippy -q --workspace --target wasm32-unknown-unknown
if grep -rnE '(^|[^A-Za-z])(f32|f64)\b|HashMap|HashSet|BinaryHeap|sort_unstable|std::time' crates/core/src; then
  echo "engines: forbidden construct in crates/core/src" >&2
  exit 1
fi

node scripts/gen-core-data.mjs --check
cargo test --workspace

native=$(cargo run -q --release -p rules-core --example core_hashes)
bash scripts/build-wasm.sh
wasm=$(node scripts/wasm-hashes.mjs)

echo "$native"
if ! diff <(echo "$native") <(echo "$wasm"); then
  echo "engines: native (<) and WASM (>) hashes differ" >&2
  exit 1
fi
echo "engines: native and WASM hashes match"

cargo build -q --release -p rules-replay
cargo build -q --release -p rules-wasm --example boundary_hashes
for replay in crates/replay/fixtures/*.json; do
  # Fails by itself if the end hash is not the one in the file.
  native=$(target/release/rules-replay hash "$replay")
  target/release/rules-replay bytes "$replay" > target/replay.bin
  wasm=$(node scripts/wasm-hashes.mjs target/replay.bin)
  echo "$(basename "$replay") $native"
  if [ "$native" != "$wasm" ]; then
    echo "engines: the replay ends in $wasm in WASM" >&2
    exit 1
  fi
  native=$(target/release/examples/boundary_hashes "$replay")
  wasm=$(node scripts/wasm-hashes.mjs "$replay")
  if ! diff <(echo "$native") <(echo "$wasm"); then
    echo "engines: the boundary gives out other values natively (<) than in WASM (>)" >&2
    exit 1
  fi
  echo "  boundary: $(echo "$native" | wc -l) hashes match"
done
echo "engines: native and WASM replays end in the recorded hashes"
