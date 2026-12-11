#!/bin/bash
# test.sh's container: install the old build, add a task (quick add), update to the new one through
# the app's own updater, check the task, uninstall, check the data stayed, install again.
set -euo pipefail
export WINEPREFIX=/root/wp WINEDEBUG=-all DISPLAY=:99
here=$(cd "$(dirname "$0")" && pwd)
out=$DESKTOP/windows/out/test
rm -rf "$out" && mkdir -p "$out"
ok() { echo "OK   $*"; }
# HOLD=1 (test.sh passes it on): a failure keeps the container for `docker exec` (display :99).
fail() {
  echo "FAIL $*"
  [ -n "${HOLD:-}" ] && sleep 3600
  exit 1
}
shot() { import -window root "$out/$1.png" 2> /dev/null || true; }
version() { sed -n 's/^version: //p' "$1/latest.yml"; }
installer() { ls "$1"/ensydo-*-x64-setup.exe; }
v_old=$(version "$OLD")
v_new=$(version "$NEW")

Xvfb :99 -screen 0 1280x800x24 > /dev/null 2>&1 &
# No Mono or Gecko (their install dialogs would wait for a click on the display).
WINEDLLOVERRIDES='mscoree,mshtml=' wineboot -i > /dev/null 2>&1 || true
wineserver -w || true
# Wine's powershell.exe, findstr.exe and tasklist.exe are stubs that answer "ensydo is running" to
# the installer's check (allowOnlyOneInstallerInstance.nsh), so it waits for an app that isn't
# there. Without them the check finds nothing, as on a Windows with the app closed.
export WINEDLLOVERRIDES='findstr.exe,powershell.exe=n'
for d in system32 syswow64; do
  rm -f "$WINEPREFIX/drive_c/windows/$d/findstr.exe" "$WINEPREFIX/drive_c/windows/$d/WindowsPowerShell/v1.0/powershell.exe"
done
home=$WINEPREFIX/drive_c/users/$(whoami)
app=$home/AppData/Local/Programs/ensydo
data=$home/AppData/Roaming/com.ensydo.app
menu="$home/AppData/Roaming/Microsoft/Windows/Start Menu/Programs/ensydo.lnk"
uninstall_key='HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall'
installed() { wine reg query "$uninstall_key" /s /v DisplayVersion 2> /dev/null | tr -d '\r' | awk '/DisplayVersion/ {print $3}'; }
running() { pgrep -f 'Programs\\ensydo\\ensydo.exe' > /dev/null; }
# --disable-gpu: Chromium's GPU process crashes in Wine and takes pages with it.
start() { (cd /tmp && wine "$app/ensydo.exe" --disable-gpu --remote-debugging-port=9222 "$@" > "$out/app.log" 2>&1 &); }
probe() { PHASE=$1 node "$here/probe.mjs"; }
stop() {
  wineserver -k || true
  for _ in $(seq 30); do running || return 0; sleep 1; done
}

# 1. Install: per user, no admin, a Start menu entry, an uninstall entry.
wine "$(installer "$OLD")" /S || fail "install exit $?"
wineserver -w || true
[ -f "$app/ensydo.exe" ] && ok "installed to %LOCALAPPDATA%\\Programs\\ensydo" || fail "no $app/ensydo.exe"
[ -f "$menu" ] && ok "Start menu entry" || fail "no Start menu entry"
[ "$(installed)" = "$v_old" ] && ok "uninstall entry for $v_old" || fail "installed: '$(installed)'"
[ -f "$app/resources/app-update.yml" ] && ok "update URL built in" || fail "no app-update.yml"

# 2. The app: Get started, a task through the quick-add command (a second start hands it to the
# running app), the ensydo:// scheme registered.
start
TRIGGER="cd /tmp && wine '$app/ensydo.exe' --disable-gpu --quick-add" probe first || { shot first-failed; fail "probe first"; }
shot first
wine reg query 'HKCU\Software\Classes\ensydo\shell\open\command' 2> /dev/null | grep -q ensydo.exe &&
  ok "ensydo:// registered" || fail "ensydo:// not registered"
grep -q "Checking for update" "$out/app.log" && ok "looked for an update at the start" || fail "no update check"
stop


# 3. The update: the new version served, found at the next start and downloaded while the window
# shows, but installed only once it's closed; then the app is back, in the background.
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$NEW" > "$out/http.log" 2>&1 &
start
for _ in $(seq 120); do grep -q "GET /ensydo-$v_new-x64-setup.exe" "$out/http.log" && break; sleep 1; done
sleep 20
[ "$(installed)" = "$v_old" ] && running && ok "update downloaded, not installed while the window shows" ||
  fail "installed under the open window"
# Closed as a user does (Alt+F4 → WM_CLOSE: the app hides the window and keeps running).
shot before-close
xdotool search --name '^ensydo$' | while read -r w; do xdotool windowfocus "$w" key --window "$w" alt+F4; done
for _ in $(seq 180); do [ "$(installed)" = "$v_new" ] && break; sleep 1; done
[ "$(installed)" = "$v_new" ] && ok "updated to $v_new by the app" || { shot update-failed; cat "$out/app.log" | tail -20; fail "still $(installed)"; }
for _ in $(seq 60); do running && break; sleep 1; done
running && ok "running again after the update" || fail "not running after the update"
sleep 10
shot after-update
grep -q hiddenOnce "$data/desktop.json" && fail "hiddenOnce not taken" || ok "started in the background after the update"
stop
start
probe after || fail "probe after the update"
ok "the task is still there after the update"
stop

# 4. Uninstall: the app goes, the data stays.
# What Settings › Apps runs: QuietUninstallString, "<…\Uninstall ensydo.exe>" /currentuser /S.
quiet=$(wine reg query "$uninstall_key" /s /v QuietUninstallString | tr -d '\r' | sed -n 's/.*REG_SZ *//p')
uninst=$(sed -n 's/^"\([^"]*\)".*/\1/p' <<< "$quiet")
[ "$quiet" = "\"$uninst\" /currentuser /S" ] || fail "QuietUninstallString: $quiet"
(cd /tmp && wine "$uninst" /currentuser /S) || fail "uninstall exit $?"
wineserver -w || true
[ ! -e "$app/ensydo.exe" ] && ok "uninstalled" || fail "$app/ensydo.exe still there"
[ ! -f "$menu" ] && ok "Start menu entry gone" || fail "Start menu entry still there"
wine reg query 'HKCU\Software\Classes\ensydo' > /dev/null 2>&1 && fail "ensydo:// still registered" || ok "ensydo:// unregistered"
[ -d "$data/IndexedDB" ] && ok "data kept: $(du -sh "$data" | cut -f1) in %APPDATA%\\com.ensydo.app" || fail "data gone"

# 5. Installed again: the same data.
wine "$(installer "$OLD")" /S || fail "reinstall exit $?"
wineserver -w || true
start
probe after || fail "probe after reinstalling"
ok "the task is still there after uninstalling and installing again"
stop
echo PASSED
