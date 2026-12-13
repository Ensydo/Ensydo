#!/usr/bin/env bash
# packages/core's tests against the Rust kernel (crates/AGENTS.md, "The WASM shim"): builds the
# WASM, then runs vitest with the shim's config. Arguments go to vitest: test files to run
# (`sync/engine`), `-t <name>`, a reporter.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
"$here/build.sh"
# From packages/core, as its own tests run (some read files relative to it).
cd "$here/../../../packages/core"
exec pnpm exec vitest run --config "$here/core.config.ts" "$@"
