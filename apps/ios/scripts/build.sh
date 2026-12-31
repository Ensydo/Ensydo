#!/usr/bin/env bash
# Builds the app and its UI tests for the simulator, signed to run on this Mac only (no account or
# team): the Keychain needs a signature. Needs core.sh sim first.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/sim.sh
mkdir -p build
# Every Lucide icon's shapes, the native Android app's copy (`pnpm icons:android`).
cp ../android/native/app/src/main/assets/lucide.json Ensydo/
node scripts/glyphs.ts
# The drawing editor's page and the diagrams': scripts/drawing.sh built it, here or in a job of its own.
page=build/drawing-page
[ -f "$page/index.html" ] && [ -f "$page/diagram/mermaid.min.js" ] || { echo "no drawing page in apps/ios/$page: run scripts/drawing.sh first" >&2; exit 1; }
rm -rf Ensydo/drawing
cp -R "$page" Ensydo/drawing
# Its packages' licenses, for the next.
rm Ensydo/drawing/license.json
node scripts/licenses.ts
xcodebuild build-for-testing -project Ensydo.xcodeproj -scheme Ensydo -configuration Debug \
  -destination "id=$sim" -derivedDataPath build/dd -showBuildTimingSummary \
  CODE_SIGN_IDENTITY=- COMPILER_INDEX_STORE_ENABLE=NO >build/build.log 2>&1 || {
  grep -E "error:|warning: unre|BUILD|failed|Stack dump|While (evaluating|emitting|type-checking)" build/build.log | sort -u | head -80 || true
  tail -40 build/build.log
  exit 1
}
grep -E "warning:" build/build.log | sort -u | head -40 || true
tail -15 build/build.log
scripts/privacy.sh
