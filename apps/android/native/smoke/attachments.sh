# shellcheck shell=bash
# shellcheck disable=SC2154 # cli, SDK, PKG, SMOKE, OUT, APK: smoke.sh's and lib.sh's
# Files on a task's card, on the emulator (F5Jo95EE), sourced by smoke.sh once the app is signed in
# and the CLI is its second device: `attachments` runs it all, or one half (`attachments`: the
# recordings, the paste and the photos; `words`: the two in between, about the words in pictures).
#  - A voice memo (.m4a, AAC) and an .mp3 the CLI attached: their waveforms show bars of different
#    heights (read off the screen), Play plays and the time moves on, a tap on the waveform seeks.
#  - A picture another app copied (clip/, built here) pasted with Ctrl+V into the card's title and
#    into a comment: each becomes an attachment the CLI sees.
#  - A photographed receipt and a scanned PDF (words/): the words in them, read by the app on the
#    emulator (Tesseract, the shrunk release APK), are found by the app's search.
#  - Pictures that crash and hang the process that reads them (its own, isolated): the app stays as
#    it is, and the next picture's words are found.
#  - A card with 30 photos scrolled: the frames (dumpsys gfxinfo: janky share, percentiles; the main
#    thread's own time per frame, ../inspect/frames.py), the app's memory before and after, and what
#    the main thread ran meanwhile (simpleperf): decoding or file reads there fail the run.
# What it measures goes to the log, to <out>/attachments.txt and to the run's summary: reported, not
# judged (a shared runner's emulator draws on its processor).

attach_report() { echo "$*" | tee -a "$OUT/attachments.txt"; }

# The test files: a voice memo whose loudness swells and fades (so its bars differ), the same as an
# .mp3, and 30 photos of a phone camera's size, into $media. smoke.sh starts it in the background
# while the emulator boots (`media_start`), and `attachments` waits for it: ffmpeg comes from apt,
# whose mirror stalled once for the whole run, so each try has a limit and there's a second.
media_start() {
  media=$(mktemp -d)
  media_files < /dev/null > "$OUT/media.log" 2>&1 &
  media_job=$!
}
media_files() {
  local try
  for try in 1 2; do
    command -v ffmpeg > /dev/null && break
    echo "ffmpeg from apt, try $try"
    timeout 180 sudo apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=30 -o DPkg::Lock::Timeout=60 update -qq || continue
    timeout 300 sudo apt-get -o Acquire::Retries=2 -o Acquire::http::Timeout=30 -o DPkg::Lock::Timeout=60 \
      install -y -qq --no-install-recommends ffmpeg || true
  done
  local tone="aevalsrc=sin(440*2*PI*t)*(0.08+0.92*abs(sin(PI*t/4))):s=44100:d=10"
  ffmpeg -loglevel error -f lavfi -i "$tone" -c:a aac -b:a 64k "$media/voice-memo.m4a"
  ffmpeg -loglevel error -f lavfi -i "$tone" -c:a libmp3lame -b:a 96k "$media/song.mp3"
  ffmpeg -loglevel error -f lavfi -i "testsrc2=size=2400x1800:rate=1:duration=30" -vf noise=alls=24:allf=t -q:v 3 "$media/photo-%02d.jpg"
}

# The other app (clip/): built with the SDK's tools, signed with a key made for it, installed.
clip_app() {
  local tools android dir
  tools=$(printf '%s\n' "$SDK"/build-tools/* | sort -V | tail -1)
  android=$(printf '%s\n' "$SDK"/platforms/android-*/android.jar | sort -V | tail -1)
  dir=$(mktemp -d)
  "$tools/aapt2" link -o "$dir/base.apk" -I "$android" --manifest "$SMOKE/clip/AndroidManifest.xml" \
    --min-sdk-version 26 --target-sdk-version 35
  javac --release 17 -cp "$android" -d "$dir/classes" "$SMOKE/clip/Clip.java"
  "$tools/d8" --min-api 26 --lib "$android" --output "$dir" "$dir"/classes/com/ensydo/smokeclip/*.class
  (cd "$dir" && zip -q base.apk classes.dex)
  "$tools/zipalign" -f 4 "$dir/base.apk" "$dir/aligned.apk"
  keytool -genkeypair -keystore "$dir/key.jks" -storepass smokeclip -keypass smokeclip -alias clip \
    -keyalg RSA -keysize 2048 -validity 30 -dname CN=smoke > /dev/null 2>&1
  "$tools/apksigner" sign --ks "$dir/key.jks" --ks-pass pass:smokeclip --out "$dir/clip.apk" "$dir/aligned.apk"
  adb install -r "$dir/clip.apk" > /dev/null
}

# A picture on the clipboard from the other app ($1: its name), and the app back in front. The
# clipboard's own preview over the screen is off where the system has the switch.
copy_picture() {
  adb shell device_config put systemui clipboard_overlay_enabled false > /dev/null 2>&1 || true
  adb shell am start -W -n com.ensydo.smokeclip/.Clip --es name "$1" > /dev/null
  sleep 1
  grep -qF "copied content://com.ensydo.smokeclip.files/$1" <<< "$(adb logcat -d -s SmokeClip:I)" ||
    { echo "the other app didn't copy $1:" >&2; adb logcat -d -s SmokeClip:* >&2; return 1; }
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
  sleep 1
}

paste_keys() { adb shell input keycombination KEYCODE_CTRL_LEFT KEYCODE_V; }

# The CLI's JSON of task $1 (its id) through the Python expression $2 on `t`, retried until that
# gives something (the CLI syncs on each call); prints it.
cli_json() {
  local got
  for _ in $(seq 1 30); do
    got=$("${cli[@]}" show "$1" --json 2> /dev/null | python3 -c "import json, sys; t = json.load(sys.stdin); print(($2) or '')" 2> /dev/null || true)
    [ -n "$got" ] && { echo "$got"; return 0; }
    sleep 2
  done
  return 1
}

# Adds a task from the CLI with these files ($1: title, the rest: files); prints the CLI's id of it.
cli_task_with() {
  local title=$1 id
  shift
  id=$("${cli[@]}" add "$title" --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])')
  [ "$#" = 0 ] || "${cli[@]}" attach "$id" "$@" > /dev/null
  echo "$id"
}

# Opens the card of the task titled $1 (the app shows it), waiting up to $2 s for its row.
open_card() {
  local id
  see "$1" "${2:-150}"
  id=$(task_id "$1") || { echo "no row for: $1" >&2; return 1; }
  tap "task-$id"
}

close_card() {
  hide_keyboard
  adb shell input keyevent KEYCODE_BACK
  sleep 2
}

# The n-th ($2, from 1) node tagged $1 on the screen now: "x1 y1 x2 y2<TAB>its text".
nth() { python3 "$SMOKE/measure.py" nodes "$OUT/ui.xml" "$1" "${3:-text}" | sed -n "${2}p"; }

# Waits (up to 60 s) for the n-th recording's waveform to show bars of different heights.
# @feature:attachments.viewer
wave_varies() {
  local n=$1 name=$2 box got=
  for _ in $(seq 1 30); do
    dump > "$OUT/ui.xml"
    box=$(nth audio-wave "$n" | cut -f1)
    if [ -n "$box" ]; then
      adb exec-out screencap > "$OUT/screen.raw"
      # shellcheck disable=SC2086 # "x1 y1 x2 y2"
      got=$(python3 "$SMOKE/measure.py" bars "$OUT/screen.raw" $box) && { attach_report "$name waveform: $got"; rm -f "$OUT/screen.raw"; return 0; }
    fi
    sleep 2
  done
  rm -f "$OUT/screen.raw"
  echo "$name: the waveform stayed flat (${got:-no waveform on the screen})" >&2
  return 1
}

# The time the n-th player shows, in seconds ("0:07" → 7); empty when there's none.
audio_seconds() {
  dump > "$OUT/ui.xml"
  nth audio-time "$1" | cut -f2 | awk -F: 'NF == 2 { print $1 * 60 + $2 }'
}

# Plays the n-th recording ($3: its file's name): the time it shows moves on (two later moments,
# each later than the one before); then Play again pauses it, and a tap at 80 % of its waveform
# takes it there (10 s: 0:07 to 0:09).
plays_and_seeks() {
  local n=$1 name=$2 file=$3 seen=() s last=-1 box x1 y1 x2 y2 at losses error
  look
  at=$(nth audio-play "$n" | cut -f1)
  [ -n "$at" ] || { echo "$name: no play button" >&2; return 1; }
  read -r x1 y1 x2 y2 <<< "$at"
  losses=$(tunnel_losses)
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
  for _ in $(seq 1 20); do
    s=$(audio_seconds "$n")
    if [ -n "$s" ] && [ "$s" -gt 0 ] && [ "$s" -lt 10 ] && [ "$s" -gt "$last" ]; then
      seen+=("$s")
      last=$s
    fi
    [ "${#seen[@]}" -ge 2 ] && break
    if grep -q 'resource-id="audio-error"' "$OUT/ui.xml"; then
      error=$(python3 "$SMOKE/uiattr.py" "$OUT/ui.xml" audio-error text)
      echo "$name: $error" >&2
      # Offline is right while adb's tunnel is gone, and only then: Play again, as it asks for.
      [[ $error == *"need a connection"* && $(tunnel_losses) -gt $losses ]] || return 1
      losses=$(tunnel_losses)
      adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
    fi
    sleep 0.5
  done
  [ "${#seen[@]}" -ge 2 ] || { echo "$name: the time didn't move on while playing (saw: ${seen[*]:-nothing})" >&2; shot "audio-$n-stuck"; return 1; }
  attach_report "$name plays: the time went ${seen[*]} s"
  # Paused (Play again), then a tap at 80 % of the waveform.
  read -r x1 y1 x2 y2 <<< "$at"
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
  sleep 0.5
  look
  grep -qF "content-desc=\"Play $file\"" "$OUT/ui.xml" ||
    { echo "$name: Play didn't pause it" >&2; shot "audio-$n-pause"; return 1; }
  # Paused, not played to its end meanwhile (Play again too, at 0:10).
  s=$(nth audio-time "$n" | cut -f2 | awk -F: 'NF == 2 { print $1 * 60 + $2 }')
  [ -n "$s" ] && [ "$s" -lt 10 ] || { echo "$name: it had ended (${s:-no time}), not paused" >&2; shot "audio-$n-pause"; return 1; }
  box=$(nth audio-wave "$n" | cut -f1)
  read -r x1 y1 x2 y2 <<< "$box"
  adb shell input tap $((x1 + (x2 - x1) * 8 / 10)) $(((y1 + y2) / 2))
  sleep 0.5
  look
  s=$(nth audio-time "$n" | cut -f2 | awk -F: 'NF == 2 { print $1 * 60 + $2 }')
  [ -n "$s" ] && [ "$s" -ge 7 ] && [ "$s" -le 9 ] || { echo "$name: a tap at 80 % of the waveform showed ${s:-nothing} s, not 7 to 9" >&2; shot "audio-$n-seek"; return 1; }
  attach_report "$name seeks: a tap at 80 % of its waveform showed 0:0$s"
}

# What the app's threads have used of the processor so far (ns), "<tid> <ns> <name>" each.
cpu_times() {
  # shellcheck disable=SC2016 # expanded on the device
  adb shell 'for t in /proc/'"$1"'/task/*; do echo "${t##*/} $(cut -d" " -f1 $t/schedstat) $(cat $t/comm)"; done' 2> /dev/null | tr -d '\r'
}
mem_line() { adb shell dumpsys meminfo "$PKG" > "$OUT/meminfo-$1.txt"; python3 "$SMOKE/measure.py" mem "$OUT/meminfo-$1.txt"; }

# Flings the open card's content $1 rounds: three times down, then once back up, a short swipe
# from well below the top. Only a finger moves the card itself (TaskCard's `moves`), so a fling that
# reaches the top leaves it open; a longer swipe up there would pull it down and close it.
scroll_card() {
  local size w h
  size=$(adb shell wm size | sed -n 's/.*size: \([0-9]*x[0-9]*\).*/\1/p' | tail -1)
  w=${size%x*} h=${size#*x}
  for _ in $(seq 1 "$1"); do
    for _ in 1 2 3; do adb shell input swipe $((w / 2)) $((h * 8 / 10)) $((w / 2)) $((h * 3 / 10)) 150; sleep 0.8; done
    adb shell input swipe $((w / 2)) $((h * 45 / 100)) $((w / 2)) $((h * 6 / 10)) 100
    sleep 1.5
  done
  look
  grep -q 'resource-id="attachment-grid"' "$OUT/ui.xml" || { echo "the card closed while scrolling" >&2; return 1; }
}

# One measured stretch of scrolling ($1: its name): the frames and the main thread's share.
measured_scroll() {
  local pid
  pid=$(adb shell pidof "$PKG" | tr -d '\r')
  adb shell dumpsys gfxinfo "$PKG" reset > /dev/null
  cpu_times "$pid" > "$OUT/cpu-before.txt"
  scroll_card "${2:-2}"
  cpu_times "$pid" > "$OUT/cpu-after.txt"
  adb shell dumpsys gfxinfo "$PKG" > "$OUT/gfxinfo-$1.txt"
  adb shell dumpsys gfxinfo "$PKG" framestats > "$OUT/framestats-$1.txt"
  attach_report "$1: $(python3 "$SMOKE/measure.py" gfx "$OUT/gfxinfo-$1.txt")"
  attach_report "  $(python3 "$SMOKE/../inspect/frames.py" "$1" "$OUT/framestats-$1.txt" "$OUT/cpu-before.txt" "$OUT/cpu-after.txt")"
}

# What the main thread ran while the card scrolled with its previews still to make: no decoding and no
# file reads there (the app's rule; its debug build's StrictMode isn't in the release APK measured here).
MAIN_THREAD_IO='BitmapFactory|ImageDecoder|SkCodec|SkJpeg|SkPng|SkWebp|jpeg_|png_read|MediaCodec|MediaExtractor|MediaMetadataRetriever|MediaPlayer\.prepare|ExifInterface|PdfRenderer|FileInputStream|IoBridge\.(read|open)|libcore\.io\.Linux\.(read|open|pread)|AudioWave'
# A sample may carry this name without any decoding: the function only returns false, and the linker can fold
# such functions into one address, which then has one of their names. Only as itself, without a share of
# its own callees; a real decode also shows the functions around it, which stay in the list above.
FOLDED_NAME='^ *([0-9.]+%) +\1 +SkCodec::onGetGainmapInfo\('
profiled_scroll() {
  local pid report=(simpleperf report -i /data/local/tmp/scroll.data) mapping hits
  as_root
  pid=$(adb shell pidof "$PKG" | tr -d '\r')
  adb shell simpleperf record -p "$pid" -e cpu-clock -f 1000 -g --duration 120 -o /data/local/tmp/scroll.data > "$OUT/simpleperf.log" 2>&1 &
  local profiler=$!
  sleep 2
  scroll_card 2
  adb shell pkill -INT simpleperf || true
  wait "$profiler" || { echo "simpleperf failed:" >&2; tail -5 "$OUT/simpleperf.log" >&2; return 1; }
  adb shell "${report[@]}" --tids "$pid" --children --sort symbol --percent-limit 0.2 > "$OUT/profile-main-thread.txt" 2>&1
  mapping=$(dirname "$APK")/mapping.txt
  [ ! -f "$mapping" ] || python3 "$SMOKE/../inspect/names.py" "$mapping" "$OUT/profile-main-thread.txt"
  echo "the main thread while scrolling, by function (children's share first):"
  tr -d '\r' < "$OUT/profile-main-thread.txt" | grep -E '^ *[0-9.]+%' | sed -n '1,25p'
  hits=$(tr -d '\r' < "$OUT/profile-main-thread.txt" | grep -E '^ *[0-9.]+%' | grep -E "$MAIN_THREAD_IO" | grep -vE "$FOLDED_NAME" || true)
  if [ -n "$hits" ]; then
    attach_report "main thread while scrolling: decoding or file reads:"
    attach_report "$hits"
    return 1
  fi
  attach_report "main thread while scrolling: no decoding or file reads in $(grep -cE '^ *[0-9.]+%' "$OUT/profile-main-thread.txt") functions sampled"
}

# 1. The recordings.
attach_audio() {
  open_card "Voice memos"
  wave_varies 1 "m4a (AAC)"
  wave_varies 2 "mp3"
  shot 10-audio
  plays_and_seeks 1 "m4a (AAC)" voice-memo.m4a
  plays_and_seeks 2 "mp3" song.mp3
  shot 10b-audio-played
  close_card
}

# 2. A picture pasted into the card (its title has the focus), then into a comment being written.
# @feature:attachments.add
attach_paste() {
  local on_card on_comment
  open_card "Pasted pictures"
  copy_picture pasted-card.png
  tap card-title
  sleep 1
  paste_keys
  on_card=$(cli_json "$pasted" '" ".join(a["name"] for a in t["attachments"])') ||
    { echo "the picture pasted into the card never reached the CLI" >&2; return 1; }
  see attachment-preview 60
  shot 11-pasted-on-card
  hide_keyboard
  copy_picture pasted-comment.png
  tap comment-field
  sleep 1
  paste_keys
  see comment-file 30
  type_text "A pasted picture"
  hide_keyboard
  tap comment-send
  on_comment=$(cli_json "$pasted" '" ".join(a["name"] for c in t["comments"] for a in c["attachments"])') ||
    { echo "the picture pasted into a comment never reached the CLI" >&2; return 1; }
  shot 11b-pasted-in-comment
  attach_report "paste: a picture copied in another app, pasted with Ctrl+V, reached the CLI on the card ($on_card) and on a comment ($on_comment)"
  close_card
}

# 3. The words in a picture and in a scanned PDF (with a shadow across its page): read once their card is open, found by the search.
# @feature:attachments.text-search
attach_words() {
  local pair word
  open_card "Papers"
  # Read by now, and Tesseract still loaded (it goes 30 s after the last picture).
  sleep 8
  attach_report "memory, the words being read: $(mem_line words)"
  shot 11c-papers
  close_card
  # The header's search, which opens to type in.
  tap page-search
  # "ue" finds "ü" (adb types no umlauts). A result names the file its words are in.
  for pair in schluesseldienst:receipt.png landlord:scan.pdf; do
    word=${pair%%:*}
    fill search-input "$word"
    see "${pair#*:}" 240 || { echo "the search for $word doesn't find ${pair#*:}" >&2; return 1; }
    shot "11d-search-$word"
    attach_report "words: the search for $word finds ${pair#*:}"
  done
  # Afresh for what's next: neither the search nor the words in its numbers.
  adb shell am force-stop "$PKG"
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
}

# The process that reads pictures, once it runs and has nothing to do (its processor time stands
# still for 3 s; the app keeps it for 30 s after a picture): prints its pid.
idle_reader() {
  local pid now before=
  for _ in $(seq 1 40); do
    pid=$(adb shell ps -A -o PID,NAME | tr -d '\r' | awk -v name="$PKG:reader" 'index($2, name) == 1 { print $1 }' | tail -1)
    now=
    # Its name can hold spaces, so counted from after it: utime and stime.
    [ -z "$pid" ] || now="$pid $(adb shell cat "/proc/$pid/stat" 2> /dev/null | tr -d '\r' | sed 's/.*) //' | awk '{ print $12 + $13 }')"
    [ -z "$now" ] || [ "$now" != "$before" ] || { echo "$pid"; return 0; }
    before=$now
    sleep 3
  done
  echo "no idle picture reader" >&2
  return 1
}

# 4. A picture that crashes its reader, and one that hangs it. No picture does that on purpose, so
# the idle reader is stopped, given the picture, and then killed (not woken first: it would read a
# picture this small before a crash signal ends it), or left like that.
# @feature:attachments.text-search
attach_breaks() {
  local app pid
  as_root
  app=$(adb shell pidof "$PKG" | tr -d '\r')
  open_card "Read first"
  pid=$(idle_reader)
  attach_report "the picture reader: $(adb shell ps -A -o LABEL,USER,NAME -p "$pid" | tr -d '\r' | tail -1)"
  adb shell ps -A -o LABEL,PID | tr -d '\r' | awk -v pid="$pid" '$2 == pid' | grep -q ':isolated_app' ||
    { echo "the picture reader isn't isolated" >&2; return 1; }
  close_card
  adb shell kill -STOP "$pid"
  open_card "Crashes the reader"
  sleep 8
  shot 11e-reader-crashes
  adb shell kill -KILL "$pid"
  for _ in $(seq 1 20); do
    adb shell "[ -d /proc/$pid ]" || break
    sleep 1
  done
  ! adb shell "[ -d /proc/$pid ]" || { echo "the picture reader still runs" >&2; return 1; }
  close_card
  # A new one reads the next picture; it hangs with the one after that, whose card stays usable, and
  # is given up after two minutes: then the last one's turn comes.
  open_card "Read next"
  pid=$(idle_reader)
  close_card
  adb shell kill -STOP "$pid"
  open_card "Hangs the reader"
  sleep 8
  shot 11f-reader-hangs
  close_card
  open_card "Read last"
  sleep 3
  close_card
  tap page-search
  fill search-input schluesseldienst
  see next.png 60 || { echo "no words read after the crash" >&2; return 1; }
  see last.png 240 || { echo "no words read after the hang" >&2; return 1; }
  shot 11g-search-after-both
  # What they're here for did happen: neither was read.
  ! grep -qE 'crash\.png|hang\.png' "$OUT/ui.xml" || { echo "a picture that should have broken the reader was read" >&2; return 1; }
  [ "$(adb shell pidof "$PKG" | tr -d '\r')" = "$app" ] || { echo "the app didn't live through it" >&2; return 1; }
  attach_report "words: a crash and a hang of the reader leave the app running, and the next pictures are read"
  adb shell kill -KILL "$pid" 2> /dev/null || true
  adb shell am force-stop "$PKG"
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
}

# 5. Thirty photos: memory before, the first scroll with the previews still to make, two more with
# them in memory, memory after, the card closed; then a cold start's first scroll profiled.
attach_photos() {
  attach_report "memory, the list: $(mem_line before)"
  open_card "Thirty photos"
  see attachment-grid 60
  measured_scroll "scroll, previews being made" 2
  attach_report "memory, after the first scroll: $(mem_line first)"
  shot 12-photos
  measured_scroll "scroll, previews in memory" 2
  measured_scroll "scroll again" 2
  attach_report "memory, after three scrolls: $(mem_line scrolled)"
  close_card
  sleep 3
  attach_report "memory, the card closed: $(mem_line closed)"
  adb shell am force-stop "$PKG"
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
  open_card "Thirty photos" 60
  see attachment-grid 60
  profiled_scroll
  close_card
}

# $1: `attachments` or `words`, a half on an emulator of its own, or `all`.
attachments() {
  local part=$1 step code steps=() failed=()
  [ "$part" = words ] || steps+=(attach_audio attach_paste)
  [ "$part" = attachments ] || steps+=(attach_words attach_breaks)
  [ "$part" = words ] || steps+=(attach_photos)
  : > "$OUT/attachments.txt"
  [ "$part" = words ] || attachments_files
  [ "$part" = attachments ] || words_files

  # Compiled as after a night on a phone (the frames measured below), then opened cold: it syncs.
  compile > /dev/null
  adb shell am start -W -n "$PKG/.MainActivity" > /dev/null

  # Each step on its own (a subshell, where `set -e` holds), so one that fails leaves the others
  # their say; after one fails the app starts afresh.
  for step in "${steps[@]}"; do
    set +e
    (set -e; "$step")
    code=$?
    set -e
    if [ "$code" != 0 ]; then
      failed+=("$step")
      shot "zz-$step-failed"
      dump > "$OUT/ui-$step-failed.xml"
      adb shell am force-stop "$PKG"
      adb shell am start -W -n "$PKG/.MainActivity" > /dev/null
    fi
  done
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
      echo "### Native app: files on a card"
      echo
      echo '```'
      cat "$OUT/attachments.txt"
      echo '```'
      echo "Emulator on a shared runner with a software GPU: a trend, not a phone's number."
    } >> "$GITHUB_STEP_SUMMARY"
  fi
  [ "${#failed[@]}" = 0 ] || { echo "files on a card: ${failed[*]} failed" >&2; return 1; }
}

# The CLI's tasks for the recordings, the paste and the photos, and the app that copies pictures.
attachments_files() {
  wait "$media_job" || { echo "the test files couldn't be made:" >&2; tail -20 "$OUT/media.log" >&2; return 1; }
  attach_report "media: $(find "$media" -type f -printf '%s\n' | awk '{ s += $1 } END { print NR " files, " int(s / 1048576) " MB" }')"
  cli_task_with "Voice memos" "$media/voice-memo.m4a" "$media/song.mp3" > /dev/null
  cli_task_with "Thirty photos" "$media"/photo-*.jpg > /dev/null
  pasted=$(cli_task_with "Pasted pictures")
  rm -r "$media"
  clip_app
}
# The CLI's tasks for the words: the papers, and a picture each for what breaks the reader.
words_files() {
  local pair dir
  dir=$(mktemp -d)
  cli_task_with "Papers" "$SMOKE/words/receipt.png" "$SMOKE/words/scan.pdf" > /dev/null
  for pair in "Read first:first" "Crashes the reader:crash" "Read next:next" "Hangs the reader:hang" "Read last:last"; do
    cp "$SMOKE/words/receipt.png" "$dir/${pair#*:}.png"
    cli_task_with "${pair%%:*}" "$dir/${pair#*:}.png" > /dev/null
  done
  rm -r "$dir"
}
