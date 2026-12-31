#!/bin/sh
# Builds the kernel's WASM (crates/docs/wasm-shim.md): ensydo-wasm for wasm32 in release,
# then wasm-bindgen's JS glue into crates/target/shim-pkg/. wasm-bindgen-cli must be the version
# Cargo.lock pins: `crates/dev/wasm-bindgen-install.sh ~/.cargo/bin` (Linux; elsewhere
# `cargo install --locked wasm-bindgen-cli --version <it>`).
# @ensydo/kernel loads it from there. --app: for what ships (the apps, the CLI), without the
# function names the kernel's tests show in a panic's stack (the name section, about 40% of the
# file).
# Plain sh: the app's image builds it on Alpine, which has no bash.
set -eu
app=
[ "${1:-}" = --app ] && app='--remove-name-section --remove-producers-section'
cd "$(dirname "$0")/../.."
want=$(grep -A1 '^name = "wasm-bindgen"$' Cargo.lock | sed -n 's/^version = "\(.*\)"$/\1/p')
have=$(wasm-bindgen --version 2>/dev/null | cut -d' ' -f2 || true)
if [ "$have" != "$want" ]; then
  echo "wasm-bindgen-cli $want is needed (found: ${have:-none}):" \
    "crates/dev/wasm-bindgen-install.sh ~/.cargo/bin (Linux), or cargo install --locked wasm-bindgen-cli --version $want" >&2
  exit 1
fi
target=wasm32-unknown-unknown
# Where cargo builds (CARGO_TARGET_DIR may move it).
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
# Not stripped: wasm-bindgen reads the target features from the build.
# With --app, what ships carries no paths of the machine that built it (panic locations: the checkout's, the
# crates' sources under CARGO_HOME, the bindings' absolute #[path]s): relative ones instead.
remap="--remap-path-prefix=$(cd .. && pwd)=. --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo"
[ -n "$app" ] && export RUSTFLAGS="${RUSTFLAGS:-} $remap"
# The tests' build adds the panic probe (Cargo.toml `panic-probe`); what ships never has it.
features=panic-probe
[ -n "$app" ] && features=
CARGO_PROFILE_RELEASE_STRIP=false cargo --config ensydo-wasm/shim/size.toml build --locked --quiet --release --target "$target" -p ensydo-wasm --features "$features"
# shellcheck disable=SC2086 # $app is a list of flags on purpose
wasm-bindgen --target web $app --out-dir target/shim-pkg "$dir/$target/release/ensydo_wasm.wasm"
# The words of a shopping list, which the apps load only for one: beside the kernel that reads them.
cp ensydo-kernel/data/shopping-words.txt target/shim-pkg/shopping-words.txt

# Text into the WASM by the engine's own copy (encodeInto) instead of wasm-bindgen's loop over each
# character: 700 characters took 1.5 µs, now 0.05 (Node 24), and every record that crosses is some.
glue=target/shim-pkg/ensydo_wasm.js
awk '
  /^function passStringToWasm0\(/ { inside = 1 }
  inside && /^    let offset = 0;$/ {
    print "    const first = cachedTextEncoder.encodeInto(arg, mem.subarray(ptr, ptr + len));"
    print "    let offset = first.written;"
    print "    if (first.read !== len) {"
    print "        arg = arg.slice(first.read);"
    skip = 1
    next
  }
  # Its own code for the rest, from where it makes room: other than ASCII takes up to 3 bytes.
  skip && /^        ptr = realloc\(ptr, len, len = offset \+ arg\.length \* 3, 1\) >>> 0;$/ { skip = 0; done = 1 }
  /^}$/ { inside = 0 }
  !skip { print }
  END { exit !done }
' "$glue" >"$glue.new" || {
  echo "wasm-bindgen writes passStringToWasm0 differently now: look at it here" >&2
  exit 1
}
mv "$glue.new" "$glue"
