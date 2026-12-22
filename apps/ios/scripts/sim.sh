# The simulator the scripts share (sourced): `$sim` is its id, booting if it wasn't.
name=${ENSYDO_SIM:-iPhone 17 Pro}
sim=$(xcrun simctl list devices available | grep -m1 "^ *$name (" | grep -oE '[0-9A-F-]{36}' || true)
if [ -z "$sim" ]; then
  echo "no simulator \"$name\"; there are:" >&2
  xcrun simctl list devices available >&2
  exit 1
fi
xcrun simctl boot "$sim" 2>/dev/null || true
