# The simulator the scripts share (sourced): `$sim` is its id, booting if it wasn't
# (ENSYDO_SIM_BOOT=no leaves it off: a build only names it). An iPad's name goes without its chip,
# which changes with Xcode: "iPad Pro 11-inch".
name=${ENSYDO_SIM:-iPhone 17 Pro}
sim=$(xcrun simctl list devices available | grep -m1 "^ *$name \(([^)]*) \)\{0,1\}([0-9A-F-]\{36\})" | grep -oE '[0-9A-F-]{36}' || true)
if [ -z "$sim" ]; then
  echo "no simulator \"$name\"; there are:" >&2
  xcrun simctl list devices available >&2
  exit 1
fi
if [ "${ENSYDO_SIM_BOOT:-yes}" != no ]; then xcrun simctl boot "$sim" 2>/dev/null || true; fi
