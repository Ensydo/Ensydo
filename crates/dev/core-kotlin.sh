#!/usr/bin/env bash
# Runs the core Kotlin shell test (ensydo-core-uniffi/kotlin): builds the
# UniFFI binding for this machine, writes its Kotlin bindings with uniffi-bindgen and runs the
# JVM test against it. Needs uniffi-bindgen at the uniffi version in Cargo.lock
# (`cargo install --locked uniffi@<version> --features cli --bin uniffi-bindgen`; rust.yml does)
# and a JDK 21. Gradle comes from the Android app's wrapper.
set -euo pipefail
cd "$(dirname "$0")/.."
crates=$PWD
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
cargo build --locked -p ensydo-core-uniffi
for lib in "$dir"/debug/libensydo_core_uniffi.{so,dylib}; do [[ -f "$lib" ]] && break; done
kotlin=$crates/ensydo-core-uniffi/kotlin
rm -rf "$kotlin/build/generated/uniffi"
uniffi-bindgen generate --no-format --library "$lib" --language kotlin \
  --out-dir "$kotlin/build/generated/uniffi"
gradlew=$crates/../apps/android/android/gradlew
# On a machine without Gradle the wrapper downloads it first, and gives up after 10 s without an
# answer: up to twice more after a pause. Only the download; the test itself runs once.
for pause in 15 45; do
  "$gradlew" --version && break
  echo "Gradle did not start: again in $pause s"
  sleep "$pause"
done
"$gradlew" -p "$kotlin" --no-daemon test -PrustLib="$(dirname "$lib")"
