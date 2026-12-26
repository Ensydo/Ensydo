"""Where TalkBack is: the green frame around its focus, in `adb exec-out screencap` (raw) on stdin.

  framed.py <x> <y>   prints the frame's left, top, right and bottom (px); exits 1 when it isn't around x,y
                      (or a little above or below: small things in a scroller are never quite where they were),
                      or when it's as wide as the screen and over half as high (the dimmed page behind a card or
                      a sheet, not what's in it)

Read from the picture: `uiautomator`, which knows the focused node, switches TalkBack off to look.
"""
import re
import struct
import sys

# (It lets a little through: darker over a dark or blue ground.)
GREEN = re.compile(rb"[\x28-\x6e][\x90-\xcb][\x0a-\x46]\xff", re.DOTALL)
LEAST = 300  # px: a frame has more, a stray pixel of something else fewer


def frame(raw):
    """Its left, top, right and bottom, and the picture's width and height; or None."""
    width, height = struct.unpack_from("<II", raw)
    start = len(raw) - width * height * 4  # after a header, 12 or 16 bytes by the Android version
    at = [(found.start() - start) // 4 for found in GREEN.finditer(raw, start) if (found.start() - start) % 4 == 0]
    if len(at) < LEAST:
        return None
    columns = [pixel % width for pixel in at]
    return (min(columns), at[0] // width, max(columns), at[-1] // width), (width, height)


def main(x, y):
    found = frame(sys.stdin.buffer.read())
    if not found:
        print("no frame")
        return 1
    (left, top, right, bottom), (width, height) = found
    print(left, top, right, bottom)
    if right - left > width * 0.98 and bottom - top > height * 0.5:
        return 1
    near = height // 90
    return 0 if left <= int(x) <= right and top - near <= int(y) <= bottom + near else 1


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))
