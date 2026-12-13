# The smoke run's steps (sourced by smoke.sh, which has adb, tap, see, shot, type_text).
# With SMOKE_SERVER/SMOKE_EMAIL/SMOKE_PASSWORD (an account the Rust e2e test made, with a list
# "Spike"): signs in, adds a task in the app and syncs; the CI job then checks the server has it.
adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
see "Sign in"
shot 01-start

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
  see "Spike"
  shot 03-signed-in
  tap Spike
  see "Renamed on A"
  shot 04-list
  tap new-task
  type_text "Added on the phone"
  tap add-task
  see "Added on the phone"
  see "Synced"
  shot 05-added
fi
