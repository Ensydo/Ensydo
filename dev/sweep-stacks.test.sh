#!/bin/sh
# Checks dev/sweep-stacks.sh on this Docker with fixtures of its own (names with a random id, and
# the sweep's patterns narrowed to that id, so nothing else on the host is touched):
#   dev/sweep-stacks.test.sh
# Ages can't be faked, so "stale" is tested with the thresholds at 0.
set -u
here=$(cd "$(dirname "$0")" && pwd)
id=$(od -An -N4 -tu4 /dev/urandom | tr -d ' ')
img=alpine:3.22
dead=ensydo-e2e-$id                # a killed job's project: running container + its network
mine=ensydo-test-sweep$id          # a project the sweep must leave alone (not a CI job's name)
devc=ensydo-devcheck-$id-after     # a killed dev check's project: its own threshold
lone=ensydo-motion-$id-1_default   # a network a dead job left without containers
used=ensydo-site-${id}_default     # a matching network a non-CI container still uses
fail=0

cleanup() {
  docker rm -f "$dead-c" "$mine-c" "$devc-c" "user-$id" >/dev/null 2>&1
  for n in "${dead}_default" "${mine}_default" "${devc}_default" "$lone" "$used"; do docker network rm "$n" >/dev/null 2>&1; done
  true
}
trap cleanup EXIT INT TERM

for p in "$dead" "$mine" "$devc"; do
  docker network create --label "com.docker.compose.project=$p" "${p}_default" >/dev/null
  docker run -d --name "$p-c" --label "com.docker.compose.project=$p" --network "${p}_default" "$img" sleep 600 >/dev/null
done
docker network create "$lone" >/dev/null
docker network create "$used" >/dev/null
docker run -d --name "user-$id" --network "$used" "$img" sleep 600 >/dev/null

sweep() {
  SWEEP_PROJECTS="^(ensydo-e2e-$id|ensydo-devcheck-$id-after|ensydo-test-sweep$id-never)\$" \
    SWEEP_NETWORKS="^(ensydo-e2e-${id}_default|ensydo-motion-$id-1_default|ensydo-site-${id}_default|${mine}_default-never)\$" \
    "$here/sweep-stacks.sh"
}
has_c() { [ -n "$(docker ps -aq --filter "name=^$1\$")" ]; }
has_n() { docker network inspect "$1" >/dev/null 2>&1; }
expect() { # <what> <true|false> <command…>
  what=$1 want=$2
  shift 2
  if "$@"; then got=true; else got=false; fi
  if [ "$got" = "$want" ]; then echo "ok   $what"; else echo "FAIL $what (expected $want)"; fail=1; fi
}

echo "--- fresh (default thresholds): nothing goes"
sweep
expect "fresh dead-job container stays" true has_c "$dead-c"
expect "fresh unused network stays" true has_n "$lone"

echo "--- dev check's threshold is its own"
SWEEP_DEVCHECK_HOURS=1 sweep
expect "fresh dev check container stays at SWEEP_DEVCHECK_HOURS=1" true has_c "$devc-c"
SWEEP_STALE_HOURS=1 SWEEP_DEVCHECK_HOURS=0 sweep
expect "dev check container removed at SWEEP_DEVCHECK_HOURS=0" false has_c "$devc-c"
expect "other CI container stays at SWEEP_STALE_HOURS=1" true has_c "$dead-c"

echo "--- stale (thresholds 0)"
SWEEP_STALE_HOURS=0 SWEEP_NET_MINUTES=0 sweep
expect "dead job's container removed" false has_c "$dead-c"
expect "dead job's network removed" false has_n "${dead}_default"
expect "leftover unused network removed" false has_n "$lone"
expect "network a running container uses stays" true has_n "$used"
expect "other project's container stays" true has_c "$mine-c"
expect "other project's network stays" true has_n "${mine}_default"

echo "--- default patterns don't match agents' or prod stacks"
re=$(sed -n "s/^PROJECTS=\${SWEEP_PROJECTS:-'\(.*\)'}\$/\1/p" "$here/sweep-stacks.sh")
[ -n "$re" ] || { echo "FAIL can't read PROJECTS from sweep-stacks.sh"; exit 1; }
for p in ensydo ensydo-dev ensydo-site ensydo-test-backup ensydo-test-mytopic ensydo-e2e ensydo-devcheck-x; do
  expect "default pattern skips $p" false sh -c "echo '$p' | grep -qE \"\$1\"" _ "$re"
done
for p in ensydo-e2e-5752 ensydo-e2e-main-5752-2 ensydo-motion-5750-3 ensydo-devcheck-5800-after ensydo-test-backup-gate-tmpk0ktgg2 ensydo-selfhost-tmpab12; do
  expect "default pattern takes $p" true sh -c "echo '$p' | grep -qE \"\$1\"" _ "$re"
done
[ "$fail" = 0 ] && echo "PASS" || echo "FAILED"
exit "$fail"
