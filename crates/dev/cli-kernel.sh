#!/usr/bin/env bash
# Builds the Rust kernel for the CLI's `ensydo data-check` (apps/cli/src/data-check.ts): the WASM
# shim's crate (ensydo-wasm, the kernel under the TS core's API) with wasm-bindgen's web glue into
# crates/target/cli-kernel/, where the CLI's build (apps/cli/dev/build.ts) embeds it and its tests
# load it. Without the name section (5 MB of function names) it's ~1.4 MB as the bundle carries it.
# Needs wasm-bindgen-cli at the version Cargo.lock pins (`ensydo-wasm/shim/build.sh` says which).
set -euo pipefail
cd "$(dirname "$0")/.."
want=$(grep -A1 '^name = "wasm-bindgen"$' Cargo.lock | sed -n 's/^version = "\(.*\)"$/\1/p')
have=$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2 || true)
if [[ "$have" != "$want" ]]; then
  echo "wasm-bindgen-cli $want is needed (found: ${have:-none}):" \
    "crates/dev/wasm-bindgen-install.sh ~/.cargo/bin (Linux), or cargo install --locked wasm-bindgen-cli --version $want" >&2
  exit 1
fi
target=wasm32-unknown-unknown
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
# Not stripped by cargo: wasm-bindgen reads the target features from the build (as the shim's).
# What ships carries no paths of the machine that built it (panic locations: the checkout's, the
# crates' sources under CARGO_HOME, the bindings' absolute #[path]s): relative ones instead.
remap="--remap-path-prefix=$(cd .. && pwd)=. --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo"
export RUSTFLAGS="${RUSTFLAGS:-} $remap"
CARGO_PROFILE_RELEASE_STRIP=false cargo build --locked --quiet --release --target "$target" -p ensydo-wasm
wasm-bindgen --target web --remove-name-section --remove-producers-section \
  --out-dir target/cli-kernel "$dir/$target/release/ensydo_wasm.wasm"
echo "built target/cli-kernel"
