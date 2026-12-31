#!/usr/bin/env bash
# Trial, never to land: the first drag after a simulator's start, with and without iOS's drag service
# started before it (drag-service.sh), with and without listening to iOS.
set -uo pipefail
mkdir -p "$1"; out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
. scripts/sim.sh
xcrun simctl install "$sim" build/dd/Build/Products/Debug-iphonesimulator/Ensydo.app
began=$SECONDS
n=0
case $2 in
tests-1) ways="warm stream warm-stream plain" ;;
tests-2) ways="warm-stream plain warm stream" ;;
tests-3) ways="plain warm stream warm-stream" ;;
*) ways="stream warm-stream plain warm" ;;
esac
round() {
  local way=$1 idle=${2:-0} before= says= rec= first
  n=$((n + 1))
  xcrun simctl shutdown "$sim"; sleep 3
  sudo purge || true
  xcrun simctl boot "$sim"
  scripts/settle.sh >/dev/null 2>&1 || true
  rm -f /tmp/ensydo-touches.json /tmp/ensydo-focus.json /tmp/ensydo-redraws.json
  case $way in *stream)
    xcrun simctl spawn "$sim" log stream --level debug --style compact --predicate 'process == "druid" OR
      (process == "Ensydo" AND eventMessage CONTAINS[c] "keyboard") OR
      ((process == "Ensydo" OR process == "SpringBoard") AND
        (category CONTAINS[c] "drag" OR subsystem CONTAINS[c] "drag"))' </dev/null >"$out/says-$n.txt" 2>&1 &
    says=$!;;
  esac
  case $way in warm*)
    before=$(scripts/drag-service.sh 2>"$out/started.txt") || { echo " | $n $way: DRUID DIDN'T START"; exit 1; }
    sed "s/^/ | $n $way: /" "$out/started.txt" ;;
  *) [ -z "$(scripts/drag-service.sh running)" ] || echo " | $n $way: NOT COLD" ;;
  esac
  if [ "$idle" -gt 0 ]; then
    sleep "$idle"
    echo " | $n $way: after $idle s idle: before $before, now $(scripts/drag-service.sh running)"
  fi
  xcrun simctl io "$sim" recordVideo --codec h264 --force "$out/$n-$way.mp4" </dev/null 2>/dev/null &
  rec=$!
  xcodebuild test-without-building -xctestrun "$(scripts/products.sh tests)" -derivedDataPath build/dd \
    -destination "id=$sim" -parallel-testing-enabled NO -collect-test-diagnostics never \
    -only-testing:EnsydoUITests/TourTests/testDragging >"$out/tests-$n.log" 2>&1
  local after; after=$(scripts/drag-service.sh running)
  kill -INT "$rec" 2>/dev/null; wait "$rec" 2>/dev/null
  grep -E "Test Case .*(passed|failed)|: error:|^ \| " "$out/tests-$n.log" | cut -c1-260 | sed "s/^/ | $n $way: /"
  cp /tmp/ensydo-touches.json "$out/$n-touches.json" 2>/dev/null
  cp /tmp/ensydo-redraws.json "$out/$n-redraws.json" 2>/dev/null
  [ -z "$says" ] || { kill "$says" 2>/dev/null; wait "$says" 2>/dev/null; gzip -f "$out/says-$n.txt"; }
  perl -e 'alarm 150; exec @ARGV' xcrun simctl spawn "$sim" log show --last 2m --info --debug --style compact --predicate \
    'process == "druid" AND eventMessage CONTAINS "druid launched" OR
     category CONTAINS[c] "drag" AND (process == "Ensydo" OR process == "SpringBoard")' >"$out/drag-$n-$way.txt" 2>&1 ||
    echo " | $n log show failed"
  grep -E "beginDragWithTouches|timed out|druid launched" "$out/drag-$n-$way.txt" | grep -v " log\[" | head -5 | cut -c1-170 | sed "s/^/ | $n $way: /"
  if grep -q "testDragging\]' passed" "$out/tests-$n.log"; then
    rm -f "$out/$n-$way.mp4"; r=CARRIED
  else
    r=RED
    python3 scripts/touches.py dragging | sed "s/^/ | $n $way:/"; python3 scripts/redraws.py dragging | sed "s/^/ | $n $way:/"
  fi
  echo " | RESULT $n $way: $r, druid ${before:-not running} before, ${after:-not running} after; $((SECONDS - began)) s"
}
[ "$2" != tests-4 ] || round warm 720
while :; do
  for way in $ways; do
    [ $((SECONDS - began)) -lt 2330 ] || exit 0
    round "$way"
  done
done
