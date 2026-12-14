#!/usr/bin/env bash
# dev/build-cached.sh: `pnpm build` (apps/web/build, apps/server/dist), but only when its sources
# changed since those were built. The local e2e webServer runs it (apps/web/playwright.config.ts):
# without it, every spec run would rebuild the whole app (a heavy step, dev/heavy), also
# when nothing had changed (mTZYarbv).
#
# The hash covers every file git sees (tracked and untracked, not ignored, as they are in the
# working tree) of what goes into the build (dev/build-sources.sh: not the tests, so fixing a spec
# doesn't rebuild) and the env the build reads. Not the commit: a commit of the same files is the same build (only the version
# shown in Settings stays the older short hash). BUILD_FORCE=1 builds anyway; BUILD_CHECK=1 only
# says whether it would (exit 0: up to date, 1: it would build).
set -euo pipefail
cd "$(dirname "$0")/.."
. dev/build-sources.sh
hash=$(
  {
    git ls-files -z -co --exclude-standard -- "${BUILD_SOURCES[@]}" | sort -zu | xargs -0 sha1sum 2>&1 || true
    printf 'VERSION=%s WEB_TAG=%s KIT_APP_DIR=%s SOURCEMAP=%s\n' "${VERSION:-}" "${WEB_TAG:-}" "${KIT_APP_DIR:-}" "${SOURCEMAP:-}"
    # The Rust kernel's build (apps/web/vite.config.ts ENSYDO_CORE): its WASM and shim too.
    if [ -n "${ENSYDO_CORE:-}" ]; then
      printf 'ENSYDO_CORE=%s\n' "$ENSYDO_CORE"
      sha1sum crates/target/shim-pkg/ensydo_wasm_bg.wasm crates/ensydo-wasm/shim/*.ts 2>&1 || true
    fi
  } | sha1sum | cut -c1-40
)
# WEB_OUT (a build somewhere else, relative to apps/web) isn't tracked: it always builds.
[ -n "${WEB_OUT:-}" ] && exec pnpm build
web=apps/web/build/.source-hash
server=apps/server/dist/.source-hash
if [ -z "${BUILD_FORCE:-}" ] && [ "$(cat "$web" 2>/dev/null)" = "$hash" ] && [ "$(cat "$server" 2>/dev/null)" = "$hash" ]; then
  echo "build-cached: build/ and dist/ are up to date (sources $hash), not building"
  exit 0
fi
echo "build-cached: sources changed (or no build yet), building"
[ -n "${BUILD_CHECK:-}" ] && exit 1
pnpm build
echo "$hash" > "$web"
echo "$hash" > "$server"
