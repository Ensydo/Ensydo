#!/usr/bin/env bash
# Builds the drawing editor's page, the web's own (apps/web/dev/drawing-page.vite.config.ts), into
# apps/ios/build/drawing-page, from where build.sh takes it into the app. Needs no Mac, but the
# web's packages: pnpm install --filter @ensydo/web
# Beside it, in diagram/, the page that draws notes' diagrams: Android's, with the web's Mermaid.
set -euo pipefail
cd "$(dirname "$0")/.."
to=$PWD/build/drawing-page
cd ../web
DRAWING_LICENSES=1 node node_modules/vite/bin/vite.js build \
  --config dev/drawing-page.vite.config.ts --outDir "$to" --logLevel warn
[ -s "$to/license.json" ] || { echo "the drawing page has no list of licenses" >&2; exit 1; }
mkdir -p "$to/diagram"
cp ../android/native/app/src/main/assets/diagram/{index.html,diagram.js} \
  node_modules/mermaid/dist/mermaid.min.js "$to/diagram/"
