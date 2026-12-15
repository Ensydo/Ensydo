#!/usr/bin/env bash
# Builds a debug APK whose default server is $1 (e.g. http://localhost:8860, reached through
# `adb reverse`) into $2 (default: apps/android/test/out/ensydo-debug.apk); ENSYDO_FLAVOR=Foss for the
# F-Droid flavor (default Play). Debug builds allow plain HTTP to localhost and make the WebViews
# inspectable. Used by reliability.ts; see README.md.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=$(git rev-parse --show-toplevel)
SERVER=${1:?usage: build-debug.sh <server url> [out.apk]}
OUT=${2:-$PWD/test/out/ensydo-debug.apk}
mkdir -p "$(dirname "$OUT")"

# The web app on the Rust kernel, as the release builds it (crates/AGENTS.md, "The WASM shim").
"$REPO/crates/ensydo-wasm/shim/build.sh" --app
ENSYDO_CORE=rust VITE_DEFAULT_SERVER=$SERVER pnpm -C ../web build
node "$REPO/crates/ensydo-wasm/shim/kernel-check.ts" ../web/build
pnpm exec cap sync android

docker build -q -t ensydo-android-build . > /dev/null
# The repo is mounted at the same path: Gradle reaches the plugins through pnpm's symlinks. A fixed
# debug key (ensydo-android-debugkey), so a new build installs over the last one.
docker run --rm \
  -v "$REPO:$REPO" -v ensydo-gradle:/root/.gradle -v ensydo-android-debugkey:/root/.android \
  -w "$PWD/android" \
  -e ENSYDO_VERSION_CODE="$("$REPO/dev/build-number")" \
  -e ENSYDO_VERSION_NAME="test-$(git rev-parse --short HEAD)" \
  ensydo-android-build ./gradlew --no-daemon -q "assemble${ENSYDO_FLAVOR:-Play}Debug"

FLAVOR=$(echo "${ENSYDO_FLAVOR:-Play}" | tr "[:upper:]" "[:lower:]")
cp "android/app/build/outputs/apk/$FLAVOR/debug/app-$FLAVOR-debug.apk" "$OUT"
# Every file the web app asks for, under its own name (F0gbKIcd)
pnpm exec tsx scripts/check-assets.ts "$OUT" ../web/build >&2
echo "$OUT"
