# shellcheck shell=bash
# The update as people get it (gXgCnBpY), cases of move.sh, which sources this: the released app offers it,
# the phone's browser downloads it from the server's page, Android's installer puts it in. The releases are
# a fake feed's (feed.ts). Not in move.sh's own list: name them in MOVE_CASES (`offered refused older narrow`),
# with the phones 24 and 28-32bit too: each case runs on those it's for.

# The feed is app.ensydo.com for the phone, by its hosts file: the released app asks that one before anybody
# has signed in, and allows nothing but https. So nothing here reaches the real one.
https_server=https://app.ensydo.com
labels=(
  # Firefox brings its own certificates, and doesn't know the feed's.
  'Accept the Risk and Continue' 'Advanced…'
  'Download anyway' 'Download again' 'Download' 'Keep' 'Resume' 'Retry|Try again'
  'Allow from this source' 'Update|Install|Next' 'Open|Open file'
  'Allow' 'ensydo-[0-9.]+-0123ab.*\.apk' 'Settings'
)

runs_here() { # <case>
  local phone=today
  [ "$API" -ge 26 ] || phone=older
  [ "$ABI" != x86 ] || phone=narrow
  case $1 in
    older | narrow) [ "$1" = "$phone" ] ;;
    *) [ "$phone" = today ] ;;
  esac || { echo "$1: not on this phone"; return 1; }
}

feed_says() { printf '%s\n' "$*" > "$OUT/apks/feed/mode"; }
feed_log() { ways logs --no-log-prefix feed 2> /dev/null; }
# How often a phone asked for the releases and got this many: <its name's start> <number>
answered() { feed_log | grep -F "phone asks: GET /api/app/releases as $1" | grep -cF ": 200, releases: $2" || true; }
asked() { # <its name's start> <number> [how often before]
  local end=$((SECONDS + 60))
  until [ "$(answered "$1" "$2")" -gt "${3:-0}" ]; do
    [ "$SECONDS" -lt "$end" ] || { echo "no '$1' was told of $2 releases:" >&2; feed_log | grep -F releases >&2; return 1; }
    sleep 2
  done
  feed_log | grep -F "phone asks: GET /api/app/releases as $1" | sort | uniq -c
}
# The phone's way to the feed, which is its only one.
feed_line() {
  if [ "$1" = on ]; then adb reverse tcp:443 "tcp:$(ways port feed 8443 | sed 's/.*://')" > /dev/null
  else
    adb reverse --remove tcp:443 2> /dev/null || true
    # (Read whole: a pipe closed early would look like none.)
    ! adb reverse --list | grep -F 'tcp:443 ' || { echo "the phone still reaches the feed" >&2; return 1; }
  fi
}

feed() {
  local name dir="$OUT/apks/feed"
  export WAYS_FEED=$dir
  if [ ! -e "$dir/made" ]; then
    mkdir -p "$dir"
    openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=Move test" -keyout "$dir/ca-key.pem" -out "$dir/ca.pem" 2> /dev/null
    openssl req -newkey rsa:2048 -nodes -subj "/CN=app.ensydo.com" -keyout "$dir/key.pem" -out "$dir/cert.csr" 2> /dev/null
    printf 'subjectAltName=DNS:app.ensydo.com,DNS:api.github.com\nextendedKeyUsage=serverAuth\n' > "$dir/cert.ext"
    openssl x509 -req -in "$dir/cert.csr" -CA "$dir/ca.pem" -CAkey "$dir/ca-key.pem" -CAcreateserial -days 30 \
      -extfile "$dir/cert.ext" -out "$dir/cert.pem" 2> /dev/null
    cp "$OUT/apks/native.apk" "$dir/native.apk"
    keytool -genkeypair -keystore "$dir/other" -storepass android -keypass android -alias move \
      -keyalg RSA -keysize 2048 -validity 30 -dname CN=other 2> /dev/null
    "$signer" sign --ks "$dir/other" --ks-pass pass:android --out "$dir/foreign.apk" "$OUT/apks/native.apk"
    python3 "$MOVE/version-code.py" "$OUT/apks/native.apk" "$dir/unaligned.apk" 2000000001
    "$(dirname "$signer")/zipalign" -p -f 4 "$dir/unaligned.apk" "$dir/unsigned.apk"
    "$signer" sign --ks "$OUT/apks/key" --ks-pass pass:android --out "$dir/next.apk" "$dir/unsigned.apk"
    rm "$dir/unaligned.apk" "$dir/unsigned.apk"
    : > "$dir/made"
    chmod -R a+rX "$dir"
  fi
  feed_says as-usual
  serve v0.715.0
  for name in updates next; do ways exec -T db createdb -U ensydo "$name" 2> /dev/null || true; done
  # A new one, so its log is this case's.
  ways rm -sf feed > /dev/null 2>&1 || true
  ways up -d --wait updates next feed > /dev/null
  as_root
  feed_line on
  trust
  [ "$API" -ge 29 ] || plain_grep
  # Android 7 is asked no further than the offer.
  [ "$API" -lt 26 ] || browser
}

# Playwright finds a WebView in /proc/net/unix with the phone's grep, and up to Android 9 that one takes the
# list for a binary file once some socket's name in it isn't text: one before it on the PATH reads it as text.
plain_grep() {
  local at=/data/local/tmp/sbin
  [ -z "$(device "ls /sbin/grep 2> /dev/null")" ] || return 0
  device "mkdir -p $at && cp -a /sbin/* $at/ && echo '#!/system/bin/sh' > $at/grep &&
    echo 'exec /system/bin/grep -a \"\$@\"' >> $at/grep && chmod 755 $at $at/grep && mount --bind $at /sbin"
  device "command -v grep; cat /sbin/grep; grep -c . /proc/net/unix"
}

# The feed's name and its certificate among the phone's own, as root: until the next boot.
trust() {
  local name at=/data/local/tmp/cacerts own=/system/etc/security/cacerts
  name=$(openssl x509 -in "$OUT/apks/feed/ca.pem" -noout -subject_hash_old).0
  [ -z "$(device "ls $own/$name 2> /dev/null")" ] || { only_the_feed; return; }
  device "cp /system/etc/hosts /data/local/tmp/hosts && echo '127.0.0.1 app.ensydo.com' >> /data/local/tmp/hosts &&
    chmod 644 /data/local/tmp/hosts && chcon u:object_r:system_file:s0 /data/local/tmp/hosts &&
    mount --bind /data/local/tmp/hosts /system/etc/hosts"
  only_the_feed
  [ "$API" -lt 34 ] || own=/apex/com.android.conscrypt/cacerts
  device "rm -rf $at && mkdir $at && cp $own/* $at/"
  own=/system/etc/security/cacerts
  adb push "$OUT/apks/feed/ca.pem" "$at/$name" > /dev/null
  device "mount -t tmpfs tmpfs $own && cp $at/* $own/ && chown root:root $own/* && chmod 644 $own/* && chcon u:object_r:system_file:s0 $own/*"
  # Android 14 and up read them from a module of its own, which every process sees through its zygote.
  [ "$API" -lt 34 ] || device "for p in 1 \$(pidof zygote64) \$(pidof zygote); do
    nsenter --mount=/proc/\$p/ns/mnt -- mount --bind $own /apex/com.android.conscrypt/cacerts || exit 1; done"
  device "ls $own/$name"
}
# Asked by name, before every case: nothing here may reach the real one.
only_the_feed() {
  device "ping -c 1 app.ensydo.com" | grep -F '(127.0.0.1)' || { echo "app.ensydo.com isn't the feed for this phone" >&2; return 1; }
}

# The browser as somebody has it who has used it before: past its welcome, allowed nothing yet.
browser() {
  local arch sum
  if [ "$IMAGE_KIND" = google_apis ]; then
    browser=com.android.chrome
    device "echo '_ --disable-fre --no-first-run --no-default-browser-check --ignore-certificate-errors' > /data/local/tmp/chrome-command-line"
    device pm clear "$browser" > /dev/null
  else
    # Android without Google's apps has none that downloads.
    browser=org.mozilla.firefox
    arch=x86_64 sum=d3ea731e1ee4c48b36241e4f9745fb76019ec30a5d5e8d99c20256a25d13070d
    [ "$ABI" != x86 ] || arch=x86 sum=79682f25826f8913c7a06d51d97b4aec3b0c41f03be9a32e49d40b4f20b37d92
    if [ ! -e "$OUT/apks/firefox-in" ]; then
      curl -fsS --retry 5 --retry-all-errors --max-time 300 -o "$OUT/apks/firefox.apk" \
        "https://archive.mozilla.org/pub/fenix/releases/140.0/android/fenix-140.0-android-$arch/fenix-140.0.multi.android-$arch.apk"
      echo "$sum  $OUT/apks/firefox.apk" | sha256sum -c -
      device pm disable-user --user 0 org.chromium.webview_shell > /dev/null || true
      put "$OUT/apks/firefox.apk" -g > /dev/null
      # It shows what's on a page only to a screen reader (`dump` sees its bars alone), unless told to.
      device "printf 'prefs:\\n  accessibility.force_disabled: -1\\n' > /data/local/tmp/$browser-geckoview-config.yaml &&
        chmod 644 /data/local/tmp/$browser-geckoview-config.yaml"
      device am set-debug-app --persistent "$browser"
      : > "$OUT/apks/firefox-in"
    fi
  fi
  [ "$API" -lt 33 ] || device pm grant "$browser" android.permission.POST_NOTIFICATIONS || true
  [ "$API" -lt 26 ] || device appops set "$browser" REQUEST_INSTALL_PACKAGES default
  no_downloads
  device settings put secure install_non_market_apps 0
}

# Android's list of them too: a browser can't save under a name that's still in there.
no_downloads() {
  device "rm -f /sdcard/Download/*"
  [ "$API" -lt 29 ] || device content delete --uri content://media/external/downloads
}

# The released app at the feed's address, with a task of its own.
at_the_feed() {
  feed
  account
  "${cli[@]}" add "Task from the CLI"
  [ "$API" -lt 26 ] || device am force-stop "$browser"
  device cmd statusbar collapse || true
  fresh "${1:-released}"
  OLD_SERVER=$https_server old sign-in "$email"
  # On Android 7's WebView a new task's title has no height (it wants `field-sizing`): not needed there.
  [ "$API" -ge 26 ] || return 0
  OLD_SERVER=$https_server old add "Made in the old app"
  before=$(version_code)
  cli_sees "Made in the old app"
}
version_code() { device dumpsys package "$PKG" | sed -n 's/.*versionCode=\([0-9]*\).*/\1/p' | head -n 1; }
is_version() { [ "$(version_code)" = "$1" ]; }
downloaded() { [ -n "$(device "ls /sdcard/Download/*.apk 2> /dev/null")" ]; }

# Presses what a person would, whatever is there, until <goal…> is so: <name> <seconds> <goal…>
through() {
  local name=$1 end=$((SECONDS + $2)) found last='' n=0 idle=0 again=0 pressed parsing=0
  shift 2
  while [ "$SECONDS" -lt "$end" ]; do
    dump > "$OUT/ui.xml"
    ! "$@" || { shot "$name-$n-done"; return 0; }
    found=$(python3 "$MOVE/pick.py" "$OUT/ui.xml" "${labels[@]}")
    # Firefox, told to try again after the cut, may get all of it into a new file and then open the broken one: as
    # somebody would, from the start. Only then, and once: anything else is a download that came out wrong.
    if [ "$1" = is_version ] && grep -F 'problem parsing' "$OUT/ui.xml" > /dev/null; then
      shot "$name-$n-parsing"
      device "ls -l /sdcard/Download; sha256sum /sdcard/Download/*" | tee "$OUT/apks/downloads"
      parsing=$((parsing + 1))
      if [ "$name" != offered ] || [ "$browser" != org.mozilla.firefox ] || [ "$parsing" -gt 1 ] ||
        ! grep -F "$(sha256sum "$OUT/apks/feed/native.apk" | cut -d' ' -f1)" "$OUT/apks/downloads" > /dev/null; then
        echo "$name: what it downloaded is no app" >&2
        return 1
      fi
      echo "::warning::$name: Firefox had the whole app after the cut, and opened the broken download"
      feed_line on
      device input keyevent KEYCODE_BACK
      no_downloads
      again=0
      continue
    fi
    # The page's own button stays there while the browser downloads: once, and again only when nothing came of it.
    if [ -z "$found" ] && [ "$SECONDS" -ge "$again" ] && ! downloaded; then
      found=$(python3 "$MOVE/pick.py" "$OUT/ui.xml" 'Download the app')
      [ -z "$found" ] || { found="page ${found#* }" last='' again=$((SECONDS + 90)); }
    fi
    # Firefox's page after its warning isn't in the dump: its button by where it is, on every phone here.
    if [ -z "$found" ] && [ "$browser" = org.mozilla.firefox ] && [ "$SECONDS" -ge "$again" ] && ! downloaded &&
      grep -F 'text="Ensydo for Android"' "$OUT/ui.xml" > /dev/null; then
      found="page 240 650" last='' again=$((SECONDS + 90))
    fi
    if [ -z "$found" ] || { [ "$found" = "$last" ] && [ "$idle" -lt 5 ]; }; then
      idle=$((idle + 1))
      # Android 12 and up may leave a finished download in the notifications only, and what's wrong with one too.
      case $((idle % 8)) in
        6) { ! downloaded && [[ $name != *full ]]; } || device cmd statusbar expand-notifications ;;
        0) device cmd statusbar collapse || true ;;
      esac
      sleep 2
      continue
    fi
    n=$((n + 1)) idle=0 last=$found
    shot "$name-$n"
    if [ "$found" = on ]; then
      echo "$name $n: allowed, back"
      device input keyevent KEYCODE_BACK
    else
      pressed=${found%% *}
      [ "$pressed" = page ] && pressed='Download the app' || pressed=${labels[$pressed]}
      echo "$name $n: $pressed"
      # From here on without the server: what the native app shows is what it took over.
      [ "$name $pressed" != 'offered Update|Install|Next' ] || feed_line off
      # shellcheck disable=SC2086 # "x y"
      device input tap ${found#* }
    fi
    sleep 2
  done
  echo "$name: it never came to that: $*" >&2
  return 1
}
# The downloads the feed has sent, or begun to.
served() { feed_log | grep -cE 'phone asks: GET /api/app/download/.*: 20[06] ' || true; }
# Android's installer says no; what, is in the log.
says_no() {
  grep -oiE '"[^"]*(not installed|problem parsing|isn.t compatible|be installed)[^"]*"' "$OUT/ui.xml" | sort -u
}
# What it said no to is what the feed had, whole, so not a broken download: <the feed's APK> [damaged on its way]
got() {
  local want has size
  want=$(sha256sum "$OUT/apks/feed/$1.apk" | cut -d' ' -f1)
  has=$(device "sha256sum /sdcard/Download/*.apk" | cut -d' ' -f1 | sort -u)
  size=$(device "stat -c %s /sdcard/Download/*.apk" | tr -d '\r' | sort -u)
  echo "downloaded: $has, $size bytes; the feed's $1: $want"
  [ "$size" = "$(stat -c %s "$OUT/apks/feed/$1.apk")" ] || { echo "it isn't whole" >&2; return 1; }
  if [ "${2:-}" = damaged ]; then [ "$has" != "$want" ]; else [ "$has" = "$want" ]; fi || { echo "not what it should have got" >&2; return 1; }
}
# The browser shows the page with the app's download.
at_the_page() { grep -qE '="(Ensydo for Android|Download the app)' "$OUT/ui.xml"; }
# It or the browser does, for want of space.
no_space() {
  says_no || grep -oiE '"[^"]*(enough (storage )?space|needs more space|free up|download failed|MB . failed)[^"]*"' "$OUT/ui.xml" | sort -u
}
# Nothing went in, and the old app is as it was: it starts, and has its tasks without asking the server.
still_the_old_one() {
  device input keyevent KEYCODE_HOME
  device am force-stop "$browser"
  no_downloads
  is_version "$before" || { echo "another version is there: $(version_code)" >&2; return 1; }
  device am force-stop "$PKG"
  feed_line off
  OLD_SERVER=$https_server old sees "Made in the old app" "Task from the CLI"
  feed_line on
  # It asks for updates at its start.
  device am force-stop "$PKG"
}

# From the offer to the native app with everything in it; the phone has never allowed installing from its
# browser, and the download breaks off once. Then the native app's own next update, the same way.
case_offered() {
  at_the_feed
  feed_says cut
  OLD_SERVER=$https_server old update
  through offered 420 is_version 2000000000
  feed_log | grep -F 'cut off'
  asked "Dalvik/2.1.0 (Linux; U; Android " 1
  feed_line off
  open_native
  logged "moved, unreadable 0" 180
  see "Made in the old app" 60
  see "Task from the CLI"
  no_sign_in
  shot offered-native
  feed_line on
  device am force-stop "$PKG"
  open_native
  "${cli[@]}" add "Added after the update"
  see "Added after the update" 150
  # It has the newest: nothing to offer.
  asked "Android app" 1
  tap nav-browse
  tap account-open
  comes 'resource-id="logout"'
  shot offered-none
  ! grep -qF 'resource-id="update-row"' "$OUT/ui.xml" || { echo "it offers what it is" >&2; return 1; }
  feed_says next
  device am force-stop "$PKG"
  device am force-stop "$browser"
  no_downloads
  open_native
  see "Made in the old app" 60
  sleep 10
  tap nav-browse
  tap account-open
  comes 'resource-id="update-run"' 60
  shot offered-next
  tap update-run
  through next 300 is_version 2000000001
  open_native
  see "Made in the old app" 60
  no_sign_in
  shot offered-next-in
}

# What must not go in doesn't: a damaged APK, one of somebody else's, one there's no space for. The old app
# keeps working, and the good one goes in afterwards.
case_refused() {
  local wrong kb spare before_full broken
  at_the_feed
  for wrong in damaged foreign; do
    feed_says "$wrong"
    OLD_SERVER=$https_server old update
    through "refused-$wrong" 300 says_no
    if [ "$wrong" = damaged ]; then got native damaged; else got foreign; fi
    still_the_old_one
  done
  feed_says as-usual
  OLD_SERVER=$https_server old update
  # The browser is open on the page before the phone fills up: started on a full one, it may crash.
  through refused-page 120 at_the_page
  sleep 5
  kb=$(device df -k /data | awk 'NR==2 {print $4}' | tr -d '\r')
  # (Browsers don't even start with much less.)
  for spare in 100000 120000 150000; do
    ! device fallocate -l "$(((kb - spare) * 1024))" /data/local/tmp/fill || break
    device rm -f /data/local/tmp/fill
  done
  device df -k /data
  before_full=$(served)
  broken=$(feed_log | grep -cF 'broken off' || true)
  through refused-full 300 no_space
  # Full it was, and the feed did send it and didn't break off itself: no other failure.
  kb=$(device df -k /data | awk 'NR==2 {print $4}' | tr -d '\r')
  echo "left: $kb KB; downloads sent: $before_full, then $(served)"
  [ "$kb" -lt 155000 ]
  [ "$(served)" -gt "$before_full" ]
  [ "$(feed_log | grep -cF 'broken off' || true)" = "$broken" ]
  device rm /data/local/tmp/fill
  still_the_old_one
  OLD_SERVER=$https_server old update
  through refused-then-good 300 is_version 2000000000
  open_native
  logged "moved, unreadable 0" 180
  see "Made in the old app"
}

# Android 7, on which the native app can't run: the released app isn't offered it. A phone that doesn't say
# what it is, is, as before.
case_older() {
  at_the_feed
  OLD_SERVER=$https_server old no-update
  shot older-none
  # Told of none, rather than not answered.
  asked "Dalvik/2.1.0 (Linux; U; Android 7." 0
  feed_says nameless
  # It asks at its start, and then not for ten minutes.
  device am force-stop "$PKG"
  OLD_SERVER=$https_server old update
  shot older-nameless
}

# A 32-bit phone doesn't say so: it's offered the update, and Android refuses it.
case_narrow() {
  at_the_feed
  OLD_SERVER=$https_server old update
  through narrow 300 says_no
  got native
  # For that reason (INSTALL_FAILED_NO_MATCHING_ABIS), and no other.
  device logcat -d -s PackageInstaller > "$OUT/apks/installer.txt"
  grep -F "Failed to extract native libraries, res=-113" "$OUT/apks/installer.txt"
  asked "Dalvik/2.1.0 (Linux; U; Android " 1
  still_the_old_one
}
