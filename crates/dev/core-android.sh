#!/usr/bin/env bash
# The core's native binding for the Android app (fawPkq8d): ensydo-core-uniffi
# built for Android's ABIs with cargo-ndk, and its Kotlin bindings, into <out>:
#
#   <out>/jniLibs/<abi>/libensydo_core_uniffi.so
#   <out>/kotlin/uniffi/ensydo_core_uniffi/ensydo_core_uniffi.kt
#
# The app's build takes them from there (apps/android/native/README.md).
#
#   crates/dev/core-android.sh <out> [abi ...]     (default: arm64-v8a armeabi-v7a x86_64)
#
#   crates/dev/core-android.sh --bindings <out>    only the Kotlin bindings, without the NDK
#
# CORE_BINDINGS=<dir> takes the bindings from an earlier output's <dir>/kotlin instead of building the
# core for this machine too (CI's job for the APK: another job made them from the same commit).
#
# Needs cargo-ndk, the NDK (ANDROID_NDK_HOME, or the newest under $ANDROID_HOME/ndk; with ORT_LIBS
# the one dev/onnxruntime/versions.env names), the Rust targets of those ABIs (rustup target add
# aarch64-linux-android armv7-linux-androideabi x86_64-linux-android) and uniffi-bindgen at the
# uniffi version in Cargo.lock (core-kotlin.sh).
#
# Search by meaning's runtime (rOhEQvBu) is in only when ORT_LIBS names a directory with our own
# ONNX Runtime build for every ABI asked (dev/onnxruntime): <ORT_LIBS>/<rust target>/libonnxruntime.a,
# linked statically (`--features meaning`, ORT_LIB_LOCATION per ABI), each checked against
# dev/onnxruntime/libs.sha256 first and the app's libraries for telemetry after. Without it the
# core is built without the runtime and search by meaning says it's unavailable. Nothing is ever
# downloaded for it, and a library that would load ONNX Runtime at run time is refused below.
set -euo pipefail
only_bindings=
if [ "${1:-}" = --bindings ]; then
  only_bindings=1
  shift
fi
out=$(realpath -m "${1:?usage: core-android.sh [--bindings] <out> [abi ...]}")
shift
# The licenses page lists the crates of the release's ABIs: change them there too
# (apps/android/native/tokens/licenses.ts `TARGETS`, crates/ensydo-core-uniffi/tests/licenses.rs).
abis=("$@")
[ ${#abis[@]} -gt 0 ] || abis=(arm64-v8a armeabi-v7a x86_64)
cd "$(dirname "$0")/.."
if [ -z "${ANDROID_NDK_HOME:-}" ] && [ -z "$only_bindings" ]; then
  ndk=$(find "${ANDROID_HOME:?set ANDROID_HOME or ANDROID_NDK_HOME}/ndk" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
  export ANDROID_NDK_HOME=${ndk:?no NDK under $ANDROID_HOME/ndk}
fi

# Only a directory of ours (or a new one) is emptied.
if [ -e "$out" ] && [ ! -d "$out/jniLibs" ]; then
  echo "$out exists and isn't an earlier output of this script: pick a new directory" >&2
  exit 1
fi
rm -rf "$out" && mkdir -p "$out/jniLibs"
# The release profile unwinds here: the workspace's `panic = "abort"` is for the WASM's size, and
# on Android a panic must become a Kotlin exception, not end the app (ensydo-core-uniffi's
# panic_boundary.rs; its lib.rs refuses an Android build that aborts).
export CARGO_PROFILE_RELEASE_PANIC=unwind
# Its functions' names stay in the library (.symtab, no debug info), against the workspace's
# `strip = true`: the app's build takes them out of what phones get and puts them beside it in the
# Play bundle, so Play shows a crash in Rust with names (apps/android/native/app/build.gradle, Q8tWZSYB).
# CARGO_PROFILE_RELEASE_STRIP=symbols leaves them out.
export CARGO_PROFILE_RELEASE_STRIP=${CARGO_PROFILE_RELEASE_STRIP:-debuginfo}
if [ -n "${ORT_PREFER_DYNAMIC_LINK:-}" ]; then
  echo "ORT_PREFER_DYNAMIC_LINK is set: ONNX Runtime is linked statically, never loaded" >&2
  exit 1
fi
unset ORT_LIB_LOCATION ORT_LIB_PATH

# The host's debug build, for the bindings (below), beside the release build: they use separate
# build folders, and the release build is mostly one long step on one CPU.
host=
host_log=$(mktemp)
if [ -n "${CORE_BINDINGS:-}" ]; then
  [ -d "$CORE_BINDINGS/kotlin" ] || { echo "no bindings in $CORE_BINDINGS/kotlin" >&2; exit 1; }
  cp -R "$CORE_BINDINGS/kotlin" "$out/kotlin"
else
  cargo build --locked -p ensydo-core-uniffi > "$host_log" 2>&1 &
  host=$!
fi
trap '[ -z "$host" ] || kill "$host" 2>/dev/null || true; rm -f "$host_log"' EXIT
# The bindings come from the host's debug build: the release libraries needn't keep the
# metadata uniffi-bindgen reads. They're the same Kotlin for every target.
bindings() {
  local dir
  dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
  wait "$host" || { cat "$host_log" >&2; echo "the host's build failed" >&2; exit 1; }
  cat "$host_log"
  uniffi-bindgen generate --no-format --library "$dir/debug/libensydo_core_uniffi.so" --language kotlin \
    --out-dir "$out/kotlin"
}
if [ -n "$only_bindings" ]; then
  bindings
  find "$out" -type f | sort
  exit 0
fi
rust_target() {
  case "$1" in
    arm64-v8a) echo aarch64-linux-android ;;
    armeabi-v7a) echo armv7-linux-androideabi ;;
    x86_64) echo x86_64-linux-android ;;
    x86) echo i686-linux-android ;;
    *) echo "unknown ABI $1" >&2; exit 1 ;;
  esac
}
# --platform: the app's minSdkVersion (apps/android/android/variables.gradle).
if [ -n "${ORT_LIBS:-}" ]; then
  # The core is built and linked with the NDK our ONNX Runtime was built with (its versions.env).
  want_ndk=$(. ../dev/onnxruntime/versions.env && echo "$NDK_VERSION")
  have_ndk=$(sed -n 's/^Pkg.Revision *= *//p' "$ANDROID_NDK_HOME/source.properties" 2>/dev/null || true)
  if [ "$have_ndk" != "$want_ndk" ]; then
    echo "search by meaning needs the NDK $want_ndk (dev/onnxruntime/versions.env), not ${have_ndk:-none} in $ANDROID_NDK_HOME" >&2
    exit 1
  fi
  for abi in "${abis[@]}"; do
    lib="$ORT_LIBS/$(rust_target "$abi")"
    [ -f "$lib/libonnxruntime.a" ] || { echo "no ONNX Runtime for $abi: $lib/libonnxruntime.a" >&2; exit 1; }
    # Only the bytes reviewed in dev/onnxruntime/libs.sha256 are linked.
    ../dev/onnxruntime/check-lib.sh "$abi" "$lib/libonnxruntime.a"
    # ONNX Runtime is C++: ort-sys links the NDK's libc++_shared.so, which --link-libcxx-shared
    # puts next to the core so the app ships it (the system has no libc++ an app may load).
    ORT_LIB_LOCATION="$lib" cargo ndk --platform 24 -t "$abi" -o "$out/jniLibs" --link-libcxx-shared \
      build --locked --release -p ensydo-core-uniffi --features meaning
  done
else
  targets=()
  for abi in "${abis[@]}"; do targets+=(-t "$abi"); done
  cargo ndk --platform 24 "${targets[@]}" -o "$out/jniLibs" build --locked --release -p ensydo-core-uniffi
fi
# The panic the tests ask for (src/faults.rs `for_tests`) is in debug builds only.
# (Its message too: the compiler may fold what it's asked with into the code.)
if grep -rlF -e panicForTheTest -e "a bug at the task" "$out/jniLibs"; then
  echo "the libraries above hold the tests' panic" >&2
  exit 1
fi
# ONNX Runtime is inside the library, never a library of its own the app would load.
# (llvm-readelf is a link to llvm-readobj in NDK r28, so links count too.)
readelf=$(find "$ANDROID_NDK_HOME/toolchains/llvm/prebuilt" -name llvm-readelf \( -type f -o -type l \) | head -1)
[ -n "$readelf" ] || { echo "no llvm-readelf in the NDK" >&2; exit 1; }
for so in "$out"/jniLibs/*/libensydo_core_uniffi.so; do
  needed=$("$readelf" -d "$so")
  if grep -i 'NEEDED.*onnxruntime' <<<"$needed"; then
    echo "$so needs a separate ONNX Runtime library" >&2
    exit 1
  fi
done
# And none of its telemetry is in the app's library (ours is built without it).
if [ -n "${ORT_LIBS:-}" ]; then
  ../dev/onnxruntime/check-no-telemetry.sh --app "$out"/jniLibs/*/libensydo_core_uniffi.so
fi

[ -z "$host" ] || bindings
find "$out" -type f | sort
