#!/usr/bin/env bash
# rustfmt over every .rs file of the workspace (crates/docs/wasm-shim.md, "Module lists"). `cargo fmt`
# only reaches the modules a `mod` line names, and ensydo-wasm's generated bindings list is
# `include!`d, which it doesn't follow. `fmt.sh` formats, `fmt.sh --check` reports; a directory
# argument formats another workspace (guardrails.sh's canary).
set -euo pipefail
check=()
if [ "${1:-}" = --check ]; then
  check=(--check)
  shift
fi
cd "${1:-$(dirname "$0")/..}"
# `${check[@]+…}`: macOS's bash 3.2 calls an empty array unbound; `-r`: no files, no rustfmt.
find . -name '*.rs' -not -path './target/*' -print0 |
  xargs -0 -r rustfmt ${check[@]+"${check[@]}"} --edition 2024
