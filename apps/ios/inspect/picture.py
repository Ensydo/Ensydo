"""A picture to attach: the sun over a lake, drawn (python3 picture.py <out.png> <hue 0 to 1>)."""
import colorsys
import math
import struct
import sys
import zlib

W, H = 900, 1200
out, hue = sys.argv[1], float(sys.argv[2])


def colour(x, y):
    u, v = x / W, y / H
    shore = 0.62
    hill = 0.5 - 0.09 * math.sin(3.1 * u + 6 * hue) - 0.04 * math.sin(9 * u)
    sky = min(v, shore) / shore
    if v < shore:
        if math.hypot(x - W * 0.62, y - H * 0.3) < 85:
            return 1.0, 0.95, 0.8
        if v > hill:
            return colorsys.hsv_to_rgb((hue + 0.55) % 1, 0.45, 0.35 + 0.15 * sky)
        return colorsys.hsv_to_rgb((hue + 0.08 * sky) % 1, 0.65 - 0.4 * sky, 0.85 + 0.15 * sky)
    ripple = 0.05 * math.sin(y / 7 + 3 * math.sin(x / 60))
    glow = 0.35 * max(0.0, 1 - abs(x - W * 0.62) / 160)
    return colorsys.hsv_to_rgb((hue + 0.5) % 1, 0.4 - glow, 0.55 + ripple + glow)


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


rows = b"".join(
    b"\0" + bytes(min(255, max(0, int(255 * c))) for x in range(W) for c in colour(x, y))
    for y in range(H)
)
with open(out, "wb") as f:
    f.write(b"\x89PNG\r\n\x1a\n")
    f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", W, H, 8, 2, 0, 0, 0)))
    f.write(chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
