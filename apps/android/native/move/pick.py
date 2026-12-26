"""Prints which button to press next, and where: "<number> x y", from the screen's dump in argv[1]. The
patterns after it are tried in order, each on a node's whole text, content-desc or resource-id. Nothing when
none is there. A switch that is on already isn't pressed again: "on"."""
import re
import sys
from html import unescape

xml = open(sys.argv[1], encoding="utf-8").read()
nodes = [
    {k: unescape(v) for k, v in re.findall(r'([\w-]+)="([^"]*)"', m.group(0))}
    for m in re.finditer(r"<node [^>]*>", xml)
]
for number, want in enumerate(sys.argv[2:]):
    for node in nodes:
        names = (node.get("text", ""), node.get("content-desc", ""), node.get("resource-id", ""))
        if node.get("enabled") != "true" or not any(n and re.fullmatch(want, n, re.I | re.S) for n in names):
            continue
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", node["bounds"]))
        if x2 <= x1 or y2 <= y1:
            continue
        if want.startswith("Allow from") and any(n.get("checked") == "true" for n in nodes):
            print("on")
        else:
            print(number, (x1 + x2) // 2, (y1 + y2) // 2)
        sys.exit()
