#!/usr/bin/env bash
# The core's native binding for the Android app's developer build (fawPkq8d): ensydo-core-uniffi
# built for Android's ABIs with cargo-ndk, and its Kotlin bindings, into <out>:
#
#   <out>/jniLibs/<abi>/libensydo_core_uniffi.so
#   <out>/kotlin/uniffi/ensydo_core_uniffi/ensydo_core_uniffi.kt
#
# The app takes them only into a debug build, and only when asked to:
#   apps/android/android/gradlew -p apps/android/android assembleFossDebug -PensydoNative=<out>
# Release builds never carry them (apps/android/android/app/build.gradle).
#
#   crates/dev/core-android.sh <out> [abi ...]     (default: arm64-v8a armeabi-v7a x86_64)
#
# Needs cargo-ndk, the NDK (ANDROID_NDK_HOME, or the newest under $ANDROID_HOME/ndk), the Rust
# targets of those ABIs (rustup target add aarch64-linux-android armv7-linux-androideabi
# x86_64-linux-android) and uniffi-bindgen at the uniffi version in Cargo.lock (core-kotlin.sh).
set -euo pipefail
out=$(realpath -m "${1:?usage: core-android.sh <out> [abi ...]}")
shift
abis=("$@")
[ ${#abis[@]} -gt 0 ] || abis=(arm64-v8a armeabi-v7a x86_64)
cd "$(dirname "$0")/.."
if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  ndk=$(find "${ANDROID_HOME:?set ANDROID_HOME or ANDROID_NDK_HOME}/ndk" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
  export ANDROID_NDK_HOME=${ndk:?no NDK under $ANDROID_HOME/ndk}
fi

# Only a directory of ours (or a new one) is emptied.
if [ -e "$out" ] && [ ! -d "$out/jniLibs" ]; then
  echo "$out exists and isn't an earlier output of this script: pick a new directory" >&2
  exit 1
fi
rm -rf "$out" && mkdir -p "$out/jniLibs"
targets=()
for abi in "${abis[@]}"; do targets+=(-t "$abi"); done
# The release profile unwinds here: the workspace's `panic = "abort"` is for the WASM's size, and
# on Android a panic must become a Kotlin exception, not end the app (ensydo-core-uniffi's
# panic_boundary.rs; its lib.rs refuses an Android build that aborts).
export CARGO_PROFILE_RELEASE_PANIC=unwind
# Our own code is built for speed: the workspace's `opt-level = "s"` is for the WASM's size too.
fast=(--config 'profile.release.package.ensydo-core.opt-level=3' --config 'profile.release.package.ensydo-kernel.opt-level=3')
# --platform: the app's minSdkVersion (apps/android/android/variables.gradle).
cargo ndk --platform 24 "${targets[@]}" -o "$out/jniLibs" build --locked --release -p ensydo-core-uniffi "${fast[@]}"

# The bindings come from the host's debug build: the release libraries are stripped, and with
# their symbols go the metadata uniffi-bindgen reads. They're the same Kotlin for every target.
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
cargo build --locked -p ensydo-core-uniffi
uniffi-bindgen generate --no-format --library "$dir/debug/libensydo_core_uniffi.so" --language kotlin \
  --out-dir "$out/kotlin"
find "$out" -type f | sort
