#!/usr/bin/env bash
# mem-limit.sh <command…>: runs a command in CI with all its processes in a memory limit of their
# own, so that one that needs too much is killed and the job says so. Without it the whole machine
# runs out: the runner stops answering, no time limit fires, and the job hangs for as long as GitHub
# waits, with no log (native / unit on 29 Dec: 49 minutes, xDzlhfj8).
#
# The limit is the machine's memory less 2.5 GB for the runner and the system (MEM_LIMIT_MB sets
# another), without swap: a machine that swaps looks as stuck as one that hangs. Prints what's used
# once a minute and the most at the end. Once something is killed it says so and ends the rest. Exits
# with the command's code, or 137 when something was killed although the command passed. Where there's no systemd or sudo (a laptop), it only runs the
# command.
set -uo pipefail
[ $# -ge 1 ] || { echo "usage: mem-limit.sh <command…>" >&2; exit 2; }

if [ "${MEM_LIMIT_INSIDE:-}" != 1 ]; then
  if ! sudo -n systemd-run --quiet --scope true >/dev/null 2>&1; then
    echo "mem-limit: no systemd or sudo here, running without a limit"
    exec "$@"
  fi
  mb=${MEM_LIMIT_MB:-$(awk '/^MemTotal/ { print int($2 / 1024) - 2560 }' /proc/meminfo)}
  echo "mem-limit: $mb MB for: $1"
  # sudo drops the environment (GitHub's, sudo-rs, can't be told to keep it), so it goes in a file
  # only this user can read. The command itself runs as this user again (--uid).
  # OOMPolicy: only the process that's killed ends, else systemd stops this script too, before it
  # can say why.
  vars=$(mktemp)
  export -p >"$vars"
  exec sudo -n systemd-run --quiet --scope --uid="$(id -u)" --gid="$(id -g)" \
    -p "MemoryMax=${mb}M" -p MemorySwapMax=0 -p OOMPolicy=continue -- \
    env MEM_LIMIT_INSIDE=1 "MEM_LIMIT_MB=$mb" "MEM_LIMIT_ENV=$vars" "$0" "$@"
fi
if [ -n "${MEM_LIMIT_ENV:-}" ]; then
  mb=$MEM_LIMIT_MB
  unset SUDO_COMMAND SUDO_USER SUDO_UID SUDO_GID
  # shellcheck disable=SC1090
  . "$MEM_LIMIT_ENV"
  rm -f "$MEM_LIMIT_ENV"
  unset MEM_LIMIT_ENV
  MEM_LIMIT_MB=$mb
fi
unset MEM_LIMIT_INSIDE

cg=${MEM_LIMIT_CGROUP:-/sys/fs/cgroup$(sed -n 's/^0:://p' /proc/self/cgroup)}
mb() { echo $(($1 / 1048576)); }
# Processes' own memory: files the kernel keeps in memory count towards the limit too, but it drops
# those before it kills.
own() { awk '$1 == "anon" { print $2 }' "$cg/memory.stat" 2>/dev/null || true; }
biggest() {
  # shellcheck disable=SC2046
  ps -o rss=,comm= -p "$(paste -sd, "$cg/cgroup.procs" 2>/dev/null)" 2>/dev/null |
    sort -rn | head -4 | awk '{ printf "%s%s %d", (NR > 1 ? ", " : ""), $2, $1 / 1024 }'
}
killed() { awk '$1 == "oom_kill" && $2 > 0 { print $2 }' "$cg/memory.events" 2>/dev/null; }
say_killed() {
  echo "::error::Out of memory: $1 process(es) killed at the limit of $MEM_LIMIT_MB MB (dev/mem-limit.sh). What failed after that is a consequence."
}
top=$(mktemp)
said=$(mktemp -u)
(
  n=0
  most=0
  while sleep 2 >/dev/null 2>&1; do
    # Ends the rest at once: Gradle would first finish the other processes' tests, and one that
    # waited for the killed one would hang until the step's time limit.
    k=$(killed)
    if [ -n "$k" ]; then
      say_killed "$k"
      touch "$said"
      while read -r p; do
        case $p in "$$" | "$BASHPID") ;; *) kill -KILL "$p" 2>/dev/null ;; esac
      done <"$cg/cgroup.procs"
      exit
    fi
    now=$(own)
    [ -n "$now" ] || continue
    if [ "$now" -gt "$most" ]; then
      most=$now
      echo "$(mb "$most") MB ($(biggest))" >"$top"
    fi
    n=$((n + 1))
    [ $((n % 30)) = 0 ] && echo "mem-limit: $(mb "$now") MB of $MEM_LIMIT_MB in use ($(biggest))"
  done
) &
watch=$!
"$@"
code=$?
kill "$watch" 2>/dev/null
wait "$watch" 2>/dev/null

k=$(killed)
[ -s "$top" ] && echo "mem-limit: at most $(cat "$top") of $MEM_LIMIT_MB MB"
if [ -n "$k" ]; then
  [ -e "$said" ] || say_killed "$k"
  [ "$code" = 0 ] && code=137
fi
rm -f "$top" "$said"
exit "$code"
