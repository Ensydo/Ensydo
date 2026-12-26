"""How long the screen took, read off a recording: the same ruler for any app, whatever draws it.

  ruler.py tap <video.mp4> <x>,<y>    from the finger's dot (show_touches), its place in shares of the
                                      screen: "0.50,0.93"
  ruler.py change <video.mp4>         from the first change (a start, typed letters)
  ruler.py scroll <video.mp4>         how evenly the pictures came while it moved

"there" is when the screen first looks as it does in the end (all but one in two hundred of its points),
and stays so. A recording has a picture only when something changed.
"""
import subprocess
import sys

WIDE = 135
# What a point's brightness (0 to 255) may differ by and still be the same: the encoder's noise.
NOISE = 16
SAME = 1 / 200
# How many points a beginning changes at least: a finger's dot or some letters do, a blinking cursor doesn't.
BEGINS = 20


def pictures(video):
    probe = ["ffprobe", "-v", "error", "-select_streams", "v:0"]
    size = subprocess.check_output([*probe, "-show_entries", "stream=width,height", "-of", "csv=p=0", video], text=True)
    w, h = (int(n) for n in size.strip().split(",")[:2])
    high = round(h * WIDE / w / 2) * 2
    times = subprocess.check_output([*probe, "-show_entries", "frame=pts_time", "-of", "csv=p=0", video], text=True)
    raw = subprocess.check_output(
        ["ffmpeg", "-nostdin", "-v", "fatal", "-i", video, "-map", "0:v:0", "-vf", f"scale={WIDE}:{high}:flags=area,format=gray",
         "-fps_mode", "passthrough", "-f", "rawvideo", "-"])
    n = WIDE * high
    shown = [raw[i : i + n] for i in range(0, len(raw), n)]
    at = [float(t.strip().strip(",")) * 1000 for t in times.split()]
    if len(at) != len(shown):
        sys.exit(f"{len(shown)} pictures and {len(at)} times")
    return at, shown, high


def differs(a, b):
    """The share of points that differ."""
    return 0 if a == b else sum(abs(p - q) > NOISE for p, q in zip(a, b)) / len(a)


def there(at, shown, begin):
    """When the screen looks as in the end, from picture `begin` on."""
    for i in range(len(shown) - 1, begin - 1, -1):
        if differs(shown[i], shown[-1]) > SAME:
            return at[i + 1]
    return at[begin]


def first_change(shown, begin, where=None, least=SAME):
    for i in range(max(begin, 1), len(shown)):
        a, b = shown[i - 1], shown[i]
        if where:
            if sum(abs(a[k] - b[k]) for k in where) / len(where) > NOISE / 2:
                return i
        elif differs(a, b) > least:
            return i
    return None


def runs(at, shown, begin):
    """When it moved, in ms after picture `begin`: "0-400 900-1800"."""
    found = []
    for i in range(begin, len(shown)):
        if i and differs(shown[i - 1], shown[i]) > SAME:
            t = at[i] - at[begin]
            if found and t - found[-1][1] < 300:
                found[-1][1] = t
            else:
                found.append([t, t])
    return " ".join(f"{a:.0f}-{b:.0f}" for a, b in found)


def main(what, video, place=None):
    at, shown, high = pictures(video)
    if what == "tap":
        x, y = (float(n) for n in place.split(","))
        cx, cy = int(x * WIDE), int(y * high)
        dot = [r * WIDE + c for r in range(cy - 2, cy + 3) for c in range(cx - 2, cx + 3) if 0 <= r < high and 0 <= c < WIDE]
        start = first_change(shown, 1, dot)
        if start is None:
            sys.exit("no finger in it")
        print(f"there {there(at, shown, start) - at[start]:.0f} ms (moved {runs(at, shown, start)})")
        return
    start = first_change(shown, 1, least=BEGINS / (WIDE * high) if what == "change" else SAME)
    if start is None:
        sys.exit("nothing moved")
    if what == "change":
        print(f"there {there(at, shown, start) - at[start]:.0f} ms (moved {runs(at, shown, start)})")
        return
    moving = [i for i in range(start, len(shown)) if differs(shown[i - 1], shown[i]) > SAME]
    # A pause between two flicks isn't a slow picture.
    gaps = sorted(g for a, b in zip(moving, moving[1:]) if (g := at[b] - at[a]) < 500)
    if not gaps:
        sys.exit("it hardly moved")
    print(f"{len(moving)} pictures, apart p50 {gaps[len(gaps) // 2]:.0f} p90 {gaps[len(gaps) * 9 // 10]:.0f} max {gaps[-1]:.0f} ms")


if __name__ == "__main__":
    main(*sys.argv[1:])
