#!/usr/bin/env bash
# Builds the signed release APKs into apps/android/out/ (ENSYDO_ANDROID_OUT): ensydo.apk (Play flavor,
# FCM or UnifiedPush) and ensydo-foss.apk (F-Droid flavor, no Google code). See README.md.
set -euo pipefail
cd "$(dirname "$0")"
REPO=$(git rev-parse --show-toplevel)
OUT=${ENSYDO_ANDROID_OUT:-$PWD/out}
# The folder with release.jks and signing.properties, outside the repo.
SIGNING=${ENSYDO_SIGNING:?set ENSYDO_SIGNING to the folder with release.jks and signing.properties}
mkdir -p "$OUT"
SERVER=${ENSYDO_DEFAULT_SERVER:-https://app.ensydo.com}

docker build -q -t ensydo-android-build . > /dev/null
gradle() {
  # The repo is mounted at the same path: Gradle reaches the plugins through pnpm's symlinks.
  docker run --rm \
    -v "$REPO:$REPO" -v "$OUT:$OUT" -v "$SIGNING:$SIGNING:ro" -v ensydo-gradle:/root/.gradle \
    -w "$PWD/android" \
    -e ENSYDO_SIGNING="$SIGNING/signing.properties" \
    -e ENSYDO_VERSION_CODE="$("$REPO/dev/build-number")" \
    -e ENSYDO_VERSION_NAME="$(git rev-parse --short HEAD)" \
    ensydo-android-build ./gradlew --no-daemon -q "$@"
}

# The web app on the Rust kernel (crates/AGENTS.md, "The WASM shim"), as every client ships it.
"$REPO/crates/ensydo-wasm/shim/build.sh" --app
export ENSYDO_CORE=rust

# Gradle needs the plugin projects cap sync makes, and cap sync a web build.
[ -f ../web/build/index.html ] || VITE_DEFAULT_SERVER=$SERVER pnpm -C ../web build
pnpm exec cap sync android
# The native libraries' licenses for Settings → About, before the web build that lists them.
gradle writeLicenses
git diff --quiet -- licenses.json ||
  echo "apps/android/licenses.json changed: commit it, so the web build credits them too" >&2

VITE_DEFAULT_SERVER=$SERVER pnpm -C ../web build
node "$REPO/crates/ensydo-wasm/shim/kernel-check.ts" ../web/build
pnpm exec cap sync android
gradle assemblePlayRelease assembleFossRelease

cp android/app/build/outputs/apk/play/release/app-play-release.apk "$OUT/ensydo.apk"
cp android/app/build/outputs/apk/foss/release/app-foss-release.apk "$OUT/ensydo-foss.apk"
echo "$OUT/ensydo.apk $OUT/ensydo-foss.apk"
