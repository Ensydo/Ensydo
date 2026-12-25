"""One-off check (x9r0Vqk6): Done on a reminder's notification, the app killed right after, for days."""
import re, subprocess, sys, time, json, os
from datetime import datetime, timedelta, timezone
PKG = "com.ensydo.nativeapp"; TITLE = "Take the pill"
cli = sys.argv[1:]; bad = 0
def adb(*a): return subprocess.run(["adb", *a], stdin=subprocess.DEVNULL, capture_output=True, text=True).stdout
def sh(c): return adb("shell", c)
def run(*a): return subprocess.run([*cli, *a], stdin=subprocess.DEVNULL, capture_output=True, text=True, check=True).stdout
def check(what, ok, detail=""):
    global bad; bad += not ok; print("PASS" if ok else "FAIL", what, detail, flush=True)
def now(): return int(sh("date +%s"))
def fmt(t): return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d %H:%M")
def alarms(): return sorted({int(m) // 1000 for l in sh("dumpsys alarm").splitlines() if PKG in l for m in re.findall(r"origWhen (\d+)", l)})
def armed(t): return any(abs(a - t) < 2 for a in alarms())
def shown(): return any(f"pkg={PKG}" in b and TITLE in b for b in sh("dumpsys notification --noredact").split("NotificationRecord(")[1:])
def until(f, s):
    end = time.time() + s
    while time.time() < end:
        if f(): return True
        time.sleep(1)
    return False
def kill():
    p = sh(f"pidof {PKG}").strip()
    if p: sh(f"kill -9 {p}")
    return p or "no process"
def nodes():
    out = []
    for n in re.findall(r"<node [^>]*>", sh("uiautomator dump /sdcard/ui.xml >/dev/null && cat /sdcard/ui.xml")):
        g = lambda k: (re.search(rf' {k}="([^"]*)"', n) or [0, ""])[1]
        b = list(map(int, re.findall(r"\d+", g("bounds"))))
        out.append((g("text") or g("content-desc"), (b[0] + b[2]) // 2, (b[1] + b[3]) // 2))
    return out
def done():
    sh("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; cmd statusbar expand-notifications"); time.sleep(2)
    for _ in range(5):
        ns = nodes(); head = next((n for n in ns if n[0] == TITLE), None)
        if head:
            b = next((n for n in ns if n[0].lower() == "done" and n[2] > head[2]), None)
            if b: sh(f"input tap {b[1]} {b[2]}"); return True
            a = min((n for n in ns if n[0].lower().startswith("expand") and abs(n[2] - head[2]) < 150), key=lambda n: abs(n[2] - head[2]), default=None)
            sh(f"input tap {a[1]} {a[2]}" if a else f"input swipe {head[1]} {head[2]} {head[1]} {head[2] + 400} 300")
        time.sleep(1.5)
    print([n[0] for n in ns if n[0]]); return False
sh("settings put global auto_time 0; settings put global auto_time_zone 0; cmd alarm set-timezone UTC")
sh(f"date @{int(time.time())}")
first = (now() // 60 + 4) * 60
task = json.loads(run("add", TITLE, "--start", fmt(first), "--remind", "0", "--repeat", "daily", "--json"))["id"]
check("the app arms the first reminder", until(lambda: armed(first), 150), f"want {fmt(first)}, have {[fmt(a) for a in alarms()]}")
sh("input keyevent KEYCODE_HOME"); time.sleep(3); kill()
sh("cmd connectivity airplane-mode enable"); adb("reverse", "--remove-all")
delays = [0, 0.1, 0.3, 1, 3]; at = first
sh(f"date @{first - 60}")
for day, wait in enumerate(delays):
    check(f"day {day}: reminds with the app dead and offline", until(shown, 150), fmt(at))
    ok = done(); time.sleep(wait); pid = kill(); at = first + (day + 1) * 86400
    check(f"day {day}: Done tapped, killed {wait} s later ({pid})", ok)
    time.sleep(3)
    check(f"day {day}: the next day's alarm is armed", armed(at), f"want {fmt(at)}, have {[fmt(a) for a in alarms()]}")
    check(f"day {day}: the notification is gone", not shown())
    kill(); sh("cmd statusbar collapse"); sh(f"date @{at - 60}")
check("the last day reminds too", until(shown, 150), fmt(at))
sh(f"date @{int(time.time())}"); sh("cmd connectivity airplane-mode disable")
if os.environ.get("SMOKE_APP_SERVER"): adb("reverse", "tcp:8080", "tcp:8080")
time.sleep(5); sh(f"am start -W -n {PKG}/.MainActivity")
want = fmt(at)[:10]
check("the other device has every Done", until(lambda: want in run("show", task), 180), want + " | " + " ".join(l for l in run("show", task).splitlines() if "start" in l))
sys.exit(1 if bad else 0)
