#!/usr/bin/env bash
# Runs the core-pattern trial's Kotlin shell test (ensydo-trial-uniffi/kotlin): builds the
# UniFFI binding for this machine, writes its Kotlin bindings with uniffi-bindgen and runs the
# JVM test against it. Needs uniffi-bindgen at the uniffi version in Cargo.lock
# (`cargo install --locked uniffi@<version> --features cli --bin uniffi-bindgen`; rust.yml does)
# and a JDK 21. Gradle comes from the Android app's wrapper.
set -euo pipefail
cd "$(dirname "$0")/.."
crates=$PWD
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
cargo build --locked -p ensydo-trial-uniffi
for lib in "$dir"/debug/libensydo_trial_uniffi.{so,dylib}; do [[ -f "$lib" ]] && break; done
kotlin=$crates/ensydo-trial-uniffi/kotlin
rm -rf "$kotlin/build/generated/uniffi"
uniffi-bindgen generate --no-format --library "$lib" --language kotlin \
  --out-dir "$kotlin/build/generated/uniffi"
"$crates/../apps/android/android/gradlew" -p "$kotlin" --no-daemon test -PrustLib="$(dirname "$lib")"
