# shellcheck shell=bash
# What the release round's three emulator runs share (test branch only), on top of lib.sh.
report() { echo "$*" | tee -a "$OUT/result.txt"; if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $*" >> "$GITHUB_STEP_SUMMARY"; fi; }

finish() {
  local code=$?
  if timeout 10 adb get-state > /dev/null 2>&1; then
    timeout 60 adb logcat -d -b main,system,crash > "$OUT/logcat.txt" 2>/dev/null || true
    shot zz-last 2>/dev/null || true
  fi
  touch "$OUT/logcat.txt"
  if [ "$code" -ne 0 ]; then
    local last="$OUT/ui-missing.xml"
    [ -s "$last" ] || last="$OUT/ui.xml"
    if [ -s "$last" ]; then
      echo "the screen showed:"
      python3 "$SMOKE/uitexts.py" "$last" || true
    fi
    echo "the app's warnings:"
    grep -E " [WE] Ensydo[A-Za-z]* *:" "$OUT/logcat.txt" | tail -40 || true
    echo "the driver's last steps:"
    grep -E " [DI] EnsydoDriver *:" "$OUT/logcat.txt" | tail -40 || true
  fi
  if grep -q "FATAL EXCEPTION" "$OUT/logcat.txt"; then
    echo "the app crashed:"
    grep -A 30 "FATAL EXCEPTION" "$OUT/logcat.txt" | head -60
    code=1
  fi
  timeout 20 adb emu kill > /dev/null 2>&1 || true
  exit $code
}
trap finish EXIT
restart() { adb shell am force-stop "$PKG"; adb shell am start -W -n "$PKG/.MainActivity" > /dev/null; }
add_task() { tap new-task; fill new-task-input "$1"; tap new-task-save; see "$1"; }
cleared() {
  adb shell am force-stop "$PKG"
  adb shell pm clear "$PKG" > /dev/null
  adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
  see 'resource-id="start-go"'
}
tap_re() {
  local end=$((SECONDS + ${2:-30})) at
  while [ "$SECONDS" -lt "$end" ]; do
    dump > "$OUT/ui.xml"
    at=$(python3 - "$OUT/ui.xml" "$1" <<'PY'
import html, re, sys
xml = open(sys.argv[1], encoding="utf-8").read()
want = re.compile(sys.argv[2], re.I)
for m in re.finditer(r"<node [^>]*>", xml):
    a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
    if a.get("enabled") == "false":
        continue
    if any(want.fullmatch(html.unescape(a.get(k, ""))) for k in ("text", "content-desc", "resource-id")):
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", a["bounds"]))
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
PY
)
    if [ -n "$at" ]; then
      # shellcheck disable=SC2086 # "x y"
      adb shell input tap $at
      return 0
    fi
    sleep 1
  done
  echo "not found: /$1/" >&2
  cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
  return 1
}
has_re() { dump > "$OUT/ui.xml"; python3 - "$OUT/ui.xml" "$1" <<'PY'
import html, re, sys
xml = open(sys.argv[1], encoding="utf-8").read()
want = re.compile(sys.argv[2], re.I)
for m in re.finditer(r"<node [^>]*>", xml):
    a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
    if any(want.fullmatch(html.unescape(a.get(k, ""))) for k in ("text", "content-desc", "resource-id")):
        sys.exit(0)
sys.exit(1)
PY
}
share_file() { # <file> <type>
  local name id
  name=$(basename "$1")
  adb push "$1" "/sdcard/Download/$name" > /dev/null
  adb shell content call --uri content://media --method scan_file --arg "/storage/emulated/0/Download/$name" > /dev/null || true
  for _ in $(seq 1 20); do
    id=$(adb shell "content query --uri content://media/external/file --projection _id --where \"_display_name='$name'\"" | tr -d '\r' | sed -n 's/.*_id=\([0-9]*\).*/\1/p' | head -1)
    [ -n "$id" ] && break
    sleep 1
  done
  [ -n "$id" ] || { echo "the phone doesn't list $name" >&2; return 1; }
  adb shell am start -W -n "$PKG/.MainActivity" -a android.intent.action.SEND -t "$2" \
    -d "content://media/external/file/$id" --eu android.intent.extra.STREAM "content://media/external/file/$id" \
    --grant-read-uri-permission > /dev/null
  see "$name"
  sleep 5
  shot "01-shared-$name"
}
fail() { echo "$*" >&2; cp "$OUT/ui.xml" "$OUT/ui-missing.xml" 2>/dev/null || true; exit 1; }
boot() {
  boot_emulator
  local s
  for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $s 0; done
}
offline() { adb shell cmd connectivity airplane-mode enable; sleep 3; adb shell cmd connectivity airplane-mode | grep -q enabled; }
online() { adb shell cmd connectivity airplane-mode disable; }
# A new account made in the app, from its start screen: sets new_email and password. With
# "offline" the network goes while the recovery key shows, before the app is entered.
sign_up() {
  local keyed='' tapped=0 asked='' there='' end
  [ -n "${password:-}" ] || password="Smoke$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
  export ENSYDO_PASSWORD=$password
  open_sign_in
  fill signin-server "$app_server"
  hide_keyboard
  tap signin-mode
  new_email="smoke-new-$(date +%s)-$RANDOM@example.test"
  fill signin-email "$new_email"
  fill signin-password "$password" secret
  end=$((SECONDS + 300))
  while [ "$SECONDS" -lt "$end" ]; do
    dump > "$OUT/ui.xml"
    if grep -q 'resource-id="signin-error"' "$OUT/ui.xml"; then
      fail "sign-up failed: $(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" signin-error text)"
    elif grep -q 'resource-id="rk-key"' "$OUT/ui.xml"; then
      keyed=1
      [ "${1:-}" != offline ] || offline
      tap rk-next
    elif grep -q 'resource-id="local-tasks-add"' "$OUT/ui.xml"; then
      asked=1
      tap local-tasks-add
    elif grep -q 'resource-id="signup-submit"' "$OUT/ui.xml" && [ "$SECONDS" -ge "$tapped" ]; then
      tap signup-submit
      tapped=$((SECONDS + 60))
    elif [ -n "$keyed" ] && grep -q 'resource-id="new-task"' "$OUT/ui.xml"; then
      there=1
      break
    fi
    sleep 2
  done
  [ -n "$there" ] || fail "the new account never opened"
  echo "signed up (asked about the phone's tasks: ${asked:-no})"
}
# A second device for the account $1, in a home of its own.
second_device() {
  export XDG_CONFIG_HOME="$OUT/cli-home/$RANDOM$RANDOM"
  mkdir -p "$XDG_CONFIG_HOME"
  "${cli[@]}" login "$host_server" "$1" < /dev/null
}
one_inbox() {
  "${cli[@]}" lists --json > "$OUT/cli-lists.json"
  local n
  n=$(python3 -c 'import json,sys; print(sum(1 for l in json.load(open(sys.argv[1])) if l["inbox"]))' "$OUT/cli-lists.json")
  "${cli[@]}" lists
  [ "$n" = 1 ] || fail "the account has $n Inboxes, not one"
}
# Each title in "$@" once on the second device.
once_each() {
  "${cli[@]}" ls > "$OUT/cli-ls.txt"
  local t n
  for t in "$@"; do
    n=$(grep -cF "$t" "$OUT/cli-ls.txt" || true)
    [ "$n" = 1 ] || { cat "$OUT/cli-ls.txt" >&2; fail "the second device lists \"$t\" $n times, not once"; }
  done
}
# The file $1 of the task whose title holds $2, from the server on the second device, byte for byte.
same_file() {
  local f=$1 id
  for _ in $(seq 1 60); do
    id=$("${cli[@]}" ls --json 2>/dev/null | python3 -c 'import json,sys
print(next((t["id"] for t in json.load(sys.stdin) if sys.argv[1] in t.get("title","")),""))' "$2" || true)
    if [ -n "$id" ] && "${cli[@]}" file "$id" "$f" --out "$OUT/got-$f" --force > /dev/null 2> "$OUT/cli-file.txt"; then
      cmp "$OUT/$f" "$OUT/got-$f"
      return
    fi
    sleep 3
  done
  cat "$OUT/cli-file.txt" >&2
  fail "the second device never got $f"
}
files() { head -c 3000000 /dev/urandom > "$OUT/big.bin"; printf 'a small file\n' > "$OUT/small.txt"; }
settings_page() { # <section>
  tap nav-browse
  sleep 1
  tap account-open
  sleep 1
  tap open-settings
  sleep 1
  tap "settings-section-$1"
  sleep 1
}
# Until the row tagged $1 lies clear of the page's head and the bar at the bottom.
scroll_to() {
  local at
  for _ in $(seq 1 15); do
    dump > "$OUT/ui.xml"
    at=$(python3 "$SMOKE/uifind.py" "$OUT/ui.xml" "$1")
    at=${at#* }
    if [ -n "$at" ] && [ "$at" -gt 400 ] && [ "$at" -lt 2060 ]; then return 0; fi
    if [ -n "$at" ] && [ "$at" -le 400 ]; then adb shell input swipe 540 1000 540 1400 400; else adb shell input swipe 540 1700 540 1200 400; fi
    sleep 1
  done
  return 1
}
# What the settings row tagged $1 says: every text inside its bounds.
row() {
  dump > "$OUT/ui.xml"
  python3 - "$OUT/ui.xml" "$1" <<'PY'
import html, re, sys
nodes = [dict(re.findall(r'([\w-]+)="([^"]*)"', m)) for m in re.findall(r"<node [^>]*>", open(sys.argv[1], encoding="utf-8").read())]
box = lambda a: list(map(int, re.findall(r"\d+", a["bounds"])))
at = next((box(a) for a in nodes if a.get("resource-id") == sys.argv[2]), None)
if at:
    inside = [a for a in nodes if (b := box(a))[0] >= at[0] and b[1] >= at[1] and b[2] <= at[2] and b[3] <= at[3]]
    print(" / ".join(dict.fromkeys(html.unescape(a["text"]) for a in inside if a.get("text"))))
PY
}
