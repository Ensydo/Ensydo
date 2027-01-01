"""The last touches a failed test's app got (Ensydo/TouchLog.swift), into the job's log: whether the tap
that did nothing never arrived, came late or was taken from the app. Only named: the test stays red."""

import json
import sys
import time


def tell(touches, now):
    """Both by the Mac's clock, which is the simulator's too."""
    for touch in touches[-3:]:
        down = touch["down"]

        def after(what):
            return f"{touch[what] - down:.2f} s" if touch.get(what) is not None else "never"

        yield (
            f"down {now - down:.1f} s before the end on {touch.get('on') or 'nothing'},"
            f" reached the app after {after('reached')}, let go {after('up')}, lifted or taken away"
            f" {after('lifted')}, longest standstill {touch['stall']:.2f} s"
        )
        # What was open as it was let go, and which gestures had it.
        for line in touch.get("around") or []:
            yield f"  {line}"


if __name__ == "__main__":
    name = sys.argv[1]
    log = sys.argv[2] if len(sys.argv) > 2 else "/tmp/ensydo-touches.json"
    try:
        with open(log) as file:
            touches = json.load(file)
    except (OSError, ValueError):
        print(f" | touch: {name} failed: the app kept no log")
        sys.exit()
    print(f" | touch: {name} failed after {len(touches)} touches")
    for line in tell(touches, time.monotonic()):
        print(f" | touch: {name}: {line}")
