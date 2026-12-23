# THROWAWAY (cloud/web-back-released): Back in a released app, by hand-like input only: the emulator's
# own touch screen and keys (its console), what's on screen read by uiautomator. Nothing in the app.
import base64, os, re, subprocess, sys, time
import xml.etree.ElementTree as ET
WHAT = sys.argv[1]; PKG = 'com.ensydo.app'
passed = failed = 0
def run(*a, t=60):
    try: return subprocess.run(['adb', *a], capture_output=True, timeout=t).stdout
    except subprocess.TimeoutExpired: return b''
def sh(c, t=60): return run('shell', c, t=t).decode(errors='replace').strip()
def say(*a): print(*a, flush=True)
def check(w, ok):
    global passed, failed
    passed += ok; failed += not ok
    say('PASS' if ok else 'FAIL', w); return ok
W, H = map(int, re.search(r'(\d+)x(\d+)', sh('wm size')).groups())
def nodes(windows=False):
    for _ in range(5):
        sh('rm -f /sdcard/w.xml; uiautomator dump %s /sdcard/w.xml' % ('--windows' if windows else ''), 40)
        x = run('exec-out', 'cat', '/sdcard/w.xml').decode(errors='replace')
        try: return [n.attrib for n in ET.fromstring(x).iter('node')]
        except ET.ParseError: time.sleep(1)
    return []
def find(rx, ns=None, last=False):
    hit = [n for n in (ns or nodes()) if re.search(rx, n.get('text', '')) or re.search(rx, n.get('content-desc', '')) or re.search(rx, n.get('resource-id', ''))]
    hit = [n for n in hit if n['bounds'] != '[0,0][0,0]']
    return (hit[-1] if last else hit[0]) if hit else None
def mid(n):
    a, b, c, d = map(int, re.findall(r'\d+', n['bounds'])); return (a + c) // 2, (b + d) // 2
def touch(points, step=0.03):
    for x, y in points: run('emu', 'event', 'mouse', str(x), str(y), '0', '1'); time.sleep(step)
    run('emu', 'event', 'mouse', str(points[-1][0]), str(points[-1][1]), '0', '0')
def tap(rx, last=False, windows=False, wait=30):
    end = time.time() + wait
    while time.time() < end:
        n = find(rx, nodes(windows), last)
        if n: touch([mid(n)]); time.sleep(1.5); return True
        time.sleep(1)
    return False
def back(way):
    if way == 'edge swipe':
        y = int(H * 0.45); touch([(1, y)] + [(int(W * 0.5 * i / 8), y) for i in range(1, 9)])
    elif way == 'hardware key': sh(f'for v in 1 0; do sendevent {KEYS} 1 158 $v; sendevent {KEYS} 0 0 0; sleep 0.08; done')
    elif way == 'Back button':
        n = find(r'systemui:id/back$', nodes(True)); touch([mid(n) if n else (int(W * 0.236), int(H * 0.973))]); time.sleep(0.5)
    else: sh('input keyevent KEYCODE_BACK')
    time.sleep(1.8)
def keyboard(): return 'mInputShown=true' in sh('dumpsys input_method')
def shot(name):
    sh('screencap -p /sdcard/s.png'); b = run('exec-out', 'cat', '/sdcard/s.png')
    say('SHOT', name.replace(' ', '-'), len(b))
    with open(os.path.join(os.environ['OUT'], name.replace(' ', '-') + '.png'), 'wb') as f: f.write(b)
def dump(w):
    say(f'note {w}: focus', ' '.join(sh('dumpsys window | grep -E "mCurrentFocus"').split()))
    say(f'note {w}: back', ' '.join(sh('dumpsys window windows | grep -iE "Window #|BackInvokedCallbackInfo" | grep -iB1 BackInvoked').split())[:700])
    say(f'note {w}: log', sh('logcat -d -t 600 -v brief | grep -iE "back(preview|disp|invok)|ImeBack|OnBack" | tail -8').replace('\n', ' | ')[:1300])
def open_browse():
    for _ in range(4):
        if find(r'^Upcoming$'): return True
        tap(r'^Browse$', last=True, wait=6); time.sleep(1)
    return bool(find(r'^Upcoming$'))
def browse(when, way, times=2):
    for i in range(1, times + 1):
        if not open_browse(): check(f'{when}: Browse opens', False); shot(f'{when} not open'); return
        sh('logcat -c'); back(way)
        ok = not find(r'^Upcoming$')
        if not check(f'{when}: {way} {i} closes Browse', ok):
            dump(when)
            if i == 1: shot(f'{when} {way}')
            touch([(W // 2, int(H * 0.12))]); time.sleep(1.5)
def start():
    sh(f'monkey -p {PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1'); time.sleep(8)
def nav(three):
    on, off = ('threebutton', 'gestural') if three else ('gestural', 'threebutton')
    sh(f'cmd overlay disable com.android.internal.systemui.navbar.{off}; cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.{on}'); time.sleep(5)
say(f'--- {WHAT}: version {sh(f"dumpsys package {PKG} | grep -m1 versionName")}, WebView {sh("dumpsys package com.google.android.webview | grep -m1 versionName")}')
sh('setprop log.tag.CoreBackPreview VERBOSE; setprop log.tag.WindowOnBackDispatcher VERBOSE; settings put system screen_off_timeout 1800000')
KEYS = sh("getevent -pl | awk '/^add device/{d=$4} /KEY_BACK( |$)/{print d; exit}'") or '/dev/input/event1'
sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard'); nav(False)
try:
    start()
    if not tap(r'^Get started$', wait=60): shot('no start'); raise RuntimeError('no Get started: ' + str([n.get('text') for n in nodes()][:20]))
    time.sleep(4)
    end = time.time() + 45
    while time.time() < end:
        if tap(r'^Skip$', wait=2): break
    time.sleep(2); shot('started')
    # Does the graphics hang of `next`'s tour (after the first task card) come in the released app too?
    def hung():
        f = 'Not Responding' in sh('dumpsys window | grep mCurrentFocus')
        n = sh('logcat -d -b events | grep am_anr')
        return f or PKG in n
    tap(r'^(Add a task|New task)$', last=True); time.sleep(2.5); sh('input text Stamps'); time.sleep(1)
    sh('input keyevent KEYCODE_ENTER'); time.sleep(2.5)
    for k in range(4):
        if find(r'^Browse$'): break
        back('input command')
    check('no hang after adding a task', not hung())
    for k in range(1, 7):
        n = find(r'Stamps', last=True)
        if k == 1: say('note the row:', {x: n[x] for x in ('text', 'content-desc', 'bounds')} if n else 'by its place')
        x, y = mid(n) if n else (int(W * 0.3), int(H * 0.363))
        touch([(max(x, int(W * 0.25)), y)]); time.sleep(3.5)
        ok = hung() or not find(r'^Browse$')
        if k == 1: shot('card open')
        for _ in range(3):
            back('input command')
            if find(r'^Browse$'): break
        if not check(f'card {k} opened ({ok}) and closed, no hang', ok and not hung()): break
        open_browse(); back('input command'); time.sleep(3)
    say('note anr', sh('logcat -d -b events | grep am_anr')[:400]); shot('card end')
except Exception as e:
    check(f'the script ran to its end ({e!r})'[:400], False); shot('end')
say(f'--- {WHAT}: {passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
