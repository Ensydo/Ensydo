"""Prints the centre "x y" of the first UI Automator node whose text or content-desc equals
argv[3] (ignoring case) below the node whose text is argv[2], from the dump in argv[1]: a
notification's button under its title."""
import re
import sys

xml = open(sys.argv[1], encoding="utf-8").read()
head = None
for m in re.finditer(r"<node [^>]*>", xml):
    attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
    text = attrs.get("text") or attrs.get("content-desc") or ""
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", attrs["bounds"]))
    if head is None and text == sys.argv[2]:
        head = y1
    elif head is not None and y1 > head and text.lower() == sys.argv[3].lower():
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
