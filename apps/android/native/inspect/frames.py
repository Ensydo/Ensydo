"""What a stretch of the app cost (inspect.sh's `frames`), one line of it for frames.txt.

  frames.py <name> <dumpsys gfxinfo framestats> <threads before> <threads after>

A frame's main-thread time is from its input to handing it to the render thread: input, animations,
composing, layout and recording the drawing. The emulator draws with the processor, so what comes
after (and when a frame reaches the screen) says nothing about a phone and is left out. Android
keeps each window's last 120 frames. The threads' processor time covers the whole stretch, the
work between frames too.
"""
import sys

BUDGET_MS = 16.7
# HandleInputStart and SyncQueued exist since Android 12; a frame skipped by the system has no end.
START, END = "HandleInputStart", "SyncQueued"


def frames(text):
    """Main-thread ms of every frame, of all the app's windows (a sheet is one of its own)."""
    out, head, inside = [], None, False
    for line in text.replace("\r", "").splitlines():
        if line.startswith("---PROFILEDATA---"):
            inside, head = not inside, None
        elif inside and head is None:
            head = line.split(",")
        elif inside:
            row = dict(zip(head, line.split(",")))
            start, end = int(row[START]), int(row[END])
            if 0 < start <= end < 2**62:
                out.append((end - start) / 1e6)
    return out


def threads(text):
    """Each thread's (name, ns) by its id."""
    rows = (line.split(" ", 2) for line in text.splitlines())
    return {r[0]: (r[2], int(r[1])) for r in rows if len(r) == 3 and r[1].isdigit()}


def at(sorted_ms, share):
    return sorted_ms[min(len(sorted_ms) - 1, int(len(sorted_ms) * share))]


def busiest(before, after, n=6):
    spent = [(ns - before.get(tid, ("", 0))[1], name) for tid, (name, ns) in after.items()]
    return [(name, ns / 1e6) for ns, name in sorted(spent, reverse=True)[:n] if ns > 0]


def line(name, ms, spent):
    ms = sorted(ms)
    shown = (
        f"{len(ms)} frames, main thread p50 {at(ms, 0.5):.1f} p90 {at(ms, 0.9):.1f} max {ms[-1]:.1f} ms, "
        f"{sum(m > BUDGET_MS for m in ms)} over {BUDGET_MS}"
        if ms
        else "no frames"
    )
    return f"{name}: {shown}; processor: " + ", ".join(f"{t} {m:.0f} ms" for t, m in spent)


def main(name, stats, before, after):
    def read(path):
        with open(path, encoding="utf-8") as f:
            return f.read()

    print(line(name, frames(read(stats)), busiest(threads(read(before)), threads(read(after)))))


if __name__ == "__main__":
    main(*sys.argv[1:])
