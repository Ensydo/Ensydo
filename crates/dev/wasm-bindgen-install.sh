#!/bin/sh
# Installs wasm-bindgen's CLI at the version Cargo.lock pins (the crate must match its CLI): the
# project's prebuilt release (static, musl), checked against wasm-bindgen.sha256 beside this file,
# instead of `cargo install` (~2 min of compiling on a CI runner). Linux x86_64 and aarch64.
# Usage: wasm-bindgen-install.sh [<bin dir>] (default /usr/local/bin). POSIX sh: it runs in Alpine
# (the Dockerfile) and on CI's Ubuntu runners.
#
# Bumping wasm-bindgen in Cargo.lock: add the new release's two lines to wasm-bindgen.sha256
# (`sha256sum` of each tarball from https://github.com/wasm-bindgen/wasm-bindgen/releases);
# packages/release src/wasm-bindgen.test.ts fails until they're there.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bin=${1:-/usr/local/bin}
version=$(grep -A1 '^name = "wasm-bindgen"$' "$here/../Cargo.lock" | sed -n 's/^version = "\(.*\)"$/\1/p')
file="wasm-bindgen-$version-$(uname -m)-unknown-linux-musl.tar.gz"
sum=$(grep -F "  $file" "$here/wasm-bindgen.sha256" || true)
[ -n "$sum" ] || { echo "no checksum for $file in crates/dev/wasm-bindgen.sha256" >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
url="https://github.com/wasm-bindgen/wasm-bindgen/releases/download/$version/$file"
# Three tries: busybox's wget (Alpine has no curl) doesn't retry by itself.
for try in 1 2 3; do
  if command -v curl >/dev/null; then curl -fsSL -o "$tmp/$file" "$url"; else wget -q -O "$tmp/$file" "$url"; fi && break
  [ "$try" = 3 ] && exit 1
  sleep $((try * 5))
done
(cd "$tmp" && echo "$sum" | sha256sum -c >/dev/null)
tar -xzf "$tmp/$file" -C "$tmp"
mkdir -p "$bin"
cp "$tmp/${file%.tar.gz}/wasm-bindgen" "$bin/wasm-bindgen"
chmod 755 "$bin/wasm-bindgen"
"$bin/wasm-bindgen" --version
