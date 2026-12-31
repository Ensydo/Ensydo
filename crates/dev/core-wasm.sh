#!/usr/bin/env bash
# Builds the core web binding (ensydo-core-wasm) for Node into
# target/core-wasm/, where packages/kernel/test/rust-core.test.ts loads it. Needs wasm-bindgen-cli
# at the version of the wasm-bindgen crate in Cargo.lock (rust.yml installs it).
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
cargo --config ensydo-wasm/shim/size.toml build --locked --release --target wasm32-unknown-unknown -p ensydo-core-wasm
wasm-bindgen --target nodejs --out-dir "$dir/core-wasm" \
  "$dir/wasm32-unknown-unknown/release/ensydo_core_wasm.wasm"
# The repo root says "type": "module"; this output is CommonJS.
echo '{ "type": "commonjs" }' >"$dir/core-wasm/package.json"
echo "built $dir/core-wasm"
