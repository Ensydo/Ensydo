"""Prints the centre "x y" of the first UI Automator node whose text, content-desc or
resource-id (a Compose testTag) equals argv[2], from the dump in argv[1]."""
import re
import sys

xml = open(sys.argv[1], encoding="utf-8").read()
want = sys.argv[2]
for m in re.finditer(r"<node [^>]*>", xml):
    attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
    if want in (attrs.get("text"), attrs.get("content-desc"), attrs.get("resource-id")):
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", attrs["bounds"]))
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
