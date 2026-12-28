#!/usr/bin/env bash
# Waits until the simulator has started and left the machine some rest: for its first minutes it
# takes the whole of it, and a test's waits would run out. Once started, it goes on after four minutes
# even without the rest.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/sim.sh
xcrun simctl bootstatus "$sim" -b >/dev/null
echo "started after $SECONDS s"
quiet=0
while [ "$SECONDS" -lt 240 ] && [ "$quiet" -lt 2 ]; do
  # The second sample: the first counts from the start of the machine.
  idle=$(top -l 2 -s 5 -n 0 | awk '/^CPU usage/ { idle = $7 } END { print int(idle) }')
  echo "$SECONDS s: $idle % idle"
  if [ "$idle" -ge 50 ]; then quiet=$((quiet + 1)); else quiet=0; fi
done
