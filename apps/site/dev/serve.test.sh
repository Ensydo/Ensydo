#!/usr/bin/env bash
# Checks how the site's image serves (apps/site/Caddyfile): the key gate (ENSYDO_SITE_KEY), its
# public legal pages, the www redirect, the precompressed files and the headers. Runs the image twice
# (with a key, without) on a throwaway Docker network and asks it with curl from a container there.
#   apps/site/dev/serve.test.sh <image>    e.g. <registry>/ensydo-site:sha-<commit>
# CI's `image` job runs it on the site image it just pushed (ZoxpbZIq).
set -euo pipefail

image=${1:?usage: serve.test.sh <site image>}
curl_image=curlimages/curl:8.17.0@sha256:935d9100e9ba842cdb060de42472c7ca90cfe9a7c96e4dacb55e79e560b3ff40
key=test-key-$RANDOM$RANDOM
id=site-test-$$-$RANDOM
net=$id
cleanup() {
  docker rm -f "$id-gated" "$id-open" "$id-stats" "$id-curl" > /dev/null 2>&1 || true
  docker network rm "$net" > /dev/null 2>&1 || true
}
logs() {
  for c in gated open stats; do echo "--- docker logs $c"; docker logs --tail 30 "$id-$c" 2>&1 || true; done
}
trap 'echo "serve.test.sh stopped at line $LINENO"; logs' ERR
trap cleanup EXIT

# Docker Hub may hiccup: a few tries before the test counts as failed.
for i in 1 2 3; do docker pull -q "$curl_image" > /dev/null && break; [ "$i" = 3 ] && exit 1; sleep 10; done
docker network create "$net" > /dev/null
docker run -d --name "$id-gated" --network "$net" --network-alias gated --read-only --tmpfs /tmp \
  -e ENSYDO_SITE_KEY="$key" "$image" > /dev/null
docker run -d --name "$id-open" --network "$net" --network-alias open --read-only --tmpfs /tmp \
  "$image" > /dev/null
# Visit counts on (Aq2zw1u5), with a tunnel whose other end isn't there (TEST-NET-1).
zero=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
wg=$(printf '[Interface]\nAddress = 10.13.40.2\nPrivateKey = %s\n\n[Peer]\nPublicKey = %s\nEndpoint = 192.0.2.1:51830\nAllowedIPs = 10.13.40.1/32\n' "$zero" "$zero" | base64 -w0)
docker run -d --name "$id-stats" --network "$net" --network-alias stats --read-only --tmpfs /tmp \
  -e ENSYDO_STATS_WEBSITE_ID=test-site -e ENSYDO_STATS_WIREGUARD="$wg" "$image" > /dev/null
docker run -d --name "$id-curl" --network "$net" --entrypoint sleep "$curl_image" infinity > /dev/null

# Headers (lower-cased names) and then the body of one request: get <host> <path> [curl args…]
get() {
  local host=$1 path=$2
  shift 2
  docker exec "$id-curl" curl -sS -m 10 -D - "$@" "http://$host:8080$path" | tr -d '\r'
}
up=""
for _ in $(seq 50); do get open / -o /dev/null > /dev/null 2>&1 && get gated / -o /dev/null > /dev/null 2>&1 && get stats / -o /dev/null > /dev/null 2>&1 && up=1 && break; sleep 0.2; done
[ -n "$up" ] || { echo "the site didn't answer within 10 s"; logs; exit 1; }

fails=0
check() { # check <name> <output> <grep -E pattern> [!]
  if [ "${4:-}" = '!' ]; then
    if grep -qiE "$3" <<< "$2"; then echo "FAIL $1: has /$3/"; fails=$((fails + 1)); else echo "ok   $1"; fi
  elif grep -qiE "$3" <<< "$2"; then
    echo "ok   $1"
  else
    echo "FAIL $1: no /$3/ in:"
    sed -n '1,20s/^/       /p' <<< "$2"
    fails=$((fails + 1))
  fi
}
status() { head -1 <<< "$1"; }

# The gate
r=$(get gated /)
check 'gated: / is the key page' "$(status "$r")" ' 401'
check 'gated: names the site' "$r" '<h1>gated(:8080)? is private'
check 'gated: not indexed' "$r" '^x-robots-tag: noindex'
check 'gated: the key page is never cached' "$r" '^cache-control: no-store'
check 'gated: other pages too' "$(status "$(get gated /docs/)")" ' 401'
r=$(get gated '/?key=wrong')
check 'gated: a wrong key' "$(status "$r")" ' 401'
check 'gated: says the key was wrong' "$r" 'didn.t work'
r=$(get gated "/docs/?key=$key")
check 'gated: the key opens it' "$(status "$r")" ' 302'
check 'gated: back to the page without the key' "$r" '^location: /docs/$'
check 'gated: sets the cookie' "$r" "^set-cookie: key_gate=$key; Path=/; Max-Age=2592000; Secure; HttpOnly"
r=$(get gated / -H "Cookie: key_gate=$key")
check 'gated: the cookie opens it' "$(status "$r")" ' 200'
check 'gated: the cookie opens it (the site)' "$r" '<html'
check 'gated: a wrong cookie' "$(status "$(get gated / -H 'Cookie: key_gate=old')")" ' 401'
for p in /privacy/ /de/privacy/ /delete-account/ /de/delete-account/ /favicon.svg /apple-touch-icon.png /version.json; do
  check "gated: $p is public" "$(status "$(get gated "$p" -o /dev/null)")" ' 200'
done
page=$(get gated /privacy/)
asset=$(grep -m1 -oE '/_astro/[^"]+\.css' <<< "$page" || true)
[ -n "$asset" ] || { echo "FAIL: no /_astro/*.css on /privacy/"; fails=$((fails + 1)); asset=/_astro/none.css; }
check 'gated: the legal pages load their css' "$(status "$(get gated "$asset")")" ' 200'

check 'gated: /privacy without its slash is not gated' "$(status "$(get gated /privacy -o /dev/null)")" ' 30[18]'
check 'gated: a precompressed file of a gated page is gated too' "$(status "$(get gated /index.html.zst -o /dev/null)")" ' 401'
r=$(get gated "//example.com/?key=$key" -o /dev/null --path-as-is)
check 'gated: the key never redirects off the site' "$r" '^location: //' '!'

# www → the bare domain, path and query kept
r=$(get gated '/privacy/?a=1' -H 'Host: www.ensydo.com')
check 'www: redirects' "$(status "$r")" ' 301'
check 'www: to the bare domain' "$r" '^location: https://ensydo.com/privacy/\?a=1$'

# Without a key: no gate
r=$(get open /)
check 'open: / is the site' "$(status "$r")" ' 200'
check 'open: indexed' "$r" '^x-robots-tag' '!'
check 'open: security headers' "$r" '^strict-transport-security: max-age=31536000'
check 'open: nosniff' "$r" '^x-content-type-options: nosniff'
check 'open: no Server header' "$r" '^server:' '!'
check 'open: a page not under the legal paths' "$(status "$(get open /docs/)")" ' 200'

# Precompressed files, the cache headers kept
r=$(get open / -o /dev/null -H 'Accept-Encoding: zstd, gzip')
check 'zstd: served' "$r" '^content-encoding: zstd'
check 'zstd: varies' "$r" '^vary: .*accept-encoding'
check 'zstd: still html' "$r" '^content-type: text/html'
check 'gzip: served' "$(get open / -o /dev/null -H 'Accept-Encoding: gzip')" '^content-encoding: gzip'
check 'none: plain' "$(get open / -o /dev/null)" '^content-encoding' '!'
r=$(get open "$asset" -o /dev/null -H 'Accept-Encoding: zstd')
check 'assets: precompressed' "$r" '^content-encoding: zstd'
check 'assets: immutable' "$r" '^cache-control: public, max-age=31536000, immutable'
check 'precompressed at build time' "$( (docker cp "$id-open:/srv/index.html.zst" - && docker cp "$id-open:/srv/index.html.gz" -) > /dev/null 2>&1 && echo yes)" 'yes'
body=$(docker exec "$id-curl" sh -c "curl -sS -H 'Accept-Encoding: zstd' http://open:8080/ | wc -c")
plain=$(docker exec "$id-curl" sh -c "curl -sS http://open:8080/ | wc -c")
check 'zstd: smaller' "$body < $plain bytes: $([ "$body" -lt "$plain" ] && echo yes)" 'yes$'

# Visit counts (Aq2zw1u5): off without ENSYDO_STATS_WEBSITE_ID, the site never waits on the tunnel
r=$(get open /stats/script.js)
check 'stats off: the script answers' "$(status "$r")" ' 200'
check 'stats off: as javascript' "$r" '^content-type: text/javascript'
check 'stats off: and is empty' "$r" '^content-length: 0'
check 'stats off: nothing else' "$(status "$(get open /stats/api/send -X POST -o /dev/null)")" ' 404'
check 'every page loads it' "$(get open /)" '<script[^>]*src="/stats/script.js"'
r=$(get stats /stats/script.js)
check 'stats on: the script has the site ID' "$r" "websiteId='test-site'"
check 'stats on: loads the tracker from here' "$r" "/stats/umami.js"
check 'stats on: never cached' "$r" '^cache-control: no-store'
check 'stats on: other paths' "$(status "$(get stats /stats/whatever -o /dev/null)")" ' 404'
check 'stats on: tunnel down, the count fails' "$(status "$(get stats /stats/api/send -X POST -o /dev/null)")" ' 50[24]'
check 'stats on: tunnel down, the site serves' "$(status "$(get stats / -o /dev/null)")" ' 200'
check 'stats on: the tunnel runs' "$(docker logs "$id-stats" 2>&1)" 'stats tunnel off|wireproxy ended' '!'

# Nothing to run but what the launcher starts (Aq2zw1u5)
check 'no shell in the image' "$(docker exec "$id-open" sh -c true 2>&1 && echo has-shell)" 'has-shell' '!'

echo
[ "$fails" = 0 ] && echo 'serve.test.sh: all green' || { echo "serve.test.sh: $fails failed"; exit 1; }
