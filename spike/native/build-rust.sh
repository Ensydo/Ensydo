#!/usr/bin/env bash
# Builds the Rust core for the app's ABIs and generates its Kotlin bindings:
#   core/ → android/app/src/main/jniLibs/<abi>/libensydo_core.so
#         → android/app/src/main/java/uniffi/ensydo_core/ensydo_core.kt
# Needs: rustup targets aarch64-linux-android x86_64-linux-android, cargo-ndk, ANDROID_NDK_HOME.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
APP=android/app/src/main
(cd core && cargo ndk -t arm64-v8a -t x86_64 -P 26 -o "../$APP/jniLibs" build --release)
# Bindings from the host build of the same library (UniFFI reads its metadata).
(cd core && cargo build --release --lib && cargo run --release --features bindgen --bin uniffi-bindgen -- \
  generate --library target/release/libensydo_core.so --language kotlin --out-dir "../$APP/java" --no-format)
