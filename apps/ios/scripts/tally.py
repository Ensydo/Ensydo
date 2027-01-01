"""How often the simulator gets in a test's way, green parts included: one line in the job's log for
each part. Only counted: nothing turns red or green by it.

tally.py note <test> <notes>         after each test: its touches and its longest standstill
tally.py tell <part> <notes> <says>  at the end: the sums, with what iOS said all the while

An app started again within a test writes new logs, so touches and standstills are its last start's."""

import json
import re
import sys

# The log's own first line repeats what it was asked for, and has no process.
LOST = re.compile(r"backboardd\[.*canceling paths contacts.*\btouching;")
TAKEN = re.compile(r"Ensydo\[.*handleKeyboardChange: resignFirstResponder")


def read(path):
    try:
        return json.load(open(path))
    except (OSError, ValueError):
        # Written only once there's something to tell.
        return []


def note(test, touches, stills):
    longest = max((one["to"] - one["from"] for one in stills), default=0)
    return f"{test} {len(touches)} {longest:.2f}"


def tell(part, notes, says):
    tests = [(name, int(count), float(longest)) for name, count, longest in map(str.split, notes)]
    worst = max(tests, key=lambda one: one[2], default=("none", 0, 0))
    lost = taken = 0
    for line in says:
        lost += bool(LOST.search(line))
        taken += bool(TAKEN.search(line))
    return (
        f"counted: {part}: {len(tests)} tests, {sum(one[1] for one in tests)} touches,"
        f" {lost} fingers taken away by backboardd, {taken} keyboards taken by iOS,"
        f" longest standstill {worst[2]:.2f} s in {worst[0]}"
    )


if __name__ == "__main__":
    what, name, notes = sys.argv[1:4]
    if what == "note":
        logs = (read(f"/tmp/ensydo-{log}.json") for log in ("touches", "still"))
        with open(notes, "a") as file:
            print(note(name, *logs), file=file)
    else:
        with open(notes) as noted, open(sys.argv[4], errors="replace") as says:
            print(f" | {tell(name, noted, says)}")
