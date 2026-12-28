#!/usr/bin/env bash
# dev/download-artifact.sh <name>: downloads this run's artifact <name> into the working directory,
# as actions/download-artifact does (checksum included), and doesn't sit out a crawling connection:
# one test image of 640 MB took 41 minutes, and the whole run waited for it (xDzlhfj8). Usual are
# 11 s (58 MB/s), and 18 MB/s in the slowest tenth of 79 downloads.
# A download below ARTIFACT_MIN_SPEED bytes a second for ARTIFACT_SLOW_TIME seconds is dropped and
# starts again on a new connection; the last try may take as long as it needs, so a slow network is
# never red by itself.
# Needs GH_TOKEN, GITHUB_REPOSITORY and GITHUB_RUN_ID.
set -euo pipefail
name=$1
api=${GITHUB_API_URL:-https://api.github.com}/repos/$GITHUB_REPOSITORY/actions
tries=3
tmp=$(mktemp -d "${RUNNER_TEMP:-/tmp}/artifact.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

# The token through a file, not on the command line. curl leaves it out when GitHub's answer sends
# it on to the storage's host.
(umask 077 && printf 'header = "Authorization: Bearer %s"\n' "$GH_TOKEN" > "$tmp/auth")
get() { curl -sSfL -K "$tmp/auth" --connect-timeout 20 "$@"; }

# The newest of that name: a rerun job uploads its artifact again.
get --retry 5 --retry-all-errors --max-time 60 \
  "$api/runs/$GITHUB_RUN_ID/artifacts?name=$name&per_page=100" > "$tmp/list.json"
read -r id digest < <(jq -r '[.artifacts[] | select(.expired | not)] | sort_by(.created_at) | last
  | if . then "\(.id) \(.digest // "")" else "" end' "$tmp/list.json") || true
[ -n "${id:-}" ] || { echo "::error::this run has no artifact $name"; exit 1; }
[[ ${digest:-} == sha256:* ]] || { echo "::error::artifact $name has no checksum"; exit 1; }

for try in $(seq "$tries"); do
  limit=(--speed-limit "${ARTIFACT_MIN_SPEED:-8000000}" --speed-time "${ARTIFACT_SLOW_TIME:-20}")
  [ "$try" = "$tries" ] && limit=()
  code=0
  get "${limit[@]}" -o "$tmp/a.zip" -w "$name: %{size_download} bytes in %{time_total} s\n" \
    "$api/artifacts/$id/zip" || code=$?
  if [ "$code" = 0 ]; then
    if echo "${digest#sha256:}  $tmp/a.zip" | sha256sum --check --status; then
      unzip -q -o "$tmp/a.zip"
      exit 0
    fi
    echo "$name: the checksum doesn't match"
  fi
  [ "$try" = "$tries" ] || echo "$name: try $try of $tries didn't get it (curl $code), again on a new connection"
done
echo "::error::couldn't download artifact $name"
exit 1
