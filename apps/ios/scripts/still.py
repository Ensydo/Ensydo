"""TRIAL ONLY: what the main thread stood still at while a row was held (Ensydo/StillLog.swift)."""

import json
import sys
from collections import Counter

at = sys.argv[1]
touches = json.load(open(at + "-touches.json"))
stills = json.load(open(at + "-still.json"))
drawn = json.load(open(at + "-redraws.json"))
held = [t for t in touches if t.get("up") and t["up"] - t["down"] > 1 or t.get("lifted")]
for t in held:
    menus = [f"{d['at'] - t['down']:.2f}" for d in drawn if d["what"] == "a row's menu" and 0 < d["at"] - t["down"] < 5]
    print(f" | hold: menu built after {', '.join(menus) or 'never'} s")
    for s in stills:
        if s["to"] < t["down"] or s["from"] > t["down"] + 2.5:
            continue
        print(
            f" |   still from {s['from'] - t['down']:.2f} to {s['to'] - t['down']:.2f} s, computed"
            f" {s['computed']:.2f} s, the watcher waited {s['starved']:.2f} s, {len(s['looks'])} looks"
        )
        # Deepest first in a look: what most of them share, from the outside in.
        seen = Counter()
        for look in s["looks"]:
            seen.update(set(look["stack"]))
        order = max((l["stack"] for l in s["looks"]), key=len, default=[])
        done = set()
        for name in reversed(order):
            if name not in done and seen[name] * 3 >= len(s["looks"]):
                done.add(name)
                print(f" |     {seen[name]:3} {name[:150]}")
