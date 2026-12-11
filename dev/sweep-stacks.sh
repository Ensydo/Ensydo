#!/bin/sh
# dev/sweep-stacks.sh: removes the Compose stacks and networks killed CI jobs left on this Docker.
#
# Every e2e/motion/visual/site/selfhost/dev-check job starts a Compose project of its own (one
# network each, besides act_runner's per-job network) and takes it down at its end. A job that's
# cancelled, preempted, times out or dies with its host (a runner's machine switched off) never gets
# there: act_runner removes only its job container, so the project's containers keep running (or
# come back stopped after a reboot) and its network stays. Docker's default address pools hold
# ~31 networks; with none left, "all predefined address pools have been fully subnetted" turns
# CI jobs red (uNoqkNW9).
# Every such job runs this before it starts its stack:
#   - projects of CI jobs (names below, with a run id) whose newest container was created
#     SWEEP_STALE_HOURS (5) or more ago: no job runs that long (the longest timeout is 240 min),
#     so their job is gone. Containers and anonymous volumes. Dev check's projects
#     (ensydo-devcheck-<run>…-<label>) after SWEEP_DEVCHECK_HOURS (2): each lives within one
#     dev-check.yaml step (95 min at most), and a killed shard's 4-7 GB stack must not stay for
#     hours on a host without swap.
#   - networks of those projects, and act_runner's GITEA-ACTIONS-TASK-* job networks, that no
#     running container uses and that were created SWEEP_NET_MINUTES (60) or more ago. A live
#     job's network always has its running containers on it.
# Never touches other projects (ensydo-dev, the dev instance's `ensydo`, agents' ensydo-test-<topic> stacks).
# `todo-…`: what jobs left from before the rename to Ensydo.
# A prune service beside the runners can do the same every round, for jobs that never run.
# POSIX sh (busybox too). Always exits 0.
set -u
STALE=$(( ${SWEEP_STALE_HOURS:-5} * 3600 ))
STALE_DEVCHECK=$(( ${SWEEP_DEVCHECK_HOURS:-2} * 3600 ))
NET_AGE=$(( ${SWEEP_NET_MINUTES:-60} * 60 ))
# SWEEP_PROJECTS / SWEEP_NETWORKS (regexes) replace the patterns (dev/sweep-stacks.test.sh).
PROJECTS=${SWEEP_PROJECTS:-'^(ensydo|todo)-((e2e|e2e-main|motion|visual|shots|site|devcheck)-[0-9]+(-.*)?|test-backup-gate-tmp.*|selfhost-tmp.*)$'}
NETWORKS=${SWEEP_NETWORKS:-'^((ensydo|todo)-((e2e|e2e-main|motion|visual|shots|site|devcheck)-[0-9]+(-.*)?|test-backup-gate-tmp.*|selfhost-tmp.*)_[a-z0-9_-]+|GITEA-ACTIONS-TASK-.*)$'}

now=$(date -u +%s)
# Seconds since a Docker time ("2026-11-07 23:22:23.33 +0000 UTC" or "2026-11-07T23:22:23.33Z")
age() {
  t=$(date -u -d "$(echo "$1" | sed 's/T/ /; s/\..*//; s/Z$//; s/ [+-][0-9]\{4\}.*//')" +%s 2>/dev/null) || {
    echo 0
    return
  }
  echo $((now - t))
}

for p in $(docker ps -a --format '{{.Label "com.docker.compose.project"}}' 2>/dev/null | grep -E "$PROJECTS" | sort -u); do
  case $p in
    *-devcheck-*) stale=$STALE_DEVCHECK ;;
    *) stale=$STALE ;;
  esac
  newest=$stale
  for c in $(docker ps -aq --filter "label=com.docker.compose.project=$p"); do
    a=$(age "$(docker inspect -f '{{.Created}}' "$c" 2>/dev/null)")
    [ "$a" -lt "$newest" ] && newest=$a
  done
  [ "$newest" -lt "$stale" ] && continue
  n=$(docker ps -aq --filter "label=com.docker.compose.project=$p" | xargs -r docker rm -f -v 2>/dev/null | wc -l)
  echo "sweep: removed stale project $p ($n containers, newest $((newest / 3600)) h old)"
done

for n in $(docker network ls --format '{{.Name}}' 2>/dev/null | grep -E "$NETWORKS"); do
  set -- $(docker network inspect -f '{{len .Containers}} {{.Created}}' "$n" 2>/dev/null) || continue
  [ "${1:-1}" = 0 ] || continue
  shift
  a=$(age "$*")
  [ "$a" -ge "$NET_AGE" ] || continue
  docker network rm "$n" >/dev/null 2>&1 && echo "sweep: removed unused network $n ($((a / 60)) min old)"
done
echo "sweep: $(docker network ls -q 2>/dev/null | wc -l) networks on this Docker"
exit 0
