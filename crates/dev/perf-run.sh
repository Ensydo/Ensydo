#!/usr/bin/env bash
# Runs two builds of the performance guard's scale tests (perf-build.sh) in turns on this machine
# and appends what each measured to its file, which perf-check.mjs compares (it takes the median
# time of each key). Both see the same machine, and which goes first changes every round, so a
# slow runner or one slowing down meanwhile counts for both. One test at a time.
#   perf-run.sh <tests> <measured.jsonl> <other tests> <its measured.jsonl>
set -euo pipefail
[ $# = 4 ] || { echo 'usage: perf-run.sh <tests> <out> <other tests> <its out>' >&2; exit 2; }
chmod +x "$1"/* "$3"/* # (artifacts don't keep the mode)
rm -f "$2" "$4"

measure() { # <tests> <out> <test> <its arguments...>
  local program=$1/$3 out=$2
  shift 3
  PERF_OUT="$out" "$program" "$@" --nocapture --test-threads 1
}

in_turns() { # <rounds> <test> <its arguments...>
  local rounds=$1 round
  shift
  for ((round = 1; round <= rounds; round++)); do
    echo "== $1, round $round of $rounds"
    if ((round % 2)); then
      measure "$now" "$now_out" "$@"
      measure "$other" "$other_out" "$@"
    else
      measure "$other" "$other_out" "$@"
      measure "$now" "$now_out" "$@"
    fi
  done
}

now=$1 now_out=$2 other=$3 other_out=$4
in_turns 6 view_scale a_change_by_account_size --ignored --exact
# (A minute and a half a run, with rounds of its own; three, so that one slow round isn't half the median.)
in_turns 3 screens_scale a_change_to_the_screens_by_account_size --ignored --exact
in_turns 8 cold_start cold_start_at_scale --exact
in_turns 8 memory --ignored
