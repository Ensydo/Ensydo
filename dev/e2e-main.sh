#!/usr/bin/env bash
# dev/e2e-main.sh <command> …: the Docker side of e2e on main's newest commit (2DL2SJql,
# .gitea/workflows/e2e-main.yaml; packages/release src/main-e2e.ts runs these and decides):
#   host-wait               waits while an Android emulator runs on this runner's host (visual's
#                           or a dev check's): the suite never runs beside one (Y5DYz1ES: 1.4-2.8x
#                           slower, 12 flaky); WAIT_MIN (40) min at most, then exit 7. suite and
#                           probe do it first.
#   e2e-wait                the other way round, for an emulator about to boot (dev/dev-check.sh):
#                           waits while an e2e suite runs on this host, WAIT_MIN (30) min at most
#                           (or until the file STOP_FILE exists)
#   workers                 Playwright workers this host has room for (e2e.yaml's `auto`)
#   suite <sha>             the whole suite on ensydo:sha-<sha> with this checkout's tests, the way
#                           the e2e gate runs it (dev/gate.sh: the full run, the failed ones again
#                           alone): full.log, full-rerun.log, full-gate.log, results/full/
#   probe <label> <sha> <spec,…>
#                           those specs on ensydo:sha-<sha> with that commit's own tests (checked out
#                           into src-<label>/), the same way: probe-<label>.log, …-rerun.log
#   down                    removes this run's stacks, containers and test images
# Exits: 0 green, 1 red (the logs say which), 3 no image, 4 the stack didn't come up, 5 none of the
# specs is in that commit, 6 a container ran out of memory, 7 an emulator kept the host busy, 124
# over LIMIT.
# Image tags of this run's own (ensydo-e2e-main-runner:<run>…), never ensydo-e2e-runner: a release's e2e
# job on the same host builds and runs that one.
# Env: RUN_ID, TOKEN (to fetch commits), LIMIT (min per suite or probe), GITHUB_SERVER_URL,
# GITHUB_REPOSITORY.
set -uo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
# The job's CPU share, for the stack's containers (dev/compose.e2e.yaml) and the workers.
JOB_CPUS=${JOB_CPUS:-$("$here/dev/job-cpus.sh")}
APP_CPUS=${APP_CPUS:-$(((JOB_CPUS + 1) / 2))}
SIDE_CPUS=${SIDE_CPUS:-1}
export JOB_CPUS APP_CPUS SIDE_CPUS
# The app's image in the forge's registry (host/owner/repo, lower case): from CI's
# GITHUB_SERVER_URL and GITHUB_REPOSITORY, else from the checkout's origin; REGISTRY overrides it.
if [ -n "${GITHUB_SERVER_URL:-}" ] && [ -n "${GITHUB_REPOSITORY:-}" ]; then
  repo_url=${GITHUB_SERVER_URL%/}/$GITHUB_REPOSITORY
else
  repo_url=$(git -C "$here" remote get-url origin)
fi
REGISTRY=${REGISTRY:-$(sed -E 's#^https?://([^@/]*@)?##; s#\.git$##' <<< "$repo_url" | tr A-Z a-z)}
C=e2e-${RUN_ID:-0}

# The containers of an Android emulator on this host: visual's android (ensydo-e2e-android) and a
# dev check's (ensydo-devcheck-android:<run>-<label>).
emulators() {
  docker ps --format '{{.Image}} {{.Names}}' | awk '$1 ~ /^ensydo-(e2e|devcheck)-android([:@]|$)/ { print $2 }'
}

# An e2e suite on this host: a gate's job or test container (e2e.yaml, this workflow: e2e-<run>,
# the name visual.yaml's "Wait for e2e on this host" looks for) or a dev check's Playwright one.
suites() {
  docker ps --format '{{.Names}}' | { grep -E -- '-WORKFLOW-E2E-JOB-e2e-|^e2e-[0-9]+$|^ensydo-devcheck-[0-9]+-[a-z]+-pw$' || true; }
}

host_wait() {
  local max=${WAIT_MIN:-40} t0=$SECONDS e
  e=$(emulators | xargs)
  [ -z "$e" ] && { echo "no Android emulator on this host"; return 0; }
  echo "an Android emulator runs on this host ($e): the suite starts after it"
  while [ -n "$(emulators)" ]; do
    [ $((SECONDS - t0)) -ge $((max * 60)) ] && { echo "the emulator still runs after $max min"; return 7; }
    sleep 15
  done
  echo "the emulator is gone after $(((SECONDS - t0) / 60)) min"
}

e2e_wait() {
  local max=${WAIT_MIN:-30} t0=$SECONDS s
  s=$(suites | xargs)
  [ -z "$s" ] && { echo "no e2e suite on this host"; return 0; }
  echo "an e2e suite runs on this host ($s): the emulator starts after it"
  while [ -n "$(suites)" ]; do
    # A dev check's preempted marker (dev-check.sh): a release stopped it meanwhile.
    [ -n "${STOP_FILE:-}" ] && [ -f "$STOP_FILE" ] && { echo "stopped waiting: $STOP_FILE is there"; return 0; }
    [ $((SECONDS - t0)) -ge $((max * 60)) ] && { echo "::warning::an e2e suite still runs on this host after $max min: starting beside it"; return 0; }
    sleep 15
  done
  echo "the e2e suite is done after $(((SECONDS - t0) / 60)) min"
}

# One worker per 750 MiB left after 2 GiB for the stack and one per CPU of the job's share
# (JOB_CPUS), 3-8; an emulator on the host keeps 7 GiB (e2e.yaml, Workers). On a runner without a
# CPU quota, one per core that's free instead (sampled for 5 s; /proc is the host's), and the
# emulator keeps 4 cores.
workers() {
  local avail t1 i1 t2 i2 busy emulator=0 kept=0 w free
  avail=$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo)
  [ -n "$(emulators)" ] && { emulator=4; kept=7168; }
  w=$(( (avail - 2048 - kept) / 750 ))
  if [ "$JOB_CPUS" -lt "$(nproc)" ]; then
    free=$JOB_CPUS
  else
    cpu() { awk '/^cpu / { print $2 + $3 + $4 + $5 + $6 + $7 + $8 + $9, $5 + $6 }' /proc/stat; }
    read -r t1 i1 <<< "$(cpu)"
    sleep 5
    read -r t2 i2 <<< "$(cpu)"
    busy=$(( ((t2 - t1) - (i2 - i1)) * $(nproc) / (t2 - t1) ))
    free=$(( $(nproc) - busy - emulator ))
  fi
  [ "$free" -lt 3 ] && free=3
  [ "$w" -gt "$free" ] && w=$free
  [ "$w" -gt 8 ] && w=8
  [ "$w" -lt 3 ] && w=3
  if [ "$JOB_CPUS" -lt "$(nproc)" ]; then
    echo "a share of $JOB_CPUS CPUs of $(nproc), $kept MiB kept for an emulator, $avail MiB available: $w workers" >&2
  else
    echo "no CPU share: $(nproc) cores, $busy busy, $emulator kept for an emulator, $avail MiB available: $w workers" >&2
  fi
  echo "$w"
}

# The stack of a project: compose with this run's image tags and the job's CPU caps (an override
# next to the commit's own compose file, so a probe of an older commit gets the caps too).
stack() {
  local P=$1 src=$2 app=$3 runner=$4
  shift 4
  cat > "$PWD/override-$P.yaml" <<EOF
services:
  db: { cpus: $APP_CPUS }
  ensydo: { image: $app, cpus: $APP_CPUS }
  ensydo-billing: { image: $app, cpus: $SIDE_CPUS }
  ensydo-invite: { image: $app, cpus: $SIDE_CPUS }
  mock: { image: $runner, cpus: $SIDE_CPUS }
  e2e: { image: $runner, cpus: $JOB_CPUS }
EOF
  docker compose -p "$P" -f "$src/dev/compose.e2e.yaml" -f "$PWD/override-$P.yaml" "$@"
}

# Removes a project's containers and networks (no compose file needed), and the test container.
down_project() {
  local P=$1
  docker rm -f "$C" >/dev/null 2>&1
  docker ps -aq --filter "label=com.docker.compose.project=$P" | xargs -r docker rm -f -v >/dev/null 2>&1
  docker network ls -q --filter "label=com.docker.compose.project=$P" | xargs -r docker network rm >/dev/null 2>&1
  rm -f "$PWD/override-$P.yaml"
  true
}

# A container of the project the OOM killer stopped: the run's red says nothing about the app then.
oom() {
  docker ps -aq --filter "label=com.docker.compose.project=$1" |
    xargs -r docker inspect -f '{{ if .State.OOMKilled }}{{ .Name }}{{ end }}' | sed 's|^/||' | xargs
}

# Starts the project's stack and its test container $C; 4 if it doesn't come up.
up() {
  local P=$1 src=$2 app=$3 runner=$4
  "$here/dev/sweep-stacks.sh" # what killed jobs left on this host's Docker (uNoqkNW9)
  docker rm -f "$C" >/dev/null 2>&1
  if ! stack "$P" "$src" "$app" "$runner" pull -q ensydo ||
    ! stack "$P" "$src" "$app" "$runner" build -q mock ||
    ! stack "$P" "$src" "$app" "$runner" run -d --name "$C" e2e sleep infinity >/dev/null; then
    "$here/dev/stack-logs.sh" docker compose -p "$P" -f "$src/dev/compose.e2e.yaml" -f "$PWD/override-$P.yaml"
    return 4
  fi
}

# A Playwright gate run in $C (dev/gate.sh: full, then the failed ones alone), its exit or 6 (OOM).
gate() {
  local P=$1 name=$2 w=$3 rc o
  shift 3
  GITHUB_OUTPUT='' LIMIT=${LIMIT:-45} "$here/dev/gate.sh" "$C" "$name" -e "E2E_WORKERS=$w" -- "$@"
  rc=$?
  if [ "$rc" -ne 0 ]; then
    o=$(oom "$P")
    [ -n "$o" ] && { echo "::error::Out of memory, OOM-killed: $o"; free -m | sed -n 2p; return 6; }
  fi
  return "$rc"
}

suite() {
  local sha=$1 app=$REGISTRY:sha-$1 runner=ensydo-e2e-main-runner:$RUN_ID P=ensydo-e2e-main-$RUN_ID w rc i
  for i in $(seq 60); do
    docker buildx imagetools inspect "$app" >/dev/null 2>&1 && break
    [ "$i" = 60 ] && { echo "no image $app after 30 min: did CI's image job run for this commit?"; return 3; }
    echo "waiting for $app ($i/60)"
    sleep 30
  done
  host_wait || return 7
  w=$(workers)
  free -g | sed -n 2p
  up "$P" "$PWD" "$app" "$runner" || return 4
  gate "$P" full "$w"
  rc=$?
  mkdir -p results
  docker cp "$C:/repo/apps/web/test-results" results/full >/dev/null 2>&1
  down_project "$P"
  return "$rc"
}

probe() {
  local label=$1 sha=$2 specs=$3 src=$PWD/src-$1 app=$REGISTRY:sha-$2
  local runner=ensydo-e2e-main-runner:$RUN_ID-$1 P=ensydo-e2e-main-$RUN_ID-$1 w rc s have=() all=() auth i
  docker buildx imagetools inspect "$app" >/dev/null 2>&1 || { echo "no image $app"; return 3; }
  rm -rf "$src" && mkdir -p "$src" || return 4
  auth="http.extraHeader=Authorization: basic $(printf 'x-access-token:%s' "$TOKEN" | base64 -w0)"
  (
    cd "$src" && git init -q && git remote add origin "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY.git" &&
      for i in 1 2 3; do git -c "$auth" fetch -q --depth=1 origin "$sha" && break; [ "$i" = 3 ] && exit 1; sleep 5; done &&
      git checkout -qf --detach FETCH_HEAD && git log -1 --format="$label: checked out %H %s"
  ) || return 4
  IFS=, read -ra all <<< "$specs"
  for s in "${all[@]}"; do [ -f "$src/apps/web/$s" ] && have+=("$s"); done
  [ ${#have[@]} -eq 0 ] && { echo "$label: none of $specs is in ${sha:0:8}"; rm -rf "$src"; return 5; }
  host_wait || { rm -rf "$src"; return 7; }
  w=$(workers)
  up "$P" "$src" "$app" "$runner" || { rm -rf "$src"; return 4; }
  gate "$P" "probe-$label" "$w" "${have[@]}"
  rc=$?
  down_project "$P"
  docker rmi -f "$runner" >/dev/null 2>&1
  rm -rf "$src"
  return "$rc"
}

down() {
  local p
  docker rm -f "$C" >/dev/null 2>&1
  for p in $(docker ps -a --format '{{.Label "com.docker.compose.project"}}' | sort -u | grep -E "^ensydo-e2e-main-$RUN_ID(-|$)"); do
    down_project "$p"
  done
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^ensydo-e2e-main-runner:$RUN_ID(-|$)" | xargs -r docker rmi -f >/dev/null 2>&1
  true
}

cmd=${1:-}
shift || true
case $cmd in
  host-wait) host_wait ;;
  e2e-wait) e2e_wait ;;
  workers) workers ;;
  suite) suite "$@" ;;
  probe) probe "$@" ;;
  down) down ;;
  *) sed -n '2,/^set -uo/p' "$0" | sed '$d'; exit 2 ;;
esac
