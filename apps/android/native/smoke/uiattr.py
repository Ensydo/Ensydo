"""Prints one attribute (argv[3], e.g. text or focused) of the first UI Automator node whose
resource-id (a Compose testTag) equals argv[2], from the dump in argv[1]; nothing when there's none."""
import html
import re
import sys

xml = open(sys.argv[1], encoding="utf-8").read()
for m in re.finditer(r"<node [^>]*>", xml):
    attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(0)))
    if attrs.get("resource-id") == sys.argv[2]:
        print(html.unescape(attrs.get(sys.argv[3], "")))
        break
