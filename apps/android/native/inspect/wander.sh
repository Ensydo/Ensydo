# shellcheck shell=bash
# Long random use of the app and what's left of it at the end (sourced by inspect.sh, after talkback.sh).

# Random use by the seed $1 for $2 minutes ($3 `calm`: nothing around the app changes): Wander.java, which goes on
# by itself on the phone, so a dropped connection doesn't end it. Fails on a crash, a freeze or a panic, at its end.
wander() {
  local at=/data/local/tmp/wander name="wander-$1" end=$((SECONDS + $2 * 60 + 300)) n=0 tail
  as_root && on_device Wander || return 1
  # All of it, as it comes: the phone keeps only the last lines.
  (while :; do command adb logcat -v time -T 1 -b main,system,crash,events '*:W' Ensydo:V EnsydoSync:V am_anr:I am_crash:I am_proc_died:I am_kill:I; sleep 1; done) \
    < /dev/null >> "$OUT/$name-logcat.txt" 2> /dev/null &
  local logs=$!
  device "rm -f $at.log; CLASSPATH=$at.dex:/system/framework/uiautomator.jar nohup app_process /system/bin Wander $PKG $1 $(($2 * 60)) ${3:-} > $at.log 2>&1 &"
  while [ "$SECONDS" -lt "$end" ]; do
    sleep 30
    adb pull "$at.log" "$OUT/$name.txt" > /dev/null 2>&1 || true
    tail=$(tail -1 "$OUT/$name.txt" 2> /dev/null || true)
    [[ $tail != END* ]] || break
    n=$((n + 1))
    [ $((n % 6)) -ne 0 ] || shot "$name-$((n / 2))min"
  done
  kill "$logs" 2> /dev/null || true
  adb pull /data/anr "$OUT/$name-anr" > /dev/null 2>&1 || true
  adb pull /data/tombstones "$OUT/$name-tombstones" > /dev/null 2>&1 || true
  echo "$tail"
  python3 "$INSPECT/wander.py" found "$OUT/$name.txt" "$OUT/$name-logcat.txt" "$PKG"
}

# Whether the phone and the server hold the same once all is sent: each record's version, and each title the
# wandering typed how often. Nobody else may be writing (`guest idle`).
same() {
  local kept="/data/user/0/$PKG/no_backup/ensydo.db" end=$((SECONDS + 300)) code
  mkdir -p "$OUT/kept"
  device settings put system user_rotation 0
  if [ "$(api)" -ge 30 ]; then device cmd connectivity airplane-mode disable; else device svc wifi enable; device svc data enable; fi
  tunnel_again || true
  open_app
  while :; do
    # The app's file and what it hasn't merged into it yet, copied on the phone at one moment.
    device "for f in $kept $kept-wal; do cp \$f /data/local/tmp/; done"
    rm -f "$OUT"/kept/*
    adb pull /data/local/tmp/ensydo.db "$OUT/kept/" > /dev/null && adb pull /data/local/tmp/ensydo.db-wal "$OUT/kept/" > /dev/null || true
    # Whose account: who is in the most of the phone's lists (the server keeps no address to look for).
    python3 "$INSPECT/wander.py" spaces "$OUT/kept/ensydo.db" > "$OUT/kept/spaces.txt" || return 1
    docker exec -i ensydo-native-smoke-db-1 psql -v ON_ERROR_STOP=1 -U ensydo -At -F ' ' -v "spaces=$(cat "$OUT/kept/spaces.txt")" > "$OUT/kept/server.txt" << 'SQL' || return 1
with who as (select user_id from space_members where space_id::text = any(string_to_array(:'spaces', ','))
  group by user_id order by count(*) desc limit 1)
select r.id, r.space_id, r.seq, r.key_id is null, r.shadowed from records r
  join space_members m using (space_id) join spaces s on s.id = r.space_id join who using (user_id)
  where s.deleted_at is null;
SQL
    code=0
    python3 "$INSPECT/wander.py" same "$OUT/kept/ensydo.db" "$OUT/kept/server.txt" > "$OUT/same.txt" || code=$?
    [ "$code" -ne 0 ] && [ "$SECONDS" -lt "$end" ] || break
    sleep 15
  done
  cat "$OUT/same.txt"
  "${cli[@]}" ls --all --json > "$OUT/tasks-end.json"
  python3 "$INSPECT/wander.py" titles "$OUT/tasks-end.json" "$OUT"/wander-*[0-9].txt || true
  return "$code"
}

# Adds $1 tasks (`note`: notes, a tap on the notes' text before Back), one after the other: typed, Enter, and Back at once or up to 0.7 s later, which leaves the app or
# not. Fails when one of them isn't on the server then, or is there twice.
hurry() {
  local i missing= n
  for i in $(seq 1 "$1"); do
    app_open_on_list || return 1
    locate new-task || return 1
    if [ "${2:-}" = note ]; then
      device "input swipe $px $py $px $py 700" && locate Note && device "input tap $px $py" || return 1
    else
      device "input tap $px $py" || return 1
    fi
    locate new-task-input && sleep 1 || return 1
    if [ "${2:-}" = note ]; then
      # Where its notes are is found first: looking takes longer than the card's closing does.
      device input text "hurry${i}z" && locate notes-row-0 || return 1
      device "input keyevent 66; sleep 0.$((i % 8)); input tap $px $py; sleep 0.$((i % 5 * 2)); input keyevent 4"
    else
      device "input text hurry${i}z; input keyevent 66; sleep 0.$((i % 8)); input keyevent 4"
    fi
    sleep 1
  done
  open_app
  sleep 45
  "${cli[@]}" ls --all --json > "$OUT/tasks-hurry.json"
  for i in $(seq 1 "$1"); do
    n=$(grep -o "\"title\": *\"hurry${i}z\"" "$OUT/tasks-hurry.json" | wc -l)
    [ "$n" = 1 ] || missing+=" hurry${i}z:$n"
  done
  echo "$1 tasks added in a hurry, not there once:${missing:- none}"
  [ -z "$missing" ]
}
# The app in front, no card open on it.
app_open_on_list() {
  local n
  open_app
  for n in 1 2 3; do
    locate new-task 4 > /dev/null && return 0
    device input keyevent 4
    sleep 1
    open_app
  done
  echo "no + on the screen"
  return 1
}
