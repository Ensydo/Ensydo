#!/bin/sh
# Deploy loop for the dev instance, run by the `deployer` service in compose.yaml.
# Keeps a checkout in $STATE/src; when origin/main moves, pulls the images CI built for the
# commit ($REGISTRY/ensydo:sha-<commit>, ensydo-backup:sha-<commit>; ci.yaml `image`),
# tags them ensydo:main and ensydo-backup:main and recreates the services, so ensydo-dev runs the image
# a release ships. CI pushes them a few minutes after the push: until then it waits (a newer commit
# takes over); after 30 min without them it builds them here instead. A failed deploy keeps the
# running version.
set -u
# Run from a copy: `git reset` below rewrites the original while sh is still reading it.
copy=${TMPDIR:-/tmp}/deployer.sh
if [ "$0" != "$copy" ]; then cp "$0" "$copy" && exec sh "$copy"; fi
SRC="$STATE/src"
LOG="$STATE/deploy.log"
command -v git >/dev/null || apk add -q --no-cache git
git config --global --add safe.directory "$SRC"

log() { echo "$(date -u +%FT%TZ) $*" | tee -a "$LOG"; }

# The repo to follow: the URL in $STATE/upstream when that file exists, else the checkout's origin
# as it was cloned. The cut-over to GitHub writes https://github.com/Ensydo/Ensydo.git there
# (no restart needed; writing the Gitea URL back undoes it). Main's history may be unrelated to
# the one deployed (a squash): fetch and `reset --hard` don't mind.
follow() {
  [ -s "$STATE/upstream" ] || return 0
  url=$(tr -d '[:space:]' <"$STATE/upstream") && [ -n "$url" ] || return 0
  [ "$url" = "$(git -C "$SRC" config --get remote.origin.url)" ] && return 0
  # A commit of the old repo still waiting for its images is no longer the one to wait for.
  git -C "$SRC" remote set-url origin "$url" && log "following $url" && waiting=
}
# The forge's registry and owner, from the checkout's origin (https://host/owner/repo.git ->
# host/owner; github.com -> ghcr.io), unless REGISTRY is set.
registry() {
  if [ -n "${REGISTRY:-}" ]; then echo "$REGISTRY"; return; fi
  git -C "$SRC" config --get remote.origin.url |
    tr A-Z a-z | sed -E 's#^https?://([^@/]*@)?##; s#\.git$##; s#/[^/]*$##; s#^github\.com/#ghcr.io/#'
}
follow
if [ -z "$(registry)" ]; then
  log "no registry: set REGISTRY (host/owner) or clone the repo into $SRC first"
  exit 1
fi
# ensydo:main and ensydo-backup:main for commit $1: CI's images, else (exit 2) not there yet.
images() {
  r=$(registry)
  docker pull -q "$r/ensydo:sha-$1" >>"$LOG" 2>&1 &&
    docker pull -q "$r/ensydo-backup:sha-$1" >>"$LOG" 2>&1 || return 2
  docker tag "$r/ensydo:sha-$1" ensydo:main && docker tag "$r/ensydo-backup:sha-$1" ensydo-backup:main
}
# The same built here, for a commit CI didn't build.
build_here() {
  docker build -q --build-arg VERSION="$1" \
    --build-arg BUILD="$("$SRC/dev/build-number" "$1")" -t ensydo:main "$SRC" >>"$LOG" 2>&1 &&
    docker build -q --target backup -t ensydo-backup:main "$SRC" >>"$LOG" 2>&1
}

# Starts the new version; `app` waits for `backup`'s dump at its start (compose.yaml).
up() {
  flock "$STATE/app.lock" docker compose -f "$SRC/deploy/compose.yaml" up -d --remove-orphans app backup >>"$LOG" 2>&1
}

deployed=$(cat "$STATE/deployed" 2>/dev/null || true)
while :; do
  follow
  if git -C "$SRC" fetch -q origin main 2>>"$LOG"; then
    head=$(git -C "$SRC" rev-parse origin/main)
    if [ "$head" != "$deployed" ]; then
      images "$head"
      got=$?
      if [ $got = 2 ]; then
        # The first commit still waiting for its images stays the one we wait for: with pushes
        # every few minutes, waiting for the newest each time would never deploy anything. Its
        # images (or the newest commit's, whichever come first) go out, then the loop moves on.
        if [ -z "${waiting:-}" ]; then
          log "waiting for CI's images of $head"
          waiting=$head
          since=$(date +%s)
        elif [ "$waiting" != "$head" ] && images "$waiting"; then
          head=$waiting
          got=0
        fi
      fi
      if [ $got = 2 ]; then
        if [ $(($(date +%s) - since)) -lt 1800 ]; then
          sleep 60
          continue
        fi
        log "no CI images of $waiting or $head after 30 min, building $head here"
      fi
      waiting=
      log "deploying $head"
      previous=$(git -C "$SRC" rev-parse HEAD)
      git -C "$SRC" reset -q --hard "$head"
      if { [ $got = 0 ] || build_here "$head"; } && { up || { log "up failed, trying again in 60 s" && sleep 60 && up; }; }; then
        deployed=$head
        echo "$head" >"$STATE/deployed"
        log "deployed $head"
        docker image prune -f >/dev/null 2>&1
        if [ -n "$previous" ] && ! git -C "$SRC" diff --quiet "$previous" "$head" -- deploy; then
          # deploy/ changed: a helper container recreates this one if its config changed
          # (doing it from in here would kill the command halfway) and restarts `backup` for its
          # script, and exiting restarts this loop with the new script
          # (restart: unless-stopped).
          log "deploy/ changed, restarting the deployer"
          docker run -d --rm -v /run/user/1000/docker.sock:/var/run/docker.sock \
            -v "$STATE:$STATE" docker:28-cli \
            sh -c "sleep 5 && docker compose -f '$SRC/deploy/compose.yaml' up -d deployer && docker compose -f '$SRC/deploy/compose.yaml' restart backup" >/dev/null
          exit 0
        fi
      else
        # `up` may have removed the old app before failing (when `backup` wasn't healthy, the new
        # app stayed Created and ensydo-dev answered 502).
        if [ -n "$(docker compose -f "$SRC/deploy/compose.yaml" ps -q --status running app 2>/dev/null)" ]; then
          log "deploy of $head failed, keeping the running version"
        else
          log "deploy of $head failed and app is not running: ensydo-dev is down"
        fi
        deployed=$head # don't retry the same commit every minute
      fi
    fi
  else
    log "fetch failed"
  fi
  sleep 60
done
