"""Whether a red test is the simulator's known fault of a lost finger, by what backboardd said of it: a
test's finger is a touch screen of its own, and once in a while two threads set the same one up at once.
Its events then have no screen they belong to, and the app's touch is cancelled instead of let go.

Only named, and only with every mark: it runs nothing again and turns nothing green. Without a mark, or
without the log that would show it, it's "not this form".

lost-finger.py note <video's name> <test> <started>  as a test fails, into <out>/failed.jsonl
lost-finger.py tell <says> <tests.log>               at the end, what iOS said all the while being written
Both look in $OUT, where the failed test's touches and standstills are (<name>-touches.json, -still.json)."""

import datetime
import json
import os
import re
import sys
import time

AT = re.compile(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}")
SCREEN = re.compile(r"backboardd\[\d+:(\w+)\] .*")
INIT = re.compile(r" init: <BKDirectTouchState: .*?senderID: 0x(\w+);")
UNKNOWN = re.compile(r"\*\*\* unknown digitizer .*?\bid:0x(\w+)")
SKIPPED = "didn't see a previous touch down or range-in event"
GONE = re.compile(r"digitizer did disappear:.*?senderID: 0x(\w+);")
TAKEN = "canceling paths contacts"
KEYBOARD = re.compile(r"Ensydo\[.*handleKeyboardChange: resignFirstResponder")
# What `log stream` says when it couldn't keep up.
DROPPED = re.compile(r"messages dropped", re.I)


def heard(lines):
    """(when, what, thread, sender) of what matters, and when the log began."""
    found, times = [], []
    for line in lines:
        if DROPPED.search(line):
            found.append((times[-1] if times else 0, "dropped", "", ""))
        # Its first lines repeat what it was asked for, and have no time.
        stamp = AT.match(line)
        if not stamp:
            continue
        at = datetime.datetime.fromisoformat(stamp[0]).timestamp()
        times.append(at)
        if KEYBOARD.search(line):
            found.append((at, "keyboard", "", ""))
        screen = SCREEN.search(line)
        if not screen:
            continue
        for what, pattern in (("init", INIT), ("unknown", UNKNOWN), ("gone", GONE)):
            if mark := pattern.search(line):
                down = what != "gone" or "; touching;" in line
                found.append((at, what if down else "gone empty", screen[1], mark[1].upper()))
        if SKIPPED in line:
            found.append((at, "skipped", screen[1], ""))
        if TAKEN in line and "; touching;" in line:
            found.append((at, "taken", screen[1], ""))
    return found, min(times, default=None)


def missing(test, said, touches, stills, log):
    """What keeps a red test from being this form: nothing does when it's empty."""
    found, heard_from = said
    start, end, clock = test["from"], test["to"], test["clock"]
    if not touches:
        return ["the app kept no log of its touches"]
    if heard_from is None or heard_from > touches[0]["down"] + clock:
        return ["what iOS said isn't there from the test's first touch on"]
    found = [one for one in found if start <= one[0] <= end]
    if any(one[1] == "dropped" for one in found):
        return ["what iOS said has gaps in this test"]

    taken = [one for one in found if one[1] == "taken"]
    if len(taken) != 1:
        return [f"{len(taken)} fingers were taken away, not one"]
    gone_at, _, thread, _ = taken[0]
    # The line before it on the same thread says which screen that was.
    of = [one for one in found if one[1] == "gone" and one[2] == thread and gone_at - 0.1 <= one[0] <= gone_at]
    if not of:
        return ["which touch screen the finger had isn't said"]
    sender = of[-1][3]

    why = []
    inits = [one for one in found if one[1] == "init" and one[3] == sender]
    if len(inits) != 2 or len({one[2] for one in inits}) != 2:
        return [f"its touch screen was set up {len(inits)} times by {len({one[2] for one in inits})} threads"]
    begun = inits[0][0]
    inside = [one for one in found if begun - 0.05 <= one[0] <= gone_at]
    if inits[1][0] - begun > 0.1:
        why.append("its touch screen wasn't set up twice at once")
    if not any(one[1] == "unknown" and one[3] == sender for one in inside):
        why.append("its touch screen was never called unknown")
    # Those lines name no screen: only one may have been there to skip anything of.
    if not any(one[1] == "skipped" for one in inside):
        why.append("no event of it was skipped")
    if any(one[3] not in ("", sender) for one in inside):
        why.append("another touch screen was there at the same time")

    # What the app had of it, by the device's clock.
    last = touches[-1]
    if not begun - 0.1 <= last["down"] + clock <= gone_at:
        why.append("it isn't the last touch the app had")
    elif last.get("up") is not None:
        why.append("the app had it let go")
    elif last.get("carried") is not None or last.get("lifted") is None or last["lifted"] + clock < gone_at - 0.02:
        why.append("the app didn't lose it then")
    elif any(one["to"] > last["down"] and one["from"] < last["lifted"] for one in stills):
        why.append("the app stood still while the finger was down")

    if any(one[1] == "keyboard" for one in found):
        why.append("iOS took the keyboard away in this test")
    mine = log.split(f"{test['test']}]' started", 1)[-1].split("Test Case '", 1)[0]
    errors = mine.count(": error: ")
    if errors != 1:
        why.append(f"{errors} things went wrong in this test, not one")
    failed = len(set(re.findall(r"Test Case '(.*?)' failed", log)))
    if failed != 1:
        why.append(f"{failed} tests failed here, not one")
    return why


def tell(test, *what):
    if why := missing(test, *what):
        return f"lost finger: {test['test']}: not this form: {'; '.join(why)}"
    return (
        f"lost finger: {test['test']}: this form, every mark is there. It stays red: it counts as this only"
        " when nothing else in the whole run is red, and the test alone on the same commit passes at once"
    )


def read(path):
    try:
        return json.load(open(path))
    except (OSError, ValueError):
        return []


if __name__ == "__main__":
    out = os.environ["OUT"]
    if sys.argv[1] == "note":
        name, test, started = sys.argv[2:5]
        now = time.time()
        # The app's touches are by the Mac's clock since it started.
        entry = {"name": name, "test": test, "from": float(started), "to": now, "clock": now - time.monotonic()}
        with open(f"{out}/failed.jsonl", "a") as file:
            print(json.dumps(entry), file=file)
    elif os.path.exists(f"{out}/failed.jsonl"):
        says, log = (open(path, errors="replace") for path in sys.argv[2:4])
        said, log = heard(says), log.read()
        for test in map(json.loads, open(f"{out}/failed.jsonl")):
            logs = (read(f"{out}/{test['name']}-{kind}.json") for kind in ("touches", "still"))
            print(f" | {tell(test, said, *logs, log)}")
