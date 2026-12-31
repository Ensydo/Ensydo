#!/usr/bin/env bash
# dev/ci-main-artifact.sh <name>: downloads into the working directory the newest artifact <name>
# that a run on this repo's main branch uploaded, whatever started it (the nightly's schedule, or
# Run workflow on main): ci.yml's fallbacks for the coverage map and the shard timings when the
# Actions cache has evicted them. A fork's pull request from a branch it calls main doesn't count.
# Needs GH_TOKEN (actions: read) and GITHUB_REPOSITORY; exit 1 when there's none.
set -euo pipefail
name=$1
# Newest first, 100 a page. Every full run on any branch uploads its own, so a busy day puts dozens
# between main's newest and now: up to 20 pages are looked through, not only the first.
for page in {1..20}; do
  rows=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$name&per_page=100&page=$page" --jq '
    .artifacts[] | [.created_at, .workflow_run.id, .expired, .workflow_run.head_branch,
      .workflow_run.head_repository_id, .workflow_run.repository_id] | @tsv')
  mapfile -t runs < <(sort -r <<<"$rows" |
    awk -F '\t' '$3 == "false" && $4 == "main" && $5 != "" && $5 == $6 { print $2 }')
  for id in "${runs[@]}"; do
    if gh run download "$id" -R "$GITHUB_REPOSITORY" -n "$name"; then
      echo "$name of run $id"
      exit 0
    fi
  done
  [ "$(wc -l <<<"$rows")" -eq 100 ] || break
done
echo "no $name from a run on main"
exit 1
