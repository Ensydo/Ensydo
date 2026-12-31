#!/usr/bin/env bash
# The Rust core for the iOS app (K5EMCfye): ensydo-core-uniffi as a static library, and its Swift
# bindings, where the EnsydoKit package looks for them.
#
#   apps/ios/scripts/core.sh sim      the simulator (arm64): an XCFramework; needs a Mac with Xcode
#   apps/ios/scripts/core.sh device   a phone or tablet (arm64), with the release profile: the same
#                                     XCFramework in the simulator's place; needs a Mac with Xcode
#   apps/ios/scripts/core.sh host     this machine (Linux too): what `swift test` in EnsydoKit links
#
# Writes (gitignored):
#   EnsydoKit/Sources/EnsydoCore/ensydo_core_uniffi.swift            the bindings
#   EnsydoKit/Frameworks/ensydo_core_uniffiFFI.xcframework           sim, device
#   EnsydoKit/Sources/ensydo_core_uniffiFFI/                         host: the C header and its map
#
# Needs uniffi-bindgen at the uniffi version in Cargo.lock and `rustup target add` of
# aarch64-apple-ios-sim for sim, aarch64-apple-ios for device.
set -euo pipefail
mode=${1:?usage: core.sh sim|device|host}
kit=$(cd "$(dirname "$0")/../EnsydoKit" && pwd)
cd "$kit/../../../crates"
target=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

bindings() {
  uniffi-bindgen generate --no-format --library "$1" --language swift --out-dir "$tmp/swift"
  mkdir -p "$kit/Sources/EnsydoCore" "$tmp/headers"
  cp "$tmp/swift/ensydo_core_uniffi.swift" "$kit/Sources/EnsydoCore/"
  cp "$tmp/swift/ensydo_core_uniffiFFI.h" "$tmp/headers/"
  cp "$tmp/swift/ensydo_core_uniffiFFI.modulemap" "$tmp/headers/module.modulemap"
}

case $mode in
  sim | device)
    # A panic becomes a Swift error (as on Android, crates/dev/core-android.sh). Not stripped: the
    # bindings are read from the library's symbols, and the app's own link strips.
    export CARGO_PROFILE_RELEASE_PANIC=unwind CARGO_PROFILE_RELEASE_STRIP=none
    export IPHONEOS_DEPLOYMENT_TARGET=18.0
    triple=aarch64-apple-ios
    if [ "$mode" = sim ]; then
      triple=aarch64-apple-ios-sim
      # Without the release profile's LTO, which triples the build.
      export CARGO_PROFILE_RELEASE_LTO=off CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16
    fi
    cargo rustc --locked --release -p ensydo-core-uniffi --lib --crate-type staticlib \
      --target "$triple"
    lib=$target/$triple/release/libensydo_core_uniffi.a
    bindings "$lib"
    out=$kit/Frameworks/ensydo_core_uniffiFFI.xcframework
    rm -rf "$out"
    mkdir -p "$kit/Frameworks"
    xcodebuild -create-xcframework -library "$lib" -headers "$tmp/headers" -output "$out"
    ;;
  host)
    cargo rustc --locked -p ensydo-core-uniffi --lib --crate-type staticlib
    bindings "$target/debug/libensydo_core_uniffi.a"
    mkdir -p "$kit/Sources/ensydo_core_uniffiFFI"
    cp "$tmp/headers/"* "$kit/Sources/ensydo_core_uniffiFFI/"
    ;;
  *)
    echo "usage: core.sh sim|device|host" >&2
    exit 1
    ;;
esac
