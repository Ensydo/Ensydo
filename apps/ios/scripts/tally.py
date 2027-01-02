"""How often the simulator gets in a test's way, green parts included: one line in the job's log for
each part. Only counted, but for one thing: an app that still copied its log to xcodebuild (see
launchUncopied in Heads.swift) turns the part red, or the keyboards it loses would be back unseen.

tally.py note <test> <notes>         after each test: its touches and its longest standstill
tally.py tell <part> <notes> <says>  at the end: the sums, with what iOS said all the while

An app started again within a test writes new logs, so touches and standstills are its last start's."""

import json
import re
import sys

# The log's own first line repeats what it was asked for, and has no process.
LOST = re.compile(r"backboardd\[.*canceling paths contacts.*\btouching;")
TAKEN = re.compile(r"Ensydo\[.*handleKeyboardChange: resignFirstResponder")

COPIES = "mirror_to_stderr"


def read(path):
    try:
        return json.load(open(path))
    except (OSError, ValueError):
        # Written only once there's something to tell.
        return []


def note(test, touches, stills):
    longest = max((one["to"] - one["from"] for one in stills), default=0)
    looks = [look["stack"] for one in stills for look in one["looks"]]
    copying = sum(any(COPIES in name for name in stack) for stack in looks)
    return f"{test} {len(touches)} {longest:.2f} {len(looks)} {copying}"


def tell(part, notes, says):
    tests = [
        (name, int(touches), float(longest), int(looks), int(copying))
        for name, touches, longest, looks, copying in map(str.split, notes)
    ]
    worst = max(tests, key=lambda one: one[2], default=("none", 0, 0))
    copied = [one[0] for one in tests if one[4]]
    lost = taken = 0
    for line in says:
        lost += bool(LOST.search(line))
        taken += bool(TAKEN.search(line))
    return (
        f"counted: {part}: {len(tests)} tests, {sum(one[1] for one in tests)} touches,"
        f" {lost} fingers taken away by backboardd, {taken} keyboards taken by iOS,"
        f" longest standstill {worst[2]:.2f} s in {worst[0]},"
        f" {sum(one[3] for one in tests)} looks at standstills,"
        f" log copied to xcodebuild in {', '.join(copied) or 'none'}"
    ), not copied


if __name__ == "__main__":
    what, name, notes = sys.argv[1:4]
    if what == "note":
        logs = (read(f"/tmp/ensydo-{log}.json") for log in ("touches", "still"))
        with open(notes, "a") as file:
            print(note(name, *logs), file=file)
    else:
        with open(notes) as noted, open(sys.argv[4], errors="replace") as says:
            line, uncopied = tell(name, noted, says)
        print(f" | {line}")
        sys.exit(not uncopied)
