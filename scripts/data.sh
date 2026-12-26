#!/usr/bin/env bash
# Makes everything again that follows from the rule data or the rules: the data of the core with its notes, the tables in
# docs/research/stat-formulas.md, the WASM build, the five fixed replays, and the hashes of tests/golden.rs. A second run
# changes nothing. Read the diff: a new hash is right only if the change behind it was meant. The golden hashes are those of
# the test data (data_fixed.rs), which nothing generates, so they move only when a rule does or a data type gets a field.
set -euo pipefail
cd "$(dirname "$0")/.."

node scripts/gen-core-data.mjs
node scripts/stat-table.ts --write
bash scripts/build-wasm.sh
cargo run -q --release -p rules-wasm --example record_replays
# Only the test that records: others in the file hold the old end hashes until someone has read the new ones.
UPDATE_CORE_FIXTURES=1 npx vitest run src/api/replay.test.ts -t "the fixed record of a served battle"
hashes=$(cargo run -q --release -p rules-core --example core_hashes fixed)
echo "$hashes" > crates/core/tests/golden_hashes.txt
