#!/usr/bin/env bash
# The WASM size budget (rust.yml `wasm`, crates/docs/guardrails.md, "Size"): builds each probe for
# wasm32-unknown-unknown in release and fails when one is over its budget in wasm-budget.txt
# (`<probe> <max gzipped bytes>`). Prints raw and gzipped sizes, and to $GITHUB_STEP_SUMMARY in CI.
# BUDGET_FILE overrides the budget file (the guardrail canary uses one that's too small).
set -euo pipefail
cd "$(dirname "$0")/.."
budgets=${BUDGET_FILE:-wasm-budget.txt}
target=wasm32-unknown-unknown
# Where cargo builds (CARGO_TARGET_DIR may move it).
dir=$(cargo metadata --format-version 1 --no-deps | sed -E 's/.*"target_directory":"([^"]*)".*/\1/')
fail=0
table='| probe | raw | gzip | budget (gzip) |\n|---|---:|---:|---:|\n'
while read -r probe budget; do
  [[ -z "$probe" || "$probe" == \#* ]] && continue
  crate=${probe%%/*}
  example=${probe#*/}
  cargo --config ensydo-wasm/shim/size.toml build --quiet --release --target "$target" -p "$crate" --example "$example"
  file="$dir/$target/release/examples/$example.wasm"
  raw=$(wc -c <"$file")
  gz=$(gzip -9 -c "$file" | wc -c)
  echo "$probe: $raw bytes, $gz gzipped (budget $budget gzipped)"
  table+="| $probe | $raw | $gz | $budget |\n"
  if ((gz > budget)); then
    echo "::error::$probe is $gz bytes gzipped, over its budget of $budget (crates/wasm-budget.txt)"
    fail=1
  fi
done <"$budgets"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  printf '### WASM size\n\n%b' "$table" >>"$GITHUB_STEP_SUMMARY"
fi
exit "$fail"
