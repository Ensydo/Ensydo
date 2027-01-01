"""When a failed test's app asked for the focus, had it and lost it (Ensydo/TouchLog.swift, `FocusLog`),
into the job's log. Only named: the test stays red."""

import json
import sys
import time


def tell(said, now):
    """Both by the Mac's clock, which is the simulator's too."""
    for entry in said[-12:]:
        yield f"{now - entry['at']:.1f} s before the end: {entry['what']}"


if __name__ == "__main__":
    name = sys.argv[1]
    log = sys.argv[2] if len(sys.argv) > 2 else "/tmp/ensydo-focus.json"
    try:
        with open(log) as file:
            said = json.load(file)
    except (OSError, ValueError):
        print(f" | focus: {name}: no field had it, or the app kept no log")
        sys.exit()
    for line in tell(said, time.monotonic()):
        print(f" | focus: {name}: {line}")
