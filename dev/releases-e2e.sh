#!/usr/bin/env bash
# dev/releases-e2e.sh <container> [playwright args]
#
# The newest releases and the image under test, taking each other's place under open pages, and the
# older ones' web apps on its server (apps/web/e2e-releases, LvfQ3dSJ): ci.yml's nightly
# `releases` job, in the e2e stack's test container (.github/actions/stack). For each of the last
# RELEASES (2) it copies the server and the web build out of the public image into the container and
# runs playwright.releases.config.ts from that release to $ENSYDO_IMAGE, on a database of its own.
# VERSIONS="0.727.0 0.726.0" names them instead.
set -euo pipefail
c=$1
shift
image=${ENSYDO_IMAGE:?the image under test}
repo=${GITHUB_REPOSITORY:-ensydo/ensydo}
released=ghcr.io/${repo,,} # its public images
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# unpack <image> <name>: its server and web build as /releases/<name>/{ensydo-server,public}
unpack() {
  local id
  mkdir -p "$tmp/$2"
  id=$(docker create "$1")
  docker cp -q "$id:/ensydo-server" "$tmp/$2/ensydo-server"
  docker cp -q "$id:/app/public" "$tmp/$2/public"
  docker rm "$id" >/dev/null
  docker exec "$c" mkdir -p "/releases/$2"
  docker cp -q "$tmp/$2/." "$c:/releases/$2"
}
# The page's own code, by its names (made from its contents): the same in two builds of one commit
entry() { (cd "$tmp/$1/public/_app/immutable/entry" && ls ./*.js); }

if [ -z "${VERSIONS:-}" ]; then
  auth=()
  [ -z "${GH_TOKEN:-}" ] || auth=(-H "Authorization: Bearer $GH_TOKEN")
  VERSIONS=$(curl -fsS --retry 5 --retry-all-errors "${auth[@]}" \
    "${GITHUB_API_URL:-https://api.github.com}/repos/$repo/releases?per_page=20" |
    node -e 'const rs = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      console.log(rs.filter((r) => !r.draft && !r.prerelease).map((r) => r.tag_name.slice(1)).join(" "));')
fi

unpack "$image" new
ran=0 failed=0
for v in $VERSIONS; do
  [ "$ran" -lt "${RELEASES:-2}" ] || break
  [[ $v =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not a version: $v"; exit 1; }
  # (The registry has its moments.)
  for wait in 10 30 60 0; do
    docker pull -q "$released:$v" && break
    [ "$wait" -gt 0 ] || { echo "no image of $v"; exit 1; }
    sleep "$wait"
  done
  unpack "$released:$v" "$v"
  # Nothing for an open page to change to: the image under test has the same web app.
  if [ "$(entry "$v")" = "$(entry new)" ]; then echo "$v has the web app under test"; continue; fi
  ran=$((ran + 1))
  echo "::group::$v → $image"
  db=releases_$ran
  docker exec -w /repo/apps/web "$c" node --input-type=module -e '
    import postgres from "postgres";
    const sql = postgres(process.env.E2E_DATABASE_URL);
    await sql.unsafe("create database " + process.argv[1]);
    await sql.end();' "$db"
  docker exec -e RELEASE_OLD="/releases/$v" -e RELEASE_NEW=/releases/new \
    -e E2E_BASE_URL=http://127.0.0.1:8990 -e E2E_DATABASE_URL="postgres://ensydo:e2e@db:5432/$db" \
    -e RELEASES_SMTP_HOST=mailpit -e E2E_SERVER_BIN=/releases/new/ensydo-server \
    "$c" pnpm exec playwright test -c playwright.releases.config.ts --trace off \
    --output "/tmp/releases-$v" "$@" || failed=1
  echo "::endgroup::"
done
[ "$ran" -gt 0 ] || { echo "no release to update from"; exit 1; }
exit "$failed"
