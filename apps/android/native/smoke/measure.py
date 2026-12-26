"""What attachments.sh reads off the emulator, one subcommand each:

  measure.py nodes <ui dump> <resource-id> [attr]   every node with that testTag: "x1 y1 x2 y2<TAB>attr"
  measure.py bars <raw screencap> x1 y1 x2 y2        a waveform's bars in that box; exit 1 when they're flat
  measure.py gfx <dumpsys gfxinfo>                   frames, janky share and percentiles, one line
  measure.py mem <dumpsys meminfo>                   the app's memory, one line
  measure.py all <dumpsys meminfo> <package>         its processes' and its WebView's (the whole phone's dump)

A raw screencap (`adb exec-out screencap`, no -p) is a header of three or four little-endian ints
(width, height, format, and on newer Androids the colour space), then RGBA bytes.
"""
import html
import re
import struct
import sys
from collections import Counter


def nodes(dump, tag, attr=None):
    xml = open(dump, encoding="utf-8").read()
    for m in re.finditer(r"<node [^>]*>", xml):
        attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
        if attrs.get("resource-id") == tag:
            box = " ".join(re.findall(r"\d+", attrs["bounds"]))
            print(f"{box}\t{html.unescape(attrs.get(attr, '')) if attr else ''}")


def bars(raw, x1, y1, x2, y2):
    data = open(raw, "rb").read()
    w, h = struct.unpack("<II", data[:8])
    head = len(data) - w * h * 4
    x1, y1, x2, y2 = int(x1), int(y1), min(int(x2), w), min(int(y2), h)

    def px(x, y):
        i = head + (y * w + x) * 4
        return data[i], data[i + 1], data[i + 2]

    # The background is what the player shows just above the waveform (in the box, the bars may be most).
    bg = Counter(px(x, max(0, y1 - 4)) for x in range(x1, x2)).most_common(1)[0][0]
    inked = [sum(1 for y in range(y1, y2) if sum(abs(a - b) for a, b in zip(px(x, y), bg)) > 40) for x in range(x1, x2)]
    # A bar is a run of inked columns; its height the tallest of them (its ends are rounded).
    heights, run = [], 0
    for n in inked + [0]:
        if n:
            run = max(run, n)
        elif run:
            heights.append(run)
            run = 0
    if not heights:
        print("no bars")
        return 1
    low, high = min(heights), max(heights)
    distinct = len({round(v / 2) for v in heights})
    print(f"{len(heights)} bars, {low} to {high} px tall, {distinct} heights: {' '.join(map(str, heights))}")
    return 0 if len(heights) >= 16 and high >= 1.8 * low and distinct >= 4 else 1


def gfx(path):
    text = open(path, encoding="utf-8", errors="replace").read()

    def first(pattern):
        m = re.search(pattern, text)
        return m.group(1) if m else "?"

    frames, janky = first(r"Total frames rendered: (\d+)"), first(r"Janky frames: \d+ \(([\d.]+%)\)")
    p = {n: first(rf"{n}th percentile: (\d+ms)") for n in (50, 90, 95, 99)}
    print(f"{frames} frames, janky {janky}, p50 {p[50]}, p90 {p[90]}, p95 {p[95]}, p99 {p[99]}")


def mem(path):
    text = open(path, encoding="utf-8", errors="replace").read()

    def mb(pattern):
        m = re.search(pattern, text, re.M)
        return f"{int(m.group(1)) / 1024:.0f} MB" if m else "?"

    pss, java = mb(r"TOTAL PSS:\s+(\d+)"), mb(r"^\s*Java Heap:\s+(\d+)")
    native, graphics = mb(r"^\s*Native Heap:\s+(\d+)"), mb(r"^\s*Graphics:\s+(\d+)")
    print(f"PSS {pss} (Java heap {java}, native heap {native}, graphics {graphics})")


def everything(path, package):
    text = open(path, encoding="utf-8", errors="replace").read()
    # The first table of processes is PSS; Android 11 and later have others after it.
    table = re.split(r"^Total .* by (?!process)|^Total (?!PSS|RSS by process)", text.split("Total PSS by process:")[-1], flags=re.M)[0]
    app = web = 0
    for kb, name in re.findall(r"^\s*([\d,]+)K: (\S+) \(pid", table, re.M):
        size = int(kb.replace(",", "")) / 1024
        if name.split(":")[0] == package:
            app += size
        elif "webview" in name and "zygote" not in name:
            web += size
    print(f"{app + web:.0f} MB" + (f" (the app {app:.0f}, its WebView {web:.0f})" if web else ""))


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    sys.exit({"nodes": nodes, "bars": bars, "gfx": gfx, "mem": mem, "all": everything}[command](*args) or 0)
