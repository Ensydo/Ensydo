"""Exit 0 when a screenshot (PNG, 8 bit RGB or RGBA) is mostly dark, read without any library."""
import struct
import sys
import zlib

data = open(sys.argv[1], "rb").read()
at, idat, w, h, n = 8, b"", 0, 0, 4
while at < len(data):
    size, kind = struct.unpack(">I4s", data[at : at + 8])
    body = data[at + 8 : at + 8 + size]
    if kind == b"IHDR":
        w, h, _, colour = struct.unpack(">IIBB", body[:10])
        n = 4 if colour == 6 else 3
    elif kind == b"IDAT":
        idat += body
    at += size + 12
raw, stride, prev, dark, seen = zlib.decompress(idat), w * n, bytearray(w * n), 0, 0
for y in range(h):
    f = raw[y * (stride + 1)]
    row = bytearray(raw[y * (stride + 1) + 1 : (y + 1) * (stride + 1)])
    for i in range(stride):
        a = row[i - n] if i >= n else 0
        b = prev[i]
        c = prev[i - n] if i >= n else 0
        if f == 1:
            p = a
        elif f == 2:
            p = b
        elif f == 3:
            p = (a + b) // 2
        elif f == 4:
            e = a + b - c
            p = min((abs(e - a), 0, a), (abs(e - b), 1, b), (abs(e - c), 2, c))[2]
        else:
            p = 0
        row[i] = (row[i] + p) & 255
    prev = row
    if y % 40 == 0:
        px = [sum(row[x : x + 3]) for x in range(0, stride, n * 20)]
        dark += sum(1 for v in px if v < 300)
        seen += len(px)
print(f"dark: {dark}/{seen}")
sys.exit(0 if dark * 2 > seen else 1)
