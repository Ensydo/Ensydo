#!/usr/bin/env bash
# dev/lint-changed.sh: ESLint on the files changed against origin/main only (committed on this
# branch, staged, unstaged and untracked), what `pnpm check` runs on a dev box. Linting the whole
# repo on every check would be one of the box's most frequent queued jobs (NTSfEEJm).
#
# The whole repo is linted instead (in a slot of the box's job queue, dev/heavy: ~20 s and
# ~1.1 GB without a cache, against ~1 s and ~250 MB for a few files, ~4 s and ~700 MB for 60) in
# CI (CI set), with LINT_ALL=1 (`pnpm lint`), without an
# origin/main to compare with, or when something every file's lint depends on changed (the
# ESLint config, package.json, the lockfile, .gitignore, a tsconfig). A rule can still fail on a
# file that didn't change because of one that did (a changed type or export); CI lints all
# files on every push and catches that. Up to 40 files run without a queue slot (waiting for one
# takes longer than the lint).
set -euo pipefail
cd "$(dirname "$0")/.."
eslint=(node_modules/.bin/eslint --cache --cache-strategy content --cache-location node_modules/.cache/eslint/)
full() { exec dev/heavy "${eslint[@]}" .; }
[ -n "${CI:-}${LINT_ALL:-}" ] && full
base=$(git merge-base HEAD origin/main 2>/dev/null) || full
mapfile -t changed < <(
  { git diff --name-only --diff-filter=d "$base" --; git ls-files --others --exclude-standard; } | sort -u
)
files=()
for f in "${changed[@]}"; do
  case $f in
    eslint.config.js | eslint-suppressions.json | package.json | pnpm-lock.yaml | .gitignore | tsconfig*.json | */tsconfig*.json)
      echo "lint-changed: $f changed, linting everything"
      full
      ;;
    *.js | *.mjs | *.cjs | *.ts | *.mts | *.cts | *.svelte) [ -f "$f" ] && files+=("$f") ;;
  esac
done
if [ ${#files[@]} -eq 0 ]; then
  echo "lint-changed: no changed files to lint against origin/main (CI lints everything)"
  exit 0
fi
echo "lint-changed: ${#files[@]} changed file(s) against origin/main (CI lints everything)"
heavy=()
[ ${#files[@]} -gt 40 ] && heavy=(dev/heavy)
exec "${heavy[@]}" "${eslint[@]}" --no-warn-ignored -- "${files[@]}"
