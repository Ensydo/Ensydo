"""The cold starts of start.sh as a table: the median of each step, per APK and state.

start-table.py <starts.txt> <name>…  (a line: <name> <state> <step>=<ms> …)
"""

import re
import statistics
import sys


def read(lines):
    """{(name, state): {step: [ms, …]}}"""
    found = {}
    for line in lines:
        name, state, *steps = line.split()
        into = found.setdefault((name, state), {})
        for step, ms in (s.split("=") for s in steps):
            if re.fullmatch(r"\d+", ms):
                into.setdefault(step, []).append(int(ms))
    return found


def table(found, names):
    out = []
    for state in ("fresh", "compiled"):
        cols = [(n, found[n, state]) for n in names if (n, state) in found]
        if not cols:
            continue
        # In the order the last APK reaches them; the CPU time isn't a moment, so it goes last.
        medians = {s: statistics.median(v) for _, c in cols for s, v in c.items()}
        steps = sorted(medians, key=lambda s: (s == "cpu", medians[s]))
        out += [f"**Cold start, {state}** (median ms since the process began; lowest to highest)", ""]
        out += ["| Step | " + " | ".join(n for n, _ in cols) + " |", "| --- |" + " --- |" * len(cols)]
        for s in steps:
            cells = [f"{statistics.median(c[s]):.0f} ({min(c[s])}–{max(c[s])})" if s in c else "" for _, c in cols]
            out.append(f"| {s} | " + " | ".join(cells) + " |")
        out.append("")
    return "\n".join(out)


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as f:
        print(table(read(f), sys.argv[2:]))
