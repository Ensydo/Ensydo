#!/usr/bin/env bash
# The JVM unit tests (Robolectric) of the Wear OS watch app (android/wear/src/test/, GJqATrva) and
# the shared module (android/shared/src/test/), as CI (.github/workflows/android-unit.yml) runs
# them (6GBwymiv). The phone app's are native-app.yml's (native/).
# Needs a JDK 21 and ANDROID_HOME, nothing of pnpm. Prints `ANDROID-UNIT tests=<n> failed=<n>
# skipped=<n>` from the JUnit reports at the end, which are in
# android/{wear,shared}/build/test-results/ (HTML: build/reports/tests/).
set -uo pipefail
cd "$(dirname "$0")/.."

tasks=(:shared:testDebugUnitTest :wear:testDebugUnitTest)

# Strict dependency verification, as the release builds (README.md "Dependency verification"): a
# dependency changed without scripts/verification-metadata.sh fails here, not in the release.
# --continue: the other module still runs when one has a red test. A cold cache
# downloads a few hundred jars, and Maven Central answers bursts with 429: once more
# after a pause then. Robolectric fetches its Android jars itself, so its failed download shows only as
# a test class failing in MavenArtifactFetcher.
log=$(mktemp)
for try in 1 2; do
  rm -rf android/{wear,shared}/build/test-results
  (cd android && ./gradlew --no-daemon --init-script ../maven-central-mirror.gradle --console=plain --continue --dependency-verification=strict "${tasks[@]}") 2>&1 | tee "$log"
  rc=${PIPESTATUS[0]}
  [ "$rc" != 0 ] && [ "$try" = 1 ] && grep -qE 'Could not (GET|HEAD|download|resolve) |at MavenArtifactFetcher\.java' "$log" || break
  echo "a download failed: Gradle again in 60 s"
  sleep 60
done
rm -f "$log"

# The counts over all reports (one XML file per test class).
tests=0 failed=0 skipped=0
for f in android/{wear,shared}/build/test-results/*/TEST-*.xml; do
  [ -f "$f" ] || continue
  head=$(grep -m1 -o '<testsuite [^>]*>' "$f")
  attr() { sed -n "s/.* $1=\"\([0-9]*\)\".*/\1/p" <<< "$head"; }
  t=$(attr tests) fl=$(attr failures) e=$(attr errors) s=$(attr skipped)
  tests=$((tests + ${t:-0})) failed=$((failed + ${fl:-0} + ${e:-0})) skipped=$((skipped + ${s:-0}))
  if [ "$(( ${fl:-0} + ${e:-0} ))" -gt 0 ]; then
    # The failing tests by name: <testcase name=… classname=…> followed by <failure or <error.
    awk '/<testcase /{ match($0, /name="[^"]*"/); n = substr($0, RSTART + 6, RLENGTH - 7); match($0, /classname="[^"]*"/); c = substr($0, RSTART + 11, RLENGTH - 12) }
      /<(failure|error)[ >]/{ print "FAILED " c "." n }' "$f"
  fi
done
echo "ANDROID-UNIT tests=$tests failed=$failed skipped=$skipped"
# Gradle green with no tests run (a renamed task, a filter) isn't a pass.
[ "$rc" = 0 ] && [ "$tests" = 0 ] && { echo "no tests ran"; exit 1; }
exit "$rc"
