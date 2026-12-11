#!/usr/bin/env bash
# dev/gate.sh <container> <name> [-e VAR=value]... -- <playwright test args>
#
# A release gate's Playwright run in its stack's test container (e2e.yaml, motion.yaml's shards,
# visual.yaml's screenshots): the full run, then the tests that failed in it again alone (1 worker;
# without --shard, so a shard reruns its own failures). The verdict is packages/release `gate`'s:
# red only for tests that fail alone too and aren't in the quarantine (apps/web/e2e/quarantine.json,
# 3fbVewqM); the rest counts as flaky. LIMIT (min) bounds both runs together: a hung run ends as rc
# 124. Logs: <name>.log, <name>-rerun.log. Writes rc, flaky and quarantined to $GITHUB_OUTPUT and
# exits with rc.
set -u
c=$1 name=$2
shift 2
envs=()
while [ "$1" != -- ]; do envs+=("$1"); shift; done
shift
args=("$@") again=()
for a in "$@"; do case $a in --shard=*) ;; *) again+=("$a") ;; esac; done
left() { echo $((LIMIT * 60 - SECONDS > 60 ? LIMIT * 60 - SECONDS : 60))s; }

timeout "$(left)" docker exec "${envs[@]}" "$c" pnpm exec playwright test "${args[@]}" 2>&1 | tee "$name.log"
rc=${PIPESTATUS[0]}
rerun=
if [ "$rc" -ne 0 ] && [ "$rc" -ne 124 ]; then
  echo "::group::Failed ones again, alone"
  timeout "$(left)" docker exec "${envs[@]}" -e E2E_WORKERS=1 -e MOTION_WORKERS=1 "$c" \
    pnpm exec playwright test "${again[@]}" --last-failed 2>&1 | tee "$name-rerun.log"
  rc=${PIPESTATUS[0]}
  echo "::endgroup::"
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
