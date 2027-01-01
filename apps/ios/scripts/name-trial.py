import glob
import json

for log in sorted(glob.glob("/tmp/name-trial-*-touches.json")):
    touches = json.load(open(log))
    try:
        stills = json.load(open(log.replace("touches", "still")))
    except (OSError, ValueError):
        stills = []
    for n, t in enumerate(touches):
        over = t.get("up") or t.get("lifted") or t["reached"] + 1
        near = [s for s in stills if s["to"] > t["down"] and s["from"] < over]
        ours = [s for s in near if any("TouchLog" in f for l in s["looks"] for f in l["stack"])]
        longest = max((s["to"] - s["from"] for s in near), default=0)
        mine = max((s["to"] - s["from"] for s in ours), default=0)
        print(
            f" | name: {'old' if t['old'] else 'new'} touch {n} on {t.get('on')}:"
            f" naming took {t['took'] * 1000:.1f} ms, all at down {t['began'] * 1000:.0f} ms,"
            f" at the end {t['ended'] * 1000:.0f} ms, reached {t['reached'] - t['down']:.2f} s,"
            f" {'up' if t.get('up') else 'taken away'} {over - t['down']:.2f} s,"
            f" stall {t['stall']:.2f} s, noted {longest:.2f} s, with our log in it {mine:.2f} s"
        )
