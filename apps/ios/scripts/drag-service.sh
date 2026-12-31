#!/usr/bin/env bash
# Starts the simulator's own drag service (druid), and is red when it doesn't come. iOS starts it only
# as something is dragged for the first time, and gives that drag up after 2.2 s: on a busy Mac the
# service takes that long to start. An app can't do anything about it, and only a simulator's very first
# drag is lost so. Prints the service's process.
#
#   apps/ios/scripts/drag-service.sh [running]    `running`: only prints its process, if there's one
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/sim.sh
service=com.apple.DragUI.druid
running() {
  xcrun simctl spawn "$sim" launchctl list |
    awk -v service="$service" '$3 == service && $1 ~ /^[0-9]+$/ { print $1 }'
}
if [ "${1:-}" = running ]; then
  running
  exit
fi
SECONDS=0
xcrun simctl spawn "$sim" launchctl start "$service"
for _ in {1..60}; do
  process=$(running)
  if [ -n "$process" ]; then
    echo "iOS's drag service came within $((SECONDS + 1)) s" >&2
    echo "$process"
    exit
  fi
  sleep 0.5
done
echo "iOS's drag service didn't start: the first drag could be lost" >&2
exit 1
