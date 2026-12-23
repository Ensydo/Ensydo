"""Fingers on the emulator's touch screen itself, one or more at a time: `adb shell input` has only one,
and its events reach the app past TalkBack, which so never sees its gestures.

  fingers.py <width> <height> <ms> <from>:<to>[:<to>...] [<from>:<to>...]

Each finger goes from x,y to x,y (px), and on to the next, all together, over <ms>. After a
word `again` the same comes once more at once (a double tap: two calls would be too far apart). Needs `adb root`.
"""
import re
import struct
import subprocess
import sys
import time

EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
BTN_TOUCH = 0x14A
SLOT, X, Y, TRACKING, PRESSURE = 0x2F, 0x35, 0x36, 0x39, 0x3A


def screen(listing):
    """From `getevent -p`: the first touch screen with several fingers, its largest x and y, and whether it has a pressure."""
    for device in re.split(r"(?m)^add device \d+: ", listing)[1:]:
        axes = {int(code, 16): int(top) for code, top in re.findall(r"\b([0-9a-f]{4})\s*:\s*value -?\d+, min -?\d+, max (\d+)", device)}
        if SLOT in axes and X in axes and Y in axes:
            return device.split()[0], axes[X], axes[Y], axes.get(PRESSURE)
    return None


def event(kind, code, value):
    return struct.pack("<qqHHi", 0, 0, kind, code, value)


def along(places, part):
    """Where a finger is after this part (0 to 1) of its way, as long on each leg."""
    at = part * (len(places) - 1)
    leg = min(int(at), len(places) - 2)
    (x0, y0), (x1, y1) = places[leg], places[leg + 1]
    return x0 + (x1 - x0) * (at - leg), y0 + (y1 - y0) * (at - leg)


def frames(fingers, steps, scale, pressure):
    """The touch screen's reports: all fingers down, `steps` moves, all up."""
    for step in range(steps + 1):
        report = b""
        for slot, places in enumerate(fingers):
            x, y = scale(*along(places, step / steps))
            report += event(EV_ABS, SLOT, slot)
            if step == 0:
                report += event(EV_ABS, TRACKING, 100 + slot)
                if pressure:
                    report += event(EV_ABS, PRESSURE, max(1, pressure // 2))
            report += event(EV_ABS, X, x) + event(EV_ABS, Y, y)
        if step == 0:
            report += event(EV_KEY, BTN_TOUCH, 1)
        yield report + event(EV_SYN, 0, 0)
    report = b""
    for slot in range(len(fingers)):
        report += event(EV_ABS, SLOT, slot) + event(EV_ABS, TRACKING, -1)
    yield report + event(EV_KEY, BTN_TOUCH, 0) + event(EV_SYN, 0, 0)


def main(width, height, ms, *paths):
    width, height, ms = int(width), int(height), int(ms)
    times = 1 + paths.count("again")
    paths = [path for path in paths if path != "again"]
    fingers = [[tuple(float(n) for n in place.split(",")) for place in path.split(":")] for path in paths]
    for _ in range(5):  # now and then it can't open the devices for a moment
        found = screen(subprocess.run(["adb", "shell", "getevent", "-p"], capture_output=True, text=True).stdout)
        if found:
            break
        time.sleep(1)
    else:
        sys.exit("no touch screen that takes several fingers")
    path, top_x, top_y, pressure = found

    def scale(x, y):
        x, y = min(max(x, 0), width - 1), min(max(y, 0), height - 1)
        return round(x * top_x / (width - 1)), round(y * top_y / (height - 1))

    steps = max(2, min(ms // 16, 200))
    shell = subprocess.Popen(["adb", "shell", "-T", f"cat > {path}"], stdin=subprocess.PIPE)
    time.sleep(0.3)  # until its `cat` reads: else the first reports would arrive together
    for turn in range(times):
        if turn:
            time.sleep(0.1)
        start = time.monotonic()
        for n, report in enumerate(frames(fingers, steps, scale, pressure)):
            time.sleep(max(0, start + min(n, steps) * ms / 1000 / steps - time.monotonic()))
            shell.stdin.write(report)
            shell.stdin.flush()
    shell.stdin.close()
    return shell.wait()


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
