#!/usr/bin/env bash
# Writes gradle/verification-metadata.xml of both Android builds (android/ and native/): the
# SHA-256 of every artifact and POM their builds resolve (Gradle's dependency verification,
# apps/android/README.md "Dependency verification"). Run it after changing a dependency, a plugin
# or the Gradle version, and commit both files; review the diff (only what changed should move).
#
#   apps/android/scripts/verification-metadata.sh
#
# Runs, with Gradle writing what they resolve: the tasks of CI and the release (release.yml's
# `android` and `android-native`, android-unit.yml, native-app.yml, android-native.yml). Each file
# is written anew, so a dependency no longer used goes away (Gradle only ever adds). Through
# Google's copy of Maven Central (maven-central-mirror.gradle), as the release fetches.
# Needs what those builds need: pnpm install, a JDK 21, ANDROID_HOME, and for the native app the
# Rust core (crates/dev/core-android.sh <dir> x86_64; ENSYDO_CORE_DIR, default
# native/build/rust-core). The unit tests may fail here (Robolectric downloads its Android jars
# itself); only a dependency Gradle can't resolve stops it.
set -euo pipefail
cd "$(dirname "$0")/.."
here=$PWD
core=${ENSYDO_CORE_DIR:-$here/native/build/rust-core}
[ -d "$core/kotlin" ] || {
  echo "no Rust core at $core: run crates/dev/core-android.sh $core x86_64" >&2
  exit 1
}

empty() {
  cat > "$1/gradle/verification-metadata.xml" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<verification-metadata xmlns="https://schema.gradle.org/dependency-verification" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="https://schema.gradle.org/dependency-verification https://schema.gradle.org/dependency-verification/dependency-verification-1.3.xsd">
   <configuration>
      <verify-metadata>true</verify-metadata>
      <verify-signatures>false</verify-signatures>
   </configuration>
   <components/>
</verification-metadata>
EOF
}

# gradle <dir> <task…>: the tasks, writing what they resolve; fails on a dependency not resolved.
# In an empty Gradle home, as the release builds: with a warm cache Gradle doesn't resolve a
# cached module's parent POMs and BOMs again, and leaves them out of the file (a cold build then
# failed on guava-parent, junit-bom and kotlinx-coroutines-bom). Only the wrapper's Gradle
# download is reused.
# --rerun-tasks: a task that is up to date in a used build folder resolves nothing (the licence list
# reads every library's POM, which then were missing).
gradle() {
  local dir=$1 log home rc=0
  shift
  log=$(mktemp)
  home=$(mktemp -d)
  [ -d "$user_home/wrapper" ] && ln -s "$user_home/wrapper" "$home/wrapper"
  (cd "$dir" && GRADLE_USER_HOME=$home ENSYDO_ALLOW_UNSIGNED=1 ./gradlew --no-daemon \
    --console=plain --continue --rerun-tasks --init-script "$here/maven-central-mirror.gradle" \
    --write-verification-metadata sha256 help "$@") 2>&1 | tee "$log" || true
  grep -qE 'Could not (resolve|GET|HEAD|download) ' "$log" && rc=1
  rm -rf "$log" "$home"
  if [ "$rc" != 0 ]; then
    echo "$dir: a dependency wasn't resolved (above): its file is incomplete" >&2
    exit 1
  fi
}
user_home=${GRADLE_USER_HOME:-$HOME/.gradle}

# The Capacitor app: cap sync makes its plugin projects (a stub page without a web build, as
# scripts/unit-tests.sh does).
web=../web/build
stub=
if [ ! -f "$web/index.html" ]; then
  mkdir -p "$web" && echo '<!doctype html><html><head><title>Ensydo</title></head></html>' > "$web/index.html" && stub=1
fi
pnpm exec cap sync android
[ -n "$stub" ] && rm -f "$web/index.html" && rmdir "$web" 2> /dev/null
empty android
gradle android \
  testPlayDebugUnitTest testFossDebugUnitTest :shared:testDebugUnitTest :wear:testDebugUnitTest \
  assemblePlayRelease bundlePlayRelease :wear:assembleRelease :wear:bundleRelease assembleFossDebug

# The native app (its own build; :shared is the Capacitor app's module)
empty native
gradle native -PensydoCore="$core" -PensydoUnsigned=true \
  :shared:testDebugUnitTest :app:verifyRoborazziPlayRelease :app:assemblePlayRelease :app:bundlePlayRelease :app:noGoogleInFoss :app:testFossReleaseUnitTest --tests '*.store.*' --tests '*.push.*'

echo "written: android/gradle/verification-metadata.xml native/gradle/verification-metadata.xml"
