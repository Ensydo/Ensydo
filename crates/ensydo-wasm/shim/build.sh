#!/usr/bin/env bash
# Builds the shim's WASM (crates/AGENTS.md, "The WASM shim"): ensydo-wasm for wasm32 in release,
# then wasm-bindgen's JS glue into crates/target/shim-pkg/. wasm-bindgen-cli must be the version
# Cargo.lock pins: `cargo install --locked wasm-bindgen-cli --version <it>`.
# The output drops the name and producers sections, as the app ships it: SHIM_NAMES=1 keeps them,
# for function names in a trap's stack trace (run.sh and pass-share.ts pass it on).
set -euo pipefail
strip=(--remove-name-section --remove-producers-section)
if [[ -n "${SHIM_NAMES:-}" ]]; then strip=(); fi
cd "$(dirname "$0")/../.."
want=$(grep -A1 '^name = "wasm-bindgen"$' Cargo.lock | sed -n 's/^version = "\(.*\)"$/\1/p')
have=$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2 || true)
if [[ "$have" != "$want" ]]; then
  echo "wasm-bindgen-cli $want is needed (found: ${have:-none}):" \
    "cargo install --locked wasm-bindgen-cli --version $want" >&2
  exit 1
fi
target=wasm32-unknown-unknown
# Where cargo builds (CARGO_TARGET_DIR may move it).
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
# Not stripped: wasm-bindgen reads the target features from the build.
CARGO_PROFILE_RELEASE_STRIP=false cargo build --locked --quiet --release --target "$target" -p ensydo-wasm
wasm-bindgen --target web ${strip[@]+"${strip[@]}"} --out-dir target/shim-pkg \
  "$dir/$target/release/ensydo_wasm.wasm"
