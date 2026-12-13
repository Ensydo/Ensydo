#!/usr/bin/env bash
# Builds the core-pattern trial's web binding (ensydo-trial-wasm) for Node into
# target/trial-wasm/, where packages/core/src/rust-trial.test.ts loads it. Needs wasm-bindgen-cli
# at the version of the wasm-bindgen crate in Cargo.lock (rust.yml installs it).
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
cargo build --locked --release --target wasm32-unknown-unknown -p ensydo-trial-wasm
wasm-bindgen --target nodejs --out-dir "$dir/trial-wasm" \
  "$dir/wasm32-unknown-unknown/release/ensydo_trial_wasm.wasm"
# The repo root says "type": "module"; this output is CommonJS.
echo '{ "type": "commonjs" }' >"$dir/trial-wasm/package.json"
echo "built $dir/trial-wasm"
