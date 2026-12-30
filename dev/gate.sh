#!/usr/bin/env bash
# dev/gate.sh <container> <name> [-e VAR=value]... -- <playwright test args>
#
# A gate's Playwright run in its stack's test container (ci.yml's and release.yml's e2e shards,
# motion and screenshots): the full run, then the tests that failed in it again alone (1 worker;
# without --shard, so a shard reruns its own failures). The verdict is packages/release `gate`'s:
# red only for tests that fail alone too and aren't in the quarantine (apps/web/e2e/quarantine.json,
# 3fbVewqM); the rest counts as flaky. LIMIT (min) bounds both runs together: a hung run ends as rc
# 124. What the first run left (error contexts, traces) is kept in <results>/first-run: the rerun
# empties Playwright's folder, and a flaky test's only evidence went with it (AGvzrtMO).
# Logs: <name>.log, <name>-rerun.log. Writes rc, flaky and quarantined to $GITHUB_OUTPUT and exits
# with rc.
# SHARD_TIMINGS=<file> (ci.yml): a --shard=n/m runs shard n of the tests packed by their measured
# durations (packages/release src/shards.ts) instead of Playwright's split by count; the file
# missing, by count.
set -u
c=$1 name=$2
shift 2
envs=()
while [ "$1" != -- ]; do envs+=("$1"); shift; done
shift
args=("$@") again=() shard=
for a in "$@"; do case $a in --shard=*) shard=${a#--shard=} ;; *) again+=("$a") ;; esac; done
left() { echo $((LIMIT * 60 - SECONDS > 60 ? LIMIT * 60 - SECONDS : 60))s; }

if [ -n "$shard" ] && [ -f "${SHARD_TIMINGS:-}" ]; then
  docker cp "$SHARD_TIMINGS" "$c:/tmp/shard-timings.json" >/dev/null
  # Every shard packs the same list the same way; one that can't is red, not a gap in the suite.
  docker exec "${envs[@]}" "$c" node /repo/packages/release/src/cli.ts shard-list "${shard%/*}" "${shard#*/}" \
    /tmp/shard-timings.json "/tmp/$name-tests.txt" -- "${again[@]}" || exit 1
  again+=(--test-list "/tmp/$name-tests.txt")
  args=("${again[@]}" --pass-with-no-tests)
fi

timeout "$(left)" docker exec "${envs[@]}" "$c" pnpm exec playwright test "${args[@]}" 2>&1 | tee "$name.log"
rc=${PIPESTATUS[0]}
rerun=
if [ "$rc" -ne 0 ] && [ "$rc" -ne 124 ]; then
  docker exec "$c" sh -c 'rm -rf .first-run; mkdir .first-run
    for d in test-results motion-results; do [ ! -d "$d" ] || cp -a "$d" .first-run/; done'
  echo "::group::Failed ones again, alone"
  timeout "$(left)" docker exec "${envs[@]}" -e E2E_WORKERS=1 -e MOTION_WORKERS=1 "$c" \
    pnpm exec playwright test "${again[@]}" --last-failed 2>&1 | tee "$name-rerun.log"
  rc=${PIPESTATUS[0]}
  echo "::endgroup::"
  docker exec "$c" sh -c 'cd .first-run && for d in *; do
    [ ! -d "$d" ] || { mkdir -p "../$d"; rm -rf "../$d/first-run"; mv "$d" "../$d/first-run"; }; done'
  rerun=/tmp/$name-rerun.log
  docker cp "$name-rerun.log" "$c:$rerun" >/dev/null
fi

docker cp "$name.log" "$c:/tmp/$name.log" >/dev/null
docker exec "$c" node /repo/packages/release/src/cli.ts gate "$rc" "/tmp/$name.log" $rerun | tee "$name-gate.log"
# The verdict; if the gate itself didn't run, the last run's exit stands.
v=$(sed -n 's/^rc=//p' "$name-gate.log")
[ -n "$v" ] && rc=$v
flaky=$(sed -n 's/^flaky=//p' "$name-gate.log")
quarantined=$(sed -n 's/^quarantined=//p' "$name-gate.log")
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  printf 'rc=%s\nflaky=%s\nquarantined=%s\n' "$rc" "${flaky:-0}" "${quarantined:-0}" >> "$GITHUB_OUTPUT"
fi
exit "$rc"
