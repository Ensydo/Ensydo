"""A UI Automator dump (argv[1]) as text, one node per line that shows, says or does something:
where it is and how big, in dp (argv[2]: the screen's dpi), its testTag, its words. For reading
gaps, alignment and touch targets off a screen."""
import sys

from at import nodes

with open(sys.argv[1], encoding="utf-8") as f:
    xml = f.read()
dp = int(sys.argv[2]) / 160
print("    x      y      w      h  (dp)")
for a, (x1, y1, x2, y2) in nodes(xml):
    does = [k for k in ("clickable", "scrollable", "checked", "selected") if a.get(k) == "true"]
    if a.get("clickable") == "true" and min(x2 - x1, y2 - y1) / dp < 47.5:
        does.append("under-48dp")
    said = [f"#{a['resource-id']}"] if a.get("resource-id") else []
    said += [repr(v) for v in (a.get("text"), a.get("content-desc")) if v]
    if said or does:
        size = "".join(f"{v / dp:7.1f}" for v in (x1, y1, x2 - x1, y2 - y1))
        print(size, " ", " ".join(said), f"[{', '.join(does)}]" if does else "")
