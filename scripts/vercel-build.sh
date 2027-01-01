#!/usr/bin/env bash
# The build command of Vercel (`vercel.json`). Its machine has neither the wasm target nor the wasm-bindgen CLI.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
command -v rustup >/dev/null || curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
rustup target add wasm32-unknown-unknown
version=$(sed -n 's/^wasm-bindgen = "=\(.*\)"$/\1/p' crates/wasm/Cargo.toml)
name="wasm-bindgen-$version-$(uname -m)-unknown-linux-musl"
tools=$(mktemp -d)
curl -sSfL "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$version/$name.tar.gz" | tar xz -C "$tools"
export PATH="$tools/$name:$PATH"
npm run build
bash scripts/check-bundle.sh
