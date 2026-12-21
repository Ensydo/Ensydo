#!/usr/bin/env bash
# dev/build-sources.sh: the files `pnpm build` (apps/web/build) reads, as git pathspecs: the
# app's packages, the lockfile and patches, the workspace package.json files the install and
# Settings › About's licenses (apps/web/dev/licenses.ts) read, dev/heavy, which apps/web's build
# runs, and dev/precompress.ts, which the image runs on the build; not the tests (e2e specs,
# Playwright configs, unit tests).
# Sourced by dev/build-cached.sh (its hash). Run on its own, it prints the newest commit of HEAD
# that changed one of them, which CI passes as the build's VERSION (ci.yml `image`): a commit
# that changed none of them builds the same layers again, which come from the registry cache.
# The Dockerfile's build stage (`AS build`) copies the same files; the WASM it also takes comes
# from the Rust stages, which copy crates/ whole (layer-cached on its contents).
# Its COPY lines before `pnpm build` are these;
# packages/release src/build-sources.test.ts holds the two to each other.
BUILD_SOURCES=(
  apps/web packages/core packages/client crates/ensydo-wasm/shim
  packages/kernel/package.json apps/android/package.json apps/android/licenses.json apps/cli/package.json
  apps/extension/package.json
  package.json pnpm-lock.yaml pnpm-workspace.yaml patches tsconfig.base.json dev/heavy
  dev/precompress.ts ':!apps/web/e2e*' ':!apps/web/playwright*.config.ts' ':!*.test.ts'
)
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  cd "$(dirname "$0")/.."
  git log -1 --format=%H HEAD -- "${BUILD_SOURCES[@]}"
fi
