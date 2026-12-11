#!/usr/bin/env bash
# dev/dev-check-status.sh <results.jsonl> <sha>
#
# After a dev check's ref (dev/dev-check.sh, main job): when its results have `check` and `unit`
# green for <sha>, sets the commit status `dev-check` (success, never anything else) on it. CI's
# `check` job then carries that pass over instead of running pnpm check and the tests again on the
# same commit (packages/release steps.ts `ciCarry`, ehd0niD0): a landing's check is dev/land's dev
# check of the exact commit it pushes. Only ever `success`, so it can't hold up a release
# (release-pick.ts takes every status but green as "not passed"), and a check that didn't pass
# leaves no mark: CI checks that commit in full.
#
# Also (52ycVFh9): a green e2e result of the WHOLE suite (`scope":"all"`, no spec list) sets
# `dev-e2e/<k>of<n>` (k-th shard of n; 1of1 unsharded), success only, with the shard job's own
# call (job `shard`, 4th argument `k/n`). e2e-main's plan skips a commit whose tree a commit with
# all n of them covers (src/main-e2e-logic.ts `wholeCovers`).
# Env: TOKEN, API (…/api/v1/repos/<owner>/<repo>), RUN_ID; GITHUB_SERVER_URL, GITHUB_REPOSITORY
# for the link. Never fails the job: a status it can't set only costs CI's full check.
set -uo pipefail
file=$1 sha=$2 job=${3:-main} shard=${4:-}

set_status() { # <context> <description>
  local url="${GITHUB_SERVER_URL:-}/${GITHUB_REPOSITORY:-}/actions/runs/${RUN_ID:-}" body
  body=$(printf '{"state":"success","context":"%s","description":"%s","target_url":"%s"}' "$1" "$2" "$url")
  curl -fsS --retry 3 --retry-all-errors --retry-delay 5 -X POST -H "Authorization: token $TOKEN" \
    -H 'Content-Type: application/json' -d "$body" "$API/statuses/$sha" >/dev/null ||
    echo "::warning::couldn't set the $1 status on $sha"
}

# The whole e2e suite green on this job's shard (or all of it): dev-e2e/<k>of<n>. No jq: the
# result lines are dev-check.sh's jq -c output (keys in order, `scope` last), like green() below.
if grep "\"sha\":\"$sha\",\"check\":\"e2e\",\"result\":\"green\"" "$file" 2>/dev/null | grep -q '"scope":"all"'; then
  k=${shard%/*} n=${shard#*/}
  [ -n "$shard" ] || { k=1; n=1; }
  set_status "dev-e2e/${k}of${n}" "whole e2e suite green, shard $k of $n (dev check run ${RUN_ID:-?})"
  echo "dev-e2e status on ${sha:0:8}: shard $k of $n of the whole suite green"
fi
[ "$job" = main ] || exit 0

# The lines are dev-check.sh's `result` output (jq -c, keys in that order).
green() { grep -q "\"sha\":\"$sha\",\"check\":\"$1\",\"result\":\"green\"" "$file" 2>/dev/null; }
if ! green check || ! green unit; then
  echo "dev-check status: check and unit not both green on ${sha:0:8}, none set"
  exit 0
fi
url="${GITHUB_SERVER_URL:-}/${GITHUB_REPOSITORY:-}/actions/runs/${RUN_ID:-}"
body=$(printf '{"state":"success","context":"dev-check","description":"check and unit green (dev check run %s)","target_url":"%s"}' "${RUN_ID:-?}" "$url")
if curl -fsS --retry 3 --retry-all-errors --retry-delay 5 -X POST -H "Authorization: token $TOKEN" \
  -H 'Content-Type: application/json' -d "$body" "$API/statuses/$sha" >/dev/null; then
  echo "dev-check status on ${sha:0:8}: check and unit green (CI's check carries it over)"
else
  echo "::warning::couldn't set the dev-check status on $sha: CI checks it in full"
fi
exit 0
