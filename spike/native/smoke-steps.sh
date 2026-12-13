# The smoke run's steps (sourced by smoke.sh, which has adb, tap, see, shot, type_text).
# With SMOKE_SERVER/SMOKE_EMAIL/SMOKE_PASSWORD (an account the Rust e2e test made, with a list
# "Spike"): signs in, opens "Spike" from Browse, adds a task in the app and syncs; the CI job then
# checks the server has it. Then it walks the main surfaces (the list, the + hold menu, Browse,
# Search, a task card and the card at full screen) in light and dark and screenshots each.
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see "Sign in"
shot 01-start

# The centre "x y" of a node (text, content-desc or testTag), or nothing.
at() {
  dump > "$OUT/ui.xml"
  python3 "$HERE/uifind.py" "$OUT/ui.xml" "$1"
}
back() { adb shell input keyevent KEYCODE_BACK; sleep 1; }

# A long press that stays where it went down (the + opens its menu at 450 ms and keeps it).
hold() {
  local xy
  xy=$(at "$1")
  [ -n "$xy" ] || { echo "not found: $1" >&2; return 1; }
  # shellcheck disable=SC2086 # "x y"
  adb shell input swipe $xy $xy 900
  sleep 1
}

# A quick upward swipe starting on a node (pulls a card to full screen).
swipe_up() {
  local xy x y
  xy=$(at "$1")
  [ -n "$xy" ] || { echo "not found: $1" >&2; return 1; }
  x=${xy% *}
  y=${xy#* }
  adb shell input swipe "$x" "$y" "$x" $((y > 800 ? y - 700 : 100)) 200
  sleep 1
}

tour() {
  local s=$1
  shot "10-list-$s"

  hold new-task
  see "Section"
  shot "11-plus-hold-$s"
  back

  tap nav-browse
  see "browse-Settings"
  shot "12-browse-half-$s"
  back

  tap nav-search
  see "search-field"
  shot "13-search-card-$s"
  tap search-field
  see "search-input"
  type_text "Added"
  see "search-results"
  shot "14-search-lifted-$s"
  tap search-close
  sleep 1

  tap "Added on the phone"
  see "task-title"
  shot "15-card-$s"
  swipe_up task-notes
  shot "16-card-full-$s"
  back
  sleep 1
}

if [ -n "${SMOKE_SERVER:-}" ]; then
  tap open-sign-in
  see "Server"
  tap server
  adb shell input keyevent KEYCODE_MOVE_END
  for _ in $(seq 1 40); do adb shell input keyevent KEYCODE_DEL; done
  type_text "$SMOKE_SERVER"
  tap email
  type_text "$SMOKE_EMAIL"
  tap password
  type_text "$SMOKE_PASSWORD"
  shot 02-sign-in
  tap sign-in
  see "nav-browse"

  tap nav-browse
  see "Spike"
  shot 03-browse
  tap Spike
  sleep 2
  shot 04-list

  tap new-task
  see "task-title"
  tap task-title
  type_text "Added on the phone"
  shot 05-new-task
  tap add-task
  see "Added on the phone"
  tap list-more
  see "Saved and synced"
  shot 06-synced
  back

  adb shell cmd uimode night no
  sleep 2
  tour light
  adb shell cmd uimode night yes
  sleep 3
  see "Added on the phone"
  tour dark
  adb shell cmd uimode night no
fi
