#!/bin/bash
# test.sh's part inside the container.
source $DESKTOP/dev/portal-check/$DE-session.sh
here=$DESKTOP/flatpak/test
id=com.ensydo.app
data=$HOME/.var/app/$id/config/com.ensydo.app
fail() { echo "FAIL $*"; exit 1; }
# The user's Documents folder, where the default backup folder is (the manifest's only filesystem).
mkdir -p $HOME/.config $HOME/Documents; rm -rf "$HOME/Documents/Ensydo backups"
echo 'XDG_DOCUMENTS_DIR="$HOME/Documents"' > $HOME/.config/user-dirs.dirs
flatpak uninstall --user -y --noninteractive $id > /dev/null 2>&1
rm -rf $HOME/.var/app/$id
flatpak install --user -y --noninteractive "$OLD" > /tmp/install.log 2>&1 || { cat /tmp/install.log; fail install; }
echo "installed $(flatpak info --user $id | grep -E 'Version|Commit' | tr -s ' ' | tr '\n' ' ')"

start() { # the app, with a port for Playwright. Chromium refuses its sandbox to root, which runs
  # everything here: zypak's sandbox (a real user's) isn't covered. No GPU: on a box with one
  # (a dev box), --privileged hands it in and the headless compositor can't import
  # Chromium's dmabufs ("failed to import supplied dmabufs"), so the app dies at its first frame.
  flatpak run $id --no-sandbox --disable-gpu --remote-debugging-port=9222 > /tmp/app-$1.log 2>&1 &
  for i in $(seq 60); do (exec 3<>/dev/tcp/127.0.0.1/9222) 2>/dev/null && return; sleep 0.5; done
  cat /tmp/app-$1.log; fail "app didn't start"
}
stop() { flatpak kill $id; sleep 2; }

if [ $DE = kde ]; then trigger=$DESKTOP/dev/portal-check/kde-trigger.sh; else trigger="flatpak run $id --no-sandbox --quick-add"; fi
start first
PHASE=first TRIGGER="$trigger" OUT=$DE timeout 120 node $here/probe.mjs || { tail -40 /tmp/app-first.log; fail "probe first"; }
echo "data folder: $(ls $data | tr '\n' ' ')"
[ -d $data/IndexedDB ] || fail "no IndexedDB in $data"
echo "default folder: $(ls "$HOME/Documents/Ensydo backups" | tr '\n' ' ')"
ls "$HOME/Documents/Ensydo backups" | grep -q '^ensydo-backup-' || fail "no backup in the default folder"
stop

# A folder picked in the chooser comes back as a document portal path: give the app one like that.
mkdir -p "$HOME/Picked backups"
picked=$(python3 $here/export-dir.py "$HOME/Picked backups" $id) || fail "document portal"
echo "picked: $picked"
python3 -c "import json,sys; p=sys.argv[1]; d=json.load(open(p)); d['backupDir']=sys.argv[2]; json.dump(d,open(p,'w'))" $data/desktop.json "$picked"

flatpak install --user -y --noninteractive "$NEW" > /tmp/update.log 2>&1 || { cat /tmp/update.log; fail update; }
echo "updated $(flatpak info --user $id | grep -E 'Version|Commit' | tr -s ' ' | tr '\n' ' ')"
start after
PHASE=after OUT=$DE SHOWN="~/Picked backups" timeout 60 node $here/probe.mjs || { tail -40 /tmp/app-after.log; fail "probe after"; }
stop
echo "picked folder: $(ls "$HOME/Picked backups" | tr '\n' ' ')"
ls "$HOME/Picked backups" | grep -q '^ensydo-backup-' || fail "no backup in the picked folder"
echo "--- portal log"; grep -i -E "app_id|app id|com.ensydo.app|GlobalShortcuts|bind|FileChooser|OpenFile|Discarded" /tmp/portal.log | sort | uniq -c | sort -rn | head -25
[ $DE = kde ] && { echo "--- portal backend"; grep -i -E "shortcut|app_id|file" /tmp/xdpk.log | head -20; }
echo PASS
