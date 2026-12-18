#!/usr/bin/env bash
# The API for `pnpm dev` and `pnpm preview`: the Rust server (crates/ensydo-server) with dev's
# defaults (crates/ensydo-server/.env.development, then .env next to it; a variable already set in
# the environment wins), on the dev database. Vite (apps/web) proxies /api to it.
#   dev/api.sh                 the server alone
#   dev/api.sh <command>…      the server in the background while <command> runs (pnpm dev)
set -euo pipefail
dir=$(cd "$(dirname "$0")/../crates/ensydo-server" && pwd)
for f in "$dir/.env" "$dir/.env.development"; do
  [ -f "$f" ] || continue
  while IFS= read -r line; do
    [[ $line =~ ^([A-Z_][A-Z0-9_]*)=(.*)$ ]] || continue
    # The first file to set a variable wins (.env before .env.development), the environment first.
    [ -n "${!BASH_REMATCH[1]+x}" ] || export "${BASH_REMATCH[1]}=${BASH_REMATCH[2]}"
  done <"$f"
done
run=(cargo run --manifest-path "$dir/../Cargo.toml" -p ensydo-server)
[ $# -gt 0 ] || exec "${run[@]}"
"${run[@]}" &
api=$!
trap 'kill $api 2>/dev/null' EXIT INT TERM
"$@"
