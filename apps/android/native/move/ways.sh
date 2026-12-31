# shellcheck shell=bash
# Every way into an account after the switch (EHKDBskl), cases of move.sh, which sources this: against
# today's server and the ones in ways.yaml. Not in move.sh's own list: name them in MOVE_CASES
# (`servers revoked twostep givenup kept browser invited unsynced clock reset passkey behind`, about 35 minutes together).

ways() { docker compose -p ensydo-ways -f "$MOVE/ways.yaml" "$@"; }
# From here on the phone's http://localhost:8080 is this server of ways.yaml, and so is the CLI's.
serve() {
  # The cases after this one get today's again.
  home_server=${home_server:-$host_server}
  # shellcheck disable=SC2064 # as it is now
  trap "host_server=$home_server; network on" EXIT
  ways up -d --wait db > /dev/null
  ways exec -T db createdb -U ensydo "$1" 2> /dev/null || true
  ways up -d --wait "$1" > /dev/null
  host_server=http://127.0.0.1:$(ways port "$1" 8080 | sed 's/.*://')
  export SMOKE_HOST_SERVER=$host_server
  network on
  echo "the server is now $1: $(curl -sf "$host_server/api/version" || true)"
}
# What must never be in the log: the end of move.sh looks for each.
secret() { printf '%s\n' "$@" >> "$OUT/apks/secrets"; }

account() {
  new_account
  secret "$password" "$(tr -d '\n' < "$XDG_CONFIG_HOME/ensydo/recovery-key")"
}

# This app on a phone that never had the old one.
bare() {
  network on
  fresh native
  dressed
  open_native
  see 'resource-id="start-login"' 120
}
# Like `see`, without giving up at the sign-in's error: the last try's may still be there.
comes() {
  local end=$((SECONDS + ${2:-60}))
  while [ "$SECONDS" -lt "$end" ]; do
    dump > "$OUT/ui.xml"
    ! grep -qF "$1" "$OUT/ui.xml" || return 0
    sleep 1
  done
  echo "never came: $1" >&2
  cp "$OUT/ui.xml" "$OUT/ui-missing.xml"
  return 1
}
says() { # <tag> <words>: this part of the screen says this
  comes "resource-id=\"$1\"" 60
  python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" "$1" text | grep -F "$2" || {
    echo "$1 says: $(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" "$1" text)" >&2
    return 1
  }
}
hasnt() { # on the list, once it's there
  comes 'resource-id="new-task"'
  ! grep -qF "$1" "$OUT/ui.xml" || { echo "it still shows: $1" >&2; return 1; }
}
log_out() {
  tap nav-browse
  tap account-open
  tap logout
  tap logout-ask-confirm
  comes 'resource-id="start-login"' 60
}
write_task() {
  tap new-task
  fill new-task-input "$1"
  tap new-task-save
  comes "$1"
}
once() {
  [ "$("${cli[@]}" ls | grep -cF "$1")" -eq 1 ] || { echo "not there once: $1" >&2; return 1; }
}
# The second device's own calls: <method> <path> [<JSON>].
api_call() {
  local token
  token=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["token"])' "$XDG_CONFIG_HOME/ensydo/session.json")
  curl -sf -X "$1" "$host_server$2" -H "authorization: Bearer $token" -H 'content-type: application/json' ${3:+-d "$3"}
}
json() { python3 -c 'import json,sys; print(eval(sys.argv[1], {"d": json.load(sys.stdin)}))' "$1"; }
# The recovery key of an account just made in the app: typed in again as its page asks.
keyed() {
  local key
  comes 'resource-id="rk-key"' 180
  heard "$1-key" 9
  dump > "$OUT/ui.xml"
  key=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" rk-key text | tr '\n' '-')
  [ "${#key}" -gt 20 ] || { echo "no recovery key to read" >&2; return 1; }
  secret "${key%-}"
  tap rk-next
  fill rk-confirm "${key%-}"
  tap rk-save
}
# After an account was made in the app: its recovery key, then its list.
made() {
  keyed "$1"
  comes 'resource-id="new-task"' 60
  dump > "$OUT/ui.xml"
  ! grep -q 'resource-id="guide-skip"' "$OUT/ui.xml" || tap guide-skip
}
# Get started, without an account.
starts() {
  tap start-go
  # The tour's first hint takes the first tap.
  tap guide-skip
  comes 'resource-id="new-task"' 60
}
# The CLI as the second device of an account made in the app.
cli_signs_in() {
  export XDG_CONFIG_HOME="$OUT/cli-home/$1"
  mkdir -p "$XDG_CONFIG_HOME"
  "${cli[@]}" login "$host_server" "$2" < /dev/null
}

# A server nobody has updated yet: the old app's account goes on there after the update, and the new app
# logs in and signs up there.
case_servers() {
  local version
  for version in v0.715.0 v0.700.0; do
    serve "$version"
    account
    "${cli[@]}" add "Task from the CLI"
    fresh released
    old sign-in "$email"
    old add "Not synced yet"
    update
    open_native
    logged "moved, unreadable 0" 180
    see "Not synced yet"
    no_sign_in
    cli_sees "Not synced yet"
    "${cli[@]}" add "Added after the update"
    see "Added after the update" 150
    shot "servers-$version-moved"
    log_out
    sign_in "" "Added after the update"
    log_out
    open_sign_in
    use_server
    tap signin-mode
    email="ways-$(date +%s)-$RANDOM@example.test"
    fill signin-email "$email"
    fill signin-password "$password" secret
    tap signup-submit
    made "servers-$version"
    write_task "Made in a new account"
    shot "servers-$version-signed-up"
    cli_signs_in "$version" "$email"
    cli_sees "Made in a new account"
  done
}

# A phone out of use for long, with the oldest release there is: its server was updated meanwhile and syncs
# with it no more, so what's written on it stays there. Then the update: nobody signs in, and all of it goes.
case_behind() {
  serve v0.700.0
  account
  "${cli[@]}" add "Task from the CLI"
  fresh oldest
  old sign-in "$email"
  old add --online "Synced long ago"
  cli_sees "Synced long ago"
  ways stop v0.700.0
  serve updated
  cli_signs_in behind "$email"
  old add --online "Not synced yet"
  # Long enough for it to have gone, had the server taken it.
  sleep 15
  "${cli[@]}" ls > "$OUT/behind.txt"
  grep -F "Synced long ago" "$OUT/behind.txt"
  ! grep -F "Not synced yet" "$OUT/behind.txt" || { echo "the server still syncs with the oldest release" >&2; return 1; }
  "${cli[@]}" add "Added while it was away"
  update
  open_native
  logged "moved, unreadable 0" 180
  see "Not synced yet"
  see "Synced long ago"
  no_sign_in
  cli_sees "Not synced yet"
  see "Added while it was away" 150
  once "Not synced yet"
  once "Synced long ago"
  shot behind
}

# The session ended on another device before the phone updated: it asks to log in again, and what had never
# synced comes along.
case_revoked() {
  account
  "${cli[@]}" add "Task from the CLI"
  fresh released
  old sign-in "$email"
  old add "Not synced yet"
  api_call DELETE /api/sessions
  network on
  update
  open_native
  logged "moved, unreadable 0" 180
  comes 'resource-id="start-login"' 120
  shot revoked
  heard revoked 8
  sign_in "" "Not synced yet"
  see "Task from the CLI"
  shot revoked-back
  cli_sees "Not synced yet"
  once "Not synced yet"
}

# Two-step sign-in: a wrong code, the right one, a backup code, and that one again.
case_twostep() {
  local key codes backup
  account
  "${cli[@]}" add "Task from the CLI"
  key=$(api_call POST /api/two-step/setup '{}' | json 'd["secret"]')
  # The step before this one: the app's own is then still unused.
  codes=$(api_call POST /api/two-step/confirm "{\"code\":\"$("$MOVE/totp.py" "$key" -1)\"}")
  backup=$(json 'd["codes"][0]' <<< "$codes")
  secret "$key" "$backup"
  bare
  sign_in "" 'resource-id="signin-code"'
  shot twostep
  heard twostep 8
  fill_code signin-code 000000
  says signin-error "That code doesn"
  shot twostep-wrong
  fill_code signin-code "$("$MOVE/totp.py" "$key")"
  comes "Task from the CLI" 120
  log_out
  sign_in "" 'resource-id="signin-code"'
  tap signin-code-other
  comes 'resource-id="backup-code-page"'
  fill signin-code "$backup"
  shot twostep-backup
  tap signin-code-submit
  comes "Task from the CLI" 120
  log_out
  sign_in "" 'resource-id="signin-code"'
  tap signin-code-other
  comes 'resource-id="backup-code-page"'
  fill signin-code "$backup"
  tap signin-code-submit
  says signin-error "That backup code doesn"
  shot twostep-used
}

# Back while the server still checks a two-step code, then Get started: the app opens without an account,
# and the answer that comes after all signs nobody in.
case_givenup() {
  local key
  serve v0.715.0
  # shellcheck disable=SC2064 # as it is now
  trap "ways unpause v0.715.0 > /dev/null 2>&1 || true; host_server=$home_server; network on" EXIT
  account
  "${cli[@]}" add "Task from the CLI"
  key=$(api_call POST /api/two-step/setup '{}' | json 'd["secret"]')
  secret "$key"
  api_call POST /api/two-step/confirm "{\"code\":\"$("$MOVE/totp.py" "$key" -1)\"}" > /dev/null
  bare
  sign_in "" 'resource-id="signin-code"'
  # It takes the code and doesn't answer.
  ways pause v0.715.0
  fill_code signin-code "$("$MOVE/totp.py" "$key")"
  comes 'resource-id="signin-code"'
  ! grep -q 'resource-id="signin-error"' "$OUT/ui.xml" || { echo "the code was answered already" >&2; return 1; }
  shot givenup-checking
  for _ in 1 2 3; do
    device input keyevent BACK
    sleep 2
    dump > "$OUT/ui.xml"
    ! grep -q 'resource-id="start-go"' "$OUT/ui.xml" || break
  done
  shot givenup-back
  starts
  write_task "Made without an account"
  ways unpause v0.715.0
  sleep 15
  hasnt "Task from the CLI"
  see "Made without an account"
  shot givenup
}

# Tasks made without an account, then Start syncing with a new one: nothing covers its recovery key, and
# the account takes the tasks without asking (only one that exists already asks: move.sh's `join`, `left`).
case_kept() {
  bare
  starts
  write_task "Made before the account"
  tap nav-browse
  tap account-open
  tap start-syncing
  tap start-login 60
  open_sign_in
  # It may offer the new account first; the server is chosen from the log-in.
  ! grep -q 'resource-id="signup-submit"' "$OUT/ui.xml" || tap signin-mode
  use_server
  tap signin-mode
  password="Ways$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
  export ENSYDO_PASSWORD=$password
  email="ways-$(date +%s)-$RANDOM@example.test"
  secret "$password"
  fill signin-email "$email"
  fill signin-password "$password" secret
  tap signup-submit
  comes 'resource-id="rk-key"' 180
  # Long enough for the question to have come over it.
  sleep 5
  dump > "$OUT/ui.xml"
  grep -q 'resource-id="rk-key"' "$OUT/ui.xml" || { echo "the recovery key is gone" >&2; return 1; }
  ! grep -q 'resource-id="local-tasks' "$OUT/ui.xml" || { echo "the tasks are asked about before the key is saved" >&2; return 1; }
  keyed kept
  comes 'resource-id="new-task"' 60
  see "Made before the account" 120
  # Long enough for a question to have come.
  sleep 10
  hasnt 'resource-id="local-tasks'
  see "Made before the account"
  shot kept
  cli_signs_in kept "$email"
  cli_sees "Made before the account"
  once "Made before the account"
}

# Continue with the browser: the phone's Chrome logs in at the server's page and sends this app back.
case_browser() {
  local log="$OUT/browser.log" helper
  serve v0.715.0
  account
  "${cli[@]}" add "Task from the CLI"
  bare
  timeout -k 5 420 node "$MOVE/browser.ts" approve "$email" > "$log" 2>&1 &
  helper=$!
  for _ in $(seq 1 90); do
    ! grep -q ready "$log" || break
    sleep 1
  done
  open_native
  open_sign_in
  use_server
  tap signin-more
  comes 'resource-id="signin-browser"'
  shot browser-before
  tap signin-browser
  wait "$helper" || { cat "$log" >&2; return 1; }
  cat "$log"
  comes "Task from the CLI" 120
  no_sign_in
  shot browser
  write_task "Added after the browser"
  cli_sees "Added after the browser"
}

invite() { ways exec -T invite /ensydo-server invite "$1" | grep -oE 'token=[A-Za-z0-9_-]+' | sed 's/token=//'; }
# As the invitation's page opens the app (the web's join-link.ts).
open_invitation() {
  device "am start -W -a android.intent.action.VIEW -d 'com.ensydo.app://join?server=http%3A%2F%2Flocalhost%3A8080&token=$1' -p $PKG" > /dev/null
}
# An invitation on a server that takes nobody else: signing up with it, the same link once more, and
# somebody without one.
case_invited() {
  local token
  serve invite
  password="Ways$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
  export ENSYDO_PASSWORD=$password
  email="ways-$(date +%s)-$RANDOM@example.test"
  token=$(invite "$email")
  secret "$token" "$password"
  bare
  open_invitation "$token"
  comes 'resource-id="link-ask"' 60
  shot invited-ask
  tap link-ask-ok
  comes 'resource-id="join-sub"' 60
  comes "$email" 60
  shot invited
  fill signin-password "$password" secret
  tap signup-submit
  made invited
  write_task "Made by the invited one"
  cli_signs_in invited "$email"
  cli_sees "Made by the invited one"
  log_out
  open_invitation "$token"
  comes 'resource-id="link-ask"' 60
  tap link-ask-ok
  comes 'resource-id="join-expired"' 60
  shot invited-used
  tap join-expired-login
  open_sign_in
  use_server
  tap signin-mode
  comes 'resource-id="signin-no-signup"' 60
  shot invited-only
  heard invited-only 10
  sign_in "" "Made by the invited one"
}

# Logging out offline with a change that never reached the server: it says so, Cancel keeps it all. Then
# a second account, which sees nothing of the first, and the first again.
case_unsynced() {
  local first first_password
  serve v0.715.0
  account
  first=$email first_password=$password
  "${cli[@]}" add "Task from the CLI"
  bare
  sign_in "" "Task from the CLI"
  # The server itself, not only the way to it: a connection that is open already outlives `network off`.
  ways stop v0.715.0
  write_task "Never sent"
  tap nav-browse
  tap account-open
  tap logout
  tap logout-ask-confirm
  comes 'resource-id="logout-confirm"' 60
  shot unsynced
  heard unsynced 6
  tap logout-cancel
  sleep 2
  device am force-stop "$PKG"
  open_native
  see "Never sent"
  tap nav-browse
  tap account-open
  tap logout
  tap logout-ask-confirm
  tap logout-confirm
  comes 'resource-id="start-login"' 60
  serve v0.715.0
  account
  "${cli[@]}" add "Of the second account"
  sign_in "" "Of the second account"
  hasnt "Task from the CLI"
  hasnt "Never sent"
  shot unsynced-second
  log_out
  email=$first password=$first_password
  sign_in "" "Task from the CLI"
  hasnt "Of the second account"
  hasnt "Never sent"
}

# A phone whose clock is days off: logging in and syncing work, and after it's set right too.
case_clock() {
  local off want is
  trap 'clock_to "$(date +%s)"' EXIT
  account
  "${cli[@]}" add "Task from the CLI"
  for off in 3 -3; do
    bare
    # Words the app reads no date in.
    is=ahead
    [ "$off" -gt 0 ] || is=behind
    want=$(($(date +%s) + off * 86400))
    clock_to "$want"
    echo "the phone says $(device date)"
    [ "$(device date +%s | tr -d '\r')" -le $((want + 60)) ] || { echo "its clock didn't go back" >&2; return 1; }
    device am force-stop "$PKG"
    open_native
    sign_in "" "Task from the CLI"
    write_task "Written while $is"
    cli_sees "Written while $is"
    shot "clock$off"
    clock_to "$(date +%s)"
    device am force-stop "$PKG"
    open_native
    "${cli[@]}" add "Sent by the CLI, $is before"
    see "Sent by the CLI, $is before" 150
    write_task "Written when right, $is before"
    cli_sees "Written when right, $is before"
  done
}

# Forgot password: the mail asked for here, its link opened in the phone's browser (a server of one's own
# has no links Android knows for the app's), then the new password here.
case_reset() {
  local mail link='' id key code
  serve v0.715.0
  mail=http://127.0.0.1:$(ways port mailpit 8025 | sed 's/.*://')
  account
  "${cli[@]}" add "Task from the CLI"
  key=$(tr -d '\n' < "$XDG_CONFIG_HOME/ensydo/recovery-key")
  bare
  open_sign_in
  use_server
  fill signin-email "$email"
  tap login-forgot
  comes 'resource-id="forgot-submit"' 60
  shot reset-forgot
  tap forgot-submit
  comes 'resource-id="forgot-sent"' 60
  shot reset-sent
  for _ in $(seq 1 30); do
    id=$(curl -sf "$mail/api/v1/search?query=to:$email" | json '(d["messages"] or [{"ID": ""}])[0]["ID"]')
    [ -z "$id" ] || link=$(curl -sf "$mail/api/v1/message/$id" | json 'd["Text"]' | grep -oE 'http://localhost:8080/reset-password#[^[:space:])>]+' | head -1 || true)
    [ -z "$link" ] || break
    sleep 1
  done
  [ -n "$link" ] || { echo "no mail with a link" >&2; return 1; }
  secret "$link" "$key"
  password="New$password"
  secret "$password"
  for _ in 1 2 3; do
    code=0
    ENSYDO_NEW_PASSWORD=$password timeout -k 5 300 node "$MOVE/browser.ts" reset "$link" "$key" || code=$?
    # The connection to the emulator dropped before the page was touched: the link is still unused.
    [ "$code" -eq 75 ] || break
    echo "browser.ts reset: lost the emulator before it began, again" >&2
    timeout 60 adb wait-for-device || true
    network on
    device am force-stop com.android.chrome
  done
  [ "$code" -eq 0 ] || return "$code"
  open_native
  tap forgot-sent-back
  sign_in "" "Task from the CLI"
  shot reset
}

# Log in with a passkey on a phone that has none for it: it says so, or nothing when the sheet is closed.
case_passkey() {
  local pid
  bare
  open_sign_in
  use_server
  pid=$(device pidof "$PKG" | tr -d '\r')
  tap signin-more
  tap signin-passkey
  sleep 15
  shot passkey-asked
  whole_screen
  # Android's own sheet, if it shows one.
  grep -q 'resource-id="signin-more"' "$OUT/ui.xml" || device input keyevent BACK
  comes 'resource-id="signin-more"' 60
  shot passkey
  # The tap got as far as Android asking for one; closing its sheet says nothing, as on purpose.
  device logcat -d -s CredentialManager | grep -F "executeGetCredential with callingPackage: $PKG" > /dev/null ||
    { echo "Android was never asked for a passkey" >&2; return 1; }
  [ "$(device pidof "$PKG" | tr -d '\r')" = "$pid" ] || { echo "the app started anew" >&2; return 1; }
  account
  "${cli[@]}" add "Task from the CLI"
  sign_in "" "Task from the CLI"
}
