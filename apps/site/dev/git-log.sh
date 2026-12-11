#!/bin/sh
# The history the changelog is made from (src/lib/changelog.ts, packages/release/src/changelog.ts's
# parseLog): main's commits newest first, the release tags on them, one record per commit. CI
# writes it to src/generated/git-log.txt before the site's image is built (that has no .git); a
# local build runs it itself. Needs the commits since the first conventional release and the tags.
set -e
exec git -c safe.directory='*' log --first-parent --decorate-refs='refs/tags/v*' \
  --format='%D%x1f%cI%x1f%s%x1f%b%x1e' "${1:-HEAD}"
