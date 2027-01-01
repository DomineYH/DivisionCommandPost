#!/usr/bin/env bash
# Rules core: ban floats and unordered containers, run the native tests, then compare a native build and the WASM build
# that the browser loads, run in Node: the result hashes of every module, the end hashes of the fixed replays, and the JSON
# that the boundary gives out of them.
set -euo pipefail
cd "$(dirname "$0")/.."

# float_arithmetic catches operators only, so grep catches the types and the literal suffixes (1.5_f64, 1f32).
# The wasm target lints the code as the browser gets it. That line is also the guard of the test data (`FIXED`): they do not
# exist there, so product code that reaches for them, by whatever function, does not compile. The first line cannot tell,
# because the tests of the core turn the data on for the whole workspace. The server does not build for wasm, so the build of
# the function alone guards it.
cargo clippy -q --workspace --all-targets
cargo clippy -q -p rules-core -p rules-json -p rules-replay -p rules-wasm --target wasm32-unknown-unknown
cargo check -q --bin index
if grep -rnE '(^|[^A-Za-z])(f32|f64)\b|HashMap|HashSet|BinaryHeap|sort_unstable|std::time' crates/core/src; then
  echo "engines: forbidden construct in crates/core/src" >&2
  exit 1
fi
# Doctrine is for the built-in AI alone: no order and no fight may look at it. The compiler keeps its fields to `ai`; this
# keeps the rest from passing it around. Allowed are its declaration in the data set, the two data files and the tests.
if grep -rniE 'doctrine' crates/*/src --exclude-dir=ai --exclude-dir=tests | grep -vE '^crates/core/src/data(_fixed|_catalog)?\.rs:'; then
  echo "engines: doctrine named outside crates/core/src/ai" >&2
  exit 1
fi

node scripts/gen-core-data.mjs --check
bash scripts/with-postgres.sh cargo test --workspace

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
cargo build -q --release -p rules-json --example boundary_hashes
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
