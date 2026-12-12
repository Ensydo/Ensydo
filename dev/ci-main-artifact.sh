#!/usr/bin/env bash
# dev/ci-main-artifact.sh <name>: downloads into the working directory the newest artifact <name>
# that a run on this repo's main branch uploaded, whatever started it (the nightly's schedule, or
# Run workflow on main): ci.yml's fallbacks for the coverage map and the shard timings when the
# Actions cache has evicted them. A fork's pull request from a branch it calls main doesn't count.
# Needs GH_TOKEN (actions: read) and GITHUB_REPOSITORY; exit 1 when there's none.
set -euo pipefail
name=$1
runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$name&per_page=30" --jq '
  [.artifacts[]
    | select((.expired | not) and .workflow_run.head_branch == "main"
        and .workflow_run.head_repository_id == .workflow_run.repository_id)]
  | sort_by(.created_at) | reverse | .[].workflow_run.id')
for id in $runs; do
  if gh run download "$id" -R "$GITHUB_REPOSITORY" -n "$name"; then
    echo "$name of run $id"
    exit 0
  fi
done
echo "no $name from a run on main"
exit 1
