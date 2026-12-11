#!/usr/bin/env bash
# dev/dev-check.sh <label> <sha> <job> <checks> <repeat_each>
#
# One ref's part of a dev check (.gitea/workflows/dev-check.yaml, started by dev/remote-check): a
# worker's long verification runs on a Gitea runner instead of the dev box (mTZYarbv). Checks out
# <sha> into src-<label>/, builds its app image and its test image under tags of this run's own
# (never ensydo-e2e-runner or ensydo:e2e, which a release job on the same host may be using), and runs
# each of <checks> (space-separated) that belongs to <job> (`main`: all but android; `android`;
# `shard`: only e2e and e2e:<specs>, for the other shards of a sharded e2e, dAu45wOb):
#   check                    pnpm check
#   unit                     pnpm test:coverage (the coverage floors too), with a Postgres
#   e2e[:<spec>,<spec>…]     Playwright e2e specs (all of them without a list) on the image
#   e2e-coverage[:<spec>,…]  the same with Chromium's coverage recorded (apps/web/e2e/coverage.ts)
#                            on an image with source maps; the raw files go to the artifact
#                            (e2e-coverage-raw/), apps/web/dev/coverage-report.ts reads them
#   motion[:<spec>,…]        motion:check (playwright.motion.config.ts) on the image
#   android                  dev/android-smoke.sh in the emulator (job `android`, runner `emulator`)
#   android-unit             the native code's Robolectric tests (apps/android/scripts/unit-tests.sh)
#                            in apps/android's image; Gradle's and pnpm's caches in this runner's
#                            volumes ensydo-devcheck-{gradle,m2,pnpm}
#   desktop-e2e              the desktop app's Playwright tests (apps/desktop/e2e, Electron) on its
#                            build, in the test image (it has Electron's GTK libs); Electron's
#                            download in this runner's volume ensydo-devcheck-electron (EoSCLRu6)
# E2E_SHARD=<k>/<n> (n > 1) runs only Playwright's shard k of the e2e check (`--shard`); each of
# its result lines carries `"shard": "k/n"`, and dev/remote-check adds the shards' lines up into one
# `e2e` result (src/dev-check.ts mergeShards). The `shard` job's names have -s<k> after the run
# id, so no name of one job is a prefix of the other's (cleanup removes containers by name prefix,
# and one host's Docker can run both).
# FAIL_FAST=1 (dev/land's own checks, 8uF9nDYe): once `check` or `unit` is red, the Playwright
# checks stop (their container is removed) and end as `stopped`: a check-red landing is red in a
# few minutes instead of after its whole e2e. The `shard` job reads the main job's log for it.
# <repeat_each> > 1 runs the Playwright checks with --repeat-each and --retries=0, so every repeat
# counts: a test that failed in some is `flaky` with its count, one that failed in all is red.
#
# It writes no gate status (a pending e2e/visual on a release's commit stopped 0.586.0, run
# 4114), only `dev-check` (success, once check and unit are green: dev/dev-check-status.sh, which
# CI's check carries over); the results are `DEVCHECK-RESULT {json}` lines in the log (remote-check reads them), the
# job summary, and files in results/<label>/ (the run's artifact).
#
# Release gates come first: a watcher asks Gitea every 20 s whether a release (release.yaml, or
# e2e.yaml / visual.yaml on their own) is queued or running. If one is, it stops this run's
# containers and builds, the check ends as `preempted`, and remote-check starts it again once the
# release is through. It also refuses a <sha> a release is on.
# Env: TOKEN (the job's token), API (…/api/v1/repos/<owner>/<repo>), RUN_ID, PREEMPT_ON (tests).
set -uo pipefail
label=$1 sha=$2 job=$3 checks=$4 repeat=${5:-1}
here=$(cd "$(dirname "$0")/.." && pwd)
. "$here/dev/whole-suite.sh"
# The app's image in the forge's registry (host/owner/repo, lower case), for its build cache: from
# CI's GITHUB_SERVER_URL and GITHUB_REPOSITORY, else from the checkout's origin; IMAGE overrides it.
if [ -n "${GITHUB_SERVER_URL:-}" ] && [ -n "${GITHUB_REPOSITORY:-}" ]; then
  repo_url=${GITHUB_SERVER_URL%/}/$GITHUB_REPOSITORY
else
  repo_url=$(git -C "$here" remote get-url origin)
fi
IMAGE=${IMAGE:-$(sed -E 's#^https?://([^@/]*@)?##; s#\.git$##' <<< "$repo_url" | tr A-Z a-z)}
# The job's CPU share (dev/job-cpus.sh): each container the ref's compose file starts is capped at
# it (override(); the app and database at half, the side servers at 1), and the Playwright workers
# are counted from it. check, unit and e2e run side by side in the main job, so together they can
# take up to ~3 shares in bursts.
JOB_CPUS=${JOB_CPUS:-$("$here/dev/job-cpus.sh")}
APP_CPUS=${APP_CPUS:-$(((JOB_CPUS + 1) / 2))}
SIDE_CPUS=${SIDE_CPUS:-1}
export JOB_CPUS APP_CPUS SIDE_CPUS
out=$PWD/results/$label
mkdir -p "$out"
shard=${E2E_SHARD:-}
[[ $shard =~ ^[1-9]/[1-9]$ ]] && [ "${shard#*/}" != 1 ] || shard=''
sfx=''
[ "$job" = shard ] && sfx=-s${shard%%/*}
P=ensydo-devcheck-$RUN_ID$sfx-$label
APP=ensydo-devcheck:$RUN_ID$sfx-$label
RUNNER=ensydo-devcheck-runner:$RUN_ID$sfx-$label
EMU=ensydo-devcheck-emu:$RUN_ID
ANDROID=ensydo-devcheck-android:$RUN_ID$sfx-$label
AUNIT=ensydo-devcheck-aunit:$RUN_ID$sfx-$label
PRE=$PWD/preempted
STOPPED=$PWD/stopped-$label
rm -f "$STOPPED"
src=$PWD/src-$label

api() { curl -fsS --retry 5 --retry-all-errors --retry-delay 5 -H "Authorization: token $TOKEN" "$API$1"; }

# The release runs that are queued or running, as "<id> <path> <head_sha>" lines. $1: the
# workflows that count (PREEMPT_ON for the watcher: `dev-check` makes a run preempt itself, to
# try the watcher without a release).
releases() {
  api '/actions/runs?limit=50' | jq -r --arg w "${1:-release|e2e|visual}" '.workflow_runs[]
    | select(.status != "completed" and (.path | test("^(\($w))\\.yaml@")))
    | "\(.id) \(.path | sub("@.*"; "")) \(.head_sha)"'
}

# A JSON result line: check, result, then key=value pairs as numbers or strings.
result() {
  local check=$1 res=$2 mins=$3
  shift 3
  local j
  j=$(jq -cn --arg label "$label" --arg sha "$sha" --arg check "$check" --arg result "$res" \
    --argjson minutes "$mins" '{label: $label, sha: $sha, check: $check, result: $result, minutes: $minutes}')
  while [ $# -gt 0 ]; do j=$(jq -c --argjson add "$1" '. + $add' <<< "$j"); shift; done
  if [ "$check" = e2e ] && [ -n "$shard" ]; then j=$(jq -c --arg s "$shard" '. + {shard: $s}' <<< "$j"); fi
  # `scope: all` marks a pass of the whole suite (no spec list, no repeat-each): dev-check-status.sh
  # turns it into a `dev-e2e/<k>of<n>` status that e2e-main carries over (52ycVFh9).
  if [ "$check" = e2e ] && [ "${e2e_whole-}" = 1 ]; then j=$(jq -c '. + {scope: "all"}' <<< "$j"); fi
  echo "DEVCHECK-RESULT $j"
  echo "$j" >> "$out/results.jsonl"
}

# --- Refuse a release's commit -------------------------------------------------------------------
st=$(api "/commits/$sha/status" | jq -r '[.statuses[]? | select((.context == "e2e" or .context == "visual") and .status == "pending")] | length')
if [ "${st:-0}" -gt 0 ] || releases | awk -v s="$sha" '$3 == s { f = 1 } END { exit !f }'; then
  echo "::error::$sha is a release's commit (a release run is on it, or its e2e/visual is pending): dev checks never run on it."
  # One line per run: the main job says it (a shard job's second one would show twice).
  [ "$job" = shard ] || result refused refused 0
  exit 2
fi

# A release that's on already: nothing is started (android after a preempted main, a queued run).
r=$(releases "${PREEMPT_ON:-}")
if [ -n "$r" ]; then
  echo "DEVCHECK-PREEMPTED by $(echo "$r" | awk '{ printf "%s%s (%s)", s, $1, $2; s = ", " }')"
  touch "$PRE"
fi

# --- The watcher ---------------------------------------------------------------------------------
main_pid=$$
# Whether this ref's check or unit is red: its line in this job's results, or (the `shard` job)
# the main job's DEVCHECK-STOPPED line for it (live in its log; the side checks' own lines only
# come at the end).
check_red() {
  local red='"label":"'$label'","sha":"[0-9a-f]*","check":"(check|unit)","result":"red"'
  if [ "$job" != shard ]; then grep -qE "$red" "$out/results.jsonl" 2>/dev/null; return; fi
  local id
  id=$(api "/actions/runs/$RUN_ID/jobs" 2>/dev/null | jq -r '.jobs[]? | select(.name == "main") | .id' | sed -n 1p)
  [ -n "$id" ] && api "/actions/jobs/$id/logs" 2>/dev/null | grep -q "DEVCHECK-STOPPED $label:"
}
(
  while sleep 20; do
    if [ "${FAIL_FAST:-}" = 1 ] && [ ! -f "$STOPPED" ] && check_red; then
      echo "DEVCHECK-STOPPED $label: check or unit is red, the Playwright checks stop (FAIL_FAST)"
      touch "$STOPPED"
    fi
    # Every round: a Playwright container started just after the stop goes too (run 7720).
    [ -f "$STOPPED" ] && docker rm -f "$P-pw" >/dev/null 2>&1
    r=$(releases "${PREEMPT_ON:-}" 2>/dev/null) || continue
    [ -z "$r" ] && continue
    echo "DEVCHECK-PREEMPTED by $(echo "$r" | awk '{ printf "%s%s (%s)", s, $1, $2; s = ", " }')"
    touch "$PRE"
    docker ps -aq --filter "label=com.docker.compose.project=$P" | xargs -r docker rm -f >/dev/null 2>&1
    docker ps -aq --filter "name=^$P" | xargs -r docker rm -f >/dev/null 2>&1
    pkill -TERM -P "$main_pid" -f 'docker|timeout' 2>/dev/null
    exit 0
  done
) &
watcher=$!

cleanup() {
  kill "$watcher" 2>/dev/null
  docker ps -aq --filter "name=^$P" | xargs -r docker rm -f >/dev/null 2>&1
  [ -f "$src/dev/compose.e2e.yaml" ] && compose --profile unit down -v --remove-orphans >/dev/null 2>&1
  docker rmi -f "$APP" "$RUNNER" "$ANDROID" "$AUNIT" >/dev/null 2>&1
  true
}
trap cleanup EXIT
# What killed jobs (cancelled, preempted, host switched off) left on this host's Docker: their
# networks can use up its address pools (uNoqkNW9).
"$here/dev/sweep-stacks.sh"

# --- Setup -------------------------------------------------------------------------------------
# The ref's own compose file and Dockerfiles, with this run's image names. The app's service name
# comes from the ref's compose file too (todo before the rename to Ensydo, ensydo after): an
# override naming a service the ref doesn't have leaves the real one on a stale local image. The CPU
# caps are here too, not only in the ref's file, so both sides of a --before check get them.
override() {
  app=$(sed -n 's/^  \(todo\|ensydo\):$/\1/p' "$src/dev/compose.e2e.yaml" | sed -n 1p)
  app=${app:-ensydo}
  cat > "$PWD/override-$label.yaml" <<EOF
services:
  db: { cpus: $APP_CPUS }
  $app: { image: $APP, cpus: $APP_CPUS }
  $app-billing: { image: $APP, cpus: $SIDE_CPUS }
  $app-invite: { image: $APP, cpus: $SIDE_CPUS }
  mock: { image: $RUNNER, cpus: $SIDE_CPUS }
  e2e: { image: $RUNNER, cpus: $JOB_CPUS }
  android: { image: $ANDROID, cpus: $JOB_CPUS, build: { args: { BASE: $EMU } } }
  # The unit tests' real S3 server, as in CI (ci.yaml, apps/server/test/storage.test.ts).
  s3:
    image: rustfs/rustfs:1.0.3@sha256:9ca9559533b537d10482fe923288b676ad08f92a7069d9a17327fbae3cab688b
    profiles: [unit]
    environment: { RUSTFS_ACCESS_KEY: ensydo-ci, RUSTFS_SECRET_KEY: ensydo-ci-secret }
EOF
}
compose() { docker compose -p "$P" -f "$src/dev/compose.e2e.yaml" -f "$PWD/override-$label.yaml" "$@"; }
# Why the stack didn't come up (the containers' own output); the check then fails on its own.
stack_logs() {
  "$here/dev/stack-logs.sh" docker compose -p "$P" -f "$src/dev/compose.e2e.yaml" -f "$PWD/override-$label.yaml"
}

setup() {
  rm -rf "$src" && mkdir -p "$src" && cd "$src" || return 1
  git init -q && git remote add origin "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY.git"
  local auth i
  auth="http.extraHeader=Authorization: basic $(printf 'x-access-token:%s' "$TOKEN" | base64 -w0)"
  for i in 1 2 3; do git -c "$auth" fetch -q --depth=1 origin "$sha" && break; [ "$i" = 3 ] && return 1; sleep 5; done
  git checkout -qf --detach FETCH_HEAD && git log -1 --format="$label: checked out %H %s"
  cd - >/dev/null || return 1
  override || return 1
  if [ "$job" = android ]; then
    docker build --progress=plain -t "$EMU" -f "$src/dev/android-emu.Dockerfile" "$src/dev" || return 1
  fi
  # The app image only for the checks that need it; the test image always (check, unit run in it).
  if grep -qE '(^| )(e2e|motion|android)' <<< "$checks"; then
    # Quiet, but a failing step's own output shown (-q hid why: the build's start-budget, sG3O5Rr6).
    docker build --progress=plain -t "$APP" --build-arg VERSION="$sha" --build-arg BUILD=0 \
      $(grep -q 'e2e-coverage' <<< "$checks" && echo --build-arg SOURCEMAP=1) \
      --cache-from type=registry,ref="$IMAGE:buildcache" "$src" \
      > "$out/app-build.log" 2>&1 || { tail -n 40 "$out/app-build.log"; return 1; }
  fi
  # The test image for the checks that run in it (all but android-unit), apps/android's for that.
  if [ "${mine[*]}" != android-unit ]; then compose build mock || return 1; fi
  if [[ " ${mine[*]} " == *' android-unit '* ]]; then
    docker build -q -t "$AUNIT" "$src/apps/android" || return 1
  fi
  [ "$job" = android ] && { compose --profile android build android || return 1; }
  return 0
}

# Playwright workers: one per 750 MiB left after 2 GiB for the stack and per CPU of the job's
# share, 2 to E2E_MAX_WORKERS (6).
workers() {
  local avail w c
  avail=$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo)
  w=$(( (avail - 2048) / 750 )) c=$JOB_CPUS
  [ "$w" -gt "$c" ] && w=$c
  [ "$w" -gt "${E2E_MAX_WORKERS:-6}" ] && w=${E2E_MAX_WORKERS:-6}
  [ "$w" -lt 2 ] && w=2
  echo "$w"
}

# One Playwright check: <name> <config|''> <spec list> [extra docker exec -e …]
playwright() {
  local name=$1 config=$2 specs=$3 t0=$SECONDS rc w
  shift 3
  e2e_whole=''
  is_whole_suite "$specs" "$repeat" "$@" && e2e_whole=1
  if [ -f "$STOPPED" ]; then result "$name" stopped 0; return; fi
  local args=()
  [ -n "$config" ] && args+=(-c "$config")
  [ -n "$specs" ] && IFS=, read -ra s <<< "$specs" && args+=("${s[@]}")
  [ "$repeat" -gt 1 ] && args+=(--repeat-each="$repeat" --retries=0)
  # A shard of a short spec list can be empty; the merged result counts all shards' tests.
  [ "$name" = e2e ] && [ -n "$shard" ] && args+=(--shard="$shard" --pass-with-no-tests)
  w=$(workers)
  echo "::group::$label $name: playwright ${args[*]} ($w workers)"
  compose up -d --wait "$app" "$app-billing" >/dev/null 2>&1 || compose up -d --wait "$app" "$app-billing" ||
    stack_logs
  local c=$P-pw
  docker rm -f "$c" >/dev/null 2>&1
  compose run -d --name "$c" e2e sleep infinity >/dev/null
  if [ -f "$STOPPED" ]; then
    docker rm -f "$c" >/dev/null 2>&1
    echo "::endgroup::"
    result "$name" stopped $(( (SECONDS - t0) / 60 ))
    return
  fi
  timeout 80m docker exec -e E2E_WORKERS="$w" -e MOTION_WORKERS="$w" -e MOTION_BASE_URL=http://localhost:8080 \
    -e PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/pw.json "$@" "$c" \
    pnpm exec playwright test "${args[@]}" --reporter=list,json 2>&1 | tee "$out/$name.log"
  rc=${PIPESTATUS[0]}
  echo "::endgroup::"
  docker cp "$c:/tmp/pw.json" "$out/$name.json" >/dev/null 2>&1
  docker cp "$c:/repo/apps/web/test-results" "$out/$name-results" >/dev/null 2>&1
  docker cp "$c:/tmp/e2e-coverage" "$out/$name-raw" >/dev/null 2>&1
  # The coverage map (apps/web/dev/coverage-map.ts, read by dev/affected-specs), from the whole
  # suite only: a spec list's map would leave the other specs out. PUBLISH_MAP=1 (the workflow
  # coverage-map.yaml) also publishes it as the rolling pre-release `e2e-coverage`.
  if [ "$name" = e2e-coverage ] && [ -z "$specs" ] && [ ! -f "$PRE" ] &&
    docker exec -w /repo/apps/web "$c" node dev/coverage-map.ts /tmp/e2e-coverage "$sha" /tmp/e2e-coverage-map.json.gz; then
    docker cp "$c:/tmp/e2e-coverage-map.json.gz" "$out/e2e-coverage-map.json.gz" >/dev/null
    if [ "${PUBLISH_MAP:-}" = 1 ]; then
      if docker exec -e TOKEN="$TOKEN" -e API="$API" "$c" \
        node /repo/packages/release/src/cli.ts coverage-map "$sha" /tmp/e2e-coverage-map.json.gz; then
        touch "$out/published"
      else echo "::error::publishing the coverage map failed"; fi
    fi
  fi
  docker rm -f "$c" >/dev/null 2>&1
  judge "$name" "$rc" $(( (SECONDS - t0) / 60 ))
}

# A Playwright check's result from its JSON report ($out/<name>.json): <name> <exit> <minutes>.
judge() {
  local name=$1 rc=$2 mins=$3 res
  if [ -f "$PRE" ]; then result "$name" preempted "$mins"; return; fi
  if [ -f "$STOPPED" ] && [ "$rc" != 0 ]; then result "$name" stopped "$mins"; return; fi
  [ "$rc" = 124 ] && { result "$name" timeout "$mins"; return; }
  if [ ! -s "$out/$name.json" ]; then result "$name" error "$mins" "{\"exit\": $rc}"; return; fi
  # Per test (file:line title): how many of its runs failed. All runs failed = red, some = flaky.
  local counts
  counts=$(jq -c '[.. | objects | select(has("specs")) | .specs[] | . as $s | .tests[]
      | {t: "\($s.file):\($s.line) \($s.title)", n: (.results | length),
         bad: ([.results[] | select(.status != "passed" and .status != "skipped")] | length),
         ok: ([.results[] | select(.status == "passed")] | length), skip: (.status == "skipped")}]
    | group_by(.t) | map({t: .[0].t, runs: (map(if .skip then 0 elif .ok > 0 then 1 else 0 end) | add),
        failed: (map(if .skip then 0 elif .ok == 0 then 1 else 0 end) | add), retried: (map(.bad) | add),
        skipped: (map(if .skip then 1 else 0 end) | add)})' "$out/$name.json")
  res=$(jq -c --argjson rc "$rc" '{
      tests: length, passed: map(select(.failed == 0 and .runs > 0 and .retried == 0)) | length,
      red: map(select(.failed > 0 and .runs == 0)) | length,
      flaky: map(select((.failed > 0 and .runs > 0) or (.failed == 0 and .retried > 0))) | length,
      skipped: map(select(.skipped > 0 and .runs == 0 and .failed == 0)) | length,
      failures: [.[] | select(.failed > 0 and .runs == 0) | .t] | .[:30],
      flakes: [.[] | select((.failed > 0 and .runs > 0) or (.failed == 0 and .retried > 0))
        | "\(.t) (\(.failed)/\(.failed + .runs) failed\(if .failed == 0 then ", passed on retry" else "" end))"] | .[:30],
      exit: $rc}' <<< "$counts")
  if [ "$(jq .red <<< "$res")" -gt 0 ]; then result "$name" red "$mins" "$res"
  elif [ "$(jq .tests <<< "$res")" = 0 ]; then
    # No tests ran: red, unless it's one shard (empty when the spec list is short) that passed.
    if [ "$name" = e2e ] && [ -n "$shard" ] && [ "$rc" = 0 ]; then result "$name" green "$mins" "$res"
    else result "$name" red "$mins" "$res"; fi
  elif [ "$rc" != 0 ] && [ "$(jq .flaky <<< "$res")" = 0 ]; then result "$name" error "$mins" "$res"
  else result "$name" green "$mins" "$res"; fi
}

# check / unit: a command in the test image (the ref's repo with its node_modules).
pnpm_check() {
  local name=$1 script=$2 t0=$SECONDS rc
  echo "::group::$label $name: $script"
  [ "$name" = unit ] && [ -z "${side_up:-}" ] &&
    { compose --profile unit up -d --wait db s3 >/dev/null || compose --profile unit up -d db s3; }
  # The test database's user and name come from the checked commit's compose file (todo before
  # the rename to Ensydo, ensydo after), so either side of the rename can be checked.
  local db
  db=$(sed -n 's/^ *POSTGRES_USER: *//p' "$src/dev/compose.e2e.yaml" | sed -n 1p)
  timeout 40m docker compose -p "$P" -f "$src/dev/compose.e2e.yaml" -f "$PWD/override-$label.yaml" \
    run --rm --no-deps -T -e CI=1 -e "TEST_ADMIN_DATABASE_URL=postgres://${db:-ensydo}:e2e@db:5432/${db:-ensydo}" \
    $([ "$name" = unit ] && echo "-e TEST_S3_ENDPOINT=http://s3:9000 -e TEST_S3_ACCESS_KEY_ID=ensydo-ci -e TEST_S3_SECRET_ACCESS_KEY=ensydo-ci-secret") -w /repo \
    e2e sh -c "$script" 2>&1 | tee "$out/$name.log"
  rc=${PIPESTATUS[0]}
  echo "::endgroup::"
  local mins=$(( (SECONDS - t0) / 60 ))
  if [ -f "$PRE" ]; then result "$name" preempted "$mins"
  elif [ "$rc" = 124 ]; then result "$name" timeout "$mins"
  elif [ "$rc" = 0 ]; then result "$name" green "$mins"
  else result "$name" red "$mins" "{\"exit\": $rc, \"tail\": $(tail -n 15 "$out/$name.log" | jq -Rs .)}"; fi
}

# The desktop app's e2e (apps/desktop/e2e, ~8 tests): its build (the web app's + esbuild), then
# Playwright's Electron support on dist/, headless (helpers.ts adds --ozone-platform=headless). No
# stack: the app runs in local mode, and the sign-in test brings its own server. A failed build is
# `error`, not `red`.
desktop_e2e() {
  local t0=$SECONDS rc c=$P-desktop args=()
  [ "$repeat" -gt 1 ] && args+=(--repeat-each="$repeat" --retries=0)
  echo "::group::$label desktop-e2e: build, then playwright in apps/desktop"
  docker rm -f "$c" >/dev/null 2>&1
  compose run -d --no-deps --name "$c" -v ensydo-devcheck-electron:/root/.cache/electron e2e sleep infinity >/dev/null
  timeout 30m docker exec -w /repo -e PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/desktop.json "$c" sh -c "
    pnpm --filter ./apps/web exec svelte-kit sync && pnpm --filter ./apps/desktop build || exit 90
    cd apps/desktop && node node_modules/electron/install.js || exit 91
    pnpm exec playwright test ${args[*]} --reporter=list,json" 2>&1 | tee "$out/desktop-e2e.log"
  rc=${PIPESTATUS[0]}
  echo "::endgroup::"
  docker cp "$c:/tmp/desktop.json" "$out/desktop-e2e.json" >/dev/null 2>&1
  docker cp "$c:/repo/apps/desktop/test-results" "$out/desktop-e2e-results" >/dev/null 2>&1
  docker rm -f "$c" >/dev/null 2>&1
  local mins=$(( (SECONDS - t0) / 60 ))
  if [ "$rc" = 90 ] || [ "$rc" = 91 ]; then
    [ -f "$PRE" ] && { result desktop-e2e preempted "$mins"; return; }
    result desktop-e2e error "$mins" "{\"exit\": $rc, \"setup\": \"$([ "$rc" = 90 ] && echo build || echo electron)\", \"tail\": $(tail -n 15 "$out/desktop-e2e.log" | jq -Rs .)}"
    return
  fi
  judge desktop-e2e "$rc" "$mins"
}

android() {
  local t0=$SECONDS rc
  echo "::group::$label android: dev/android-smoke.sh"
  # Never beside an e2e suite on this host (a gate's, main's tip run, another dev check's): the
  # emulator's 4 cores slow both and flake them (Y5DYz1ES); visual.yaml's android waits the same way.
  STOP_FILE=$PRE "$here/dev/e2e-main.sh" e2e-wait
  [ -f "$PRE" ] && { echo "::endgroup::"; result android preempted $(( (SECONDS - t0) / 60 )); return; }
  compose up -d --wait "$app" >/dev/null 2>&1 || compose up -d --wait "$app" || stack_logs
  compose --profile android run --name "$P-android" android 2>&1 | tee "$out/android.log"
  rc=${PIPESTATUS[0]}
  docker rm -f "$P-android" >/dev/null 2>&1
  echo "::endgroup::"
  local mins=$(( (SECONDS - t0) / 60 )) flaky
  flaky=$(sed -n 's/^FLAKY \([0-9]*\)$/\1/p' "$out/android.log" | tail -n 1)
  if [ -f "$PRE" ]; then result android preempted "$mins"
  elif [ "$rc" = 0 ]; then result android green "$mins" "{\"flaky\": ${flaky:-0}}"
  else result android red "$mins" "{\"exit\": $rc, \"flaky\": ${flaky:-0}}"; fi
}

# The Robolectric tests in apps/android's image (JDK, SDK, Node), on a copy of the ref (the runner's
# paths aren't the daemon's, so no bind mount). The caches are volumes of this runner's daemon.
android_unit() {
  local t0=$SECONDS rc c=$P-aunit
  echo "::group::$label android-unit: apps/android/scripts/unit-tests.sh"
  docker rm -f "$c" >/dev/null 2>&1
  docker run -d --name "$c" -e CI=1 -e npm_config_store_dir=/pnpm-store \
    -v ensydo-devcheck-gradle:/root/.gradle -v ensydo-devcheck-m2:/root/.m2 -v ensydo-devcheck-pnpm:/pnpm-store \
    "$AUNIT" sleep infinity >/dev/null &&
    tar -C "$src" --exclude=./.git -cf - . | docker exec -i "$c" sh -c 'mkdir -p /repo && tar -xf - -C /repo'
  timeout 30m docker exec -w /repo "$c" sh -c \
    "pnpm install --frozen-lockfile --filter './apps/android...' && apps/android/scripts/unit-tests.sh" 2>&1 |
    tee "$out/android-unit.log"
  rc=${PIPESTATUS[0]}
  docker cp "$c:/repo/apps/android/android/app/build/reports/tests" "$out/android-unit-reports" >/dev/null 2>&1
  docker rm -f "$c" >/dev/null 2>&1
  echo "::endgroup::"
  local mins=$(( (SECONDS - t0) / 60 )) n failures
  n=$(sed -n 's/^ANDROID-UNIT tests=\([0-9]*\) failed=\([0-9]*\) skipped=\([0-9]*\)$/{"tests": \1, "red": \2, "skipped": \3}/p' "$out/android-unit.log" | tail -n 1)
  [ -n "$n" ] && n=$(jq -c '. + {passed: (.tests - .red - .skipped)}' <<< "$n")
  [ -n "$n" ] || n='{}'
  failures=$(sed -n 's/^FAILED //p' "$out/android-unit.log" | sed -n '1,30p' | jq -Rsc 'split("\n") | map(select(. != ""))')
  if [ -f "$PRE" ]; then result android-unit preempted "$mins"
  elif [ "$rc" = 124 ]; then result android-unit timeout "$mins"
  elif [ "$rc" = 0 ]; then result android-unit green "$mins" "$n"
  else result android-unit red "$mins" "$n" "{\"exit\": $rc, \"failures\": $failures, \"tail\": $(tail -n 15 "$out/android-unit.log" | jq -Rs .)}"; fi
}

# --- Run -----------------------------------------------------------------------------------------
mine=()
for c in $checks; do
  case $c in
    android) [ "$job" = android ] && mine+=("$c") ;;
    e2e | e2e:*) [ "$job" = main ] || { [ "$job" = shard ] && [ -n "$shard" ]; } && mine+=("$c") ;;
    check | unit | android-unit | desktop-e2e | e2e-coverage | e2e-coverage:* | motion | motion:*) [ "$job" = main ] && mine+=("$c") ;;
    *) echo "::error::unknown check '$c' (check, unit, e2e[:specs], e2e-coverage[:specs], motion[:specs], android, android-unit, desktop-e2e)"; result "$c" error 0; exit 2 ;;
  esac
done
[ ${#mine[@]} -eq 0 ] && { echo "nothing for the $job job"; exit 0; }

if [ -f "$PRE" ]; then
  for c in "${mine[@]}"; do result "${c%%:*}" preempted 0; done
  exit 75
fi
t0=$SECONDS
if ! setup; then
  for c in "${mine[@]}"; do result "${c%%:*}" "$([ -f "$PRE" ] && echo preempted || echo error)" $(( (SECONDS - t0) / 60 )) '{"setup": "failed"}'; done
  exit 1
fi
echo "$label: set up in $(( (SECONDS - t0) / 60 )) min"
one() {
  local c=$1
  if [ -f "$PRE" ]; then result "${c%%:*}" preempted 0; return; fi
  case $c in
    check) pnpm_check check 'pnpm check' ;;
    # The image has no .svelte-kit (dockerignore); CI's check makes it before its tests.
    unit) pnpm_check unit 'pnpm --filter ./apps/web exec svelte-kit sync && pnpm test:coverage' ;;
    e2e-coverage) playwright e2e-coverage '' '' -e E2E_COVERAGE=/tmp/e2e-coverage ;;
    e2e-coverage:*) playwright e2e-coverage '' "${c#e2e-coverage:}" -e E2E_COVERAGE=/tmp/e2e-coverage ;;
    # Without the service worker unless a test asks for it (apps/web e2e/helpers.ts
    # SERVICE_WORKERS, DmdsSQ29); the release's suite keeps it on.
    e2e) playwright e2e '' '' -e E2E_SERVICE_WORKERS=block ;;
    e2e:*) playwright e2e '' "${c#e2e:}" -e E2E_SERVICE_WORKERS=block ;;
    motion) playwright motion playwright.motion.config.ts '' ;;
    motion:*) playwright motion playwright.motion.config.ts "${c#motion:}" ;;
    android) android ;;
    android-unit) android_unit ;;
    desktop-e2e) desktop_e2e ;;
  esac
}
# check, unit and desktop-e2e run beside the Playwright checks, not before them (DmdsSQ29: a landing's 3 + 5
# min ahead of its 20 min of e2e, run 6099). One after the other in the background, their output
# in a file, shown once the rest is done; their DEVCHECK-RESULT lines come with it.
side=() rest=()
for c in "${mine[@]}"; do
  case $c in check | unit | desktop-e2e) side+=("$c") ;; *) rest+=("$c") ;; esac
done
grep -qE '(^| )(e2e|motion)' <<< "${rest[*]}" || { rest=("${mine[@]}") side=(); }
if [ ${#side[@]} -gt 0 ]; then
  # unit's database and S3 up first: two `compose up`s at once on one project race.
  if [[ " ${side[*]} " == *' unit '* ]]; then
    compose --profile unit up -d --wait db s3 >/dev/null || compose --profile unit up -d db s3
    side_up=1
  fi
  (for c in "${side[@]}"; do one "$c"; done) > "$out/side.log" 2>&1 &
  side_pid=$!
fi
for c in "${rest[@]}"; do one "$c"; done
if [ ${#side[@]} -gt 0 ]; then
  wait "$side_pid"
  cat "$out/side.log"
fi
# check and unit green: CI's check on this commit carries them over (ehd0niD0).
{ [ "$job" = main ] || [ -n "$shard" ]; } && "$here/dev/dev-check-status.sh" "$out/results.jsonl" "$sha" "$job" "${shard:-}"
[ -f "$PRE" ] && exit 75
! grep -qv '"result":"green"' "$out/results.jsonl"
