"""Where a step points, in px: prints "x y", or nothing when it isn't on the screen.

  at.py <ui.xml> <width> <height> <last x> <last y> <where>

<where> is one of:
  50%,80%          a place on the screen
  +0%,-30%         from where the finger was last (both signed)
  <target>         the centre of a node: its testTag, text or content description, in full
  ~<part>          the same, containing this
  row:<title>      the row of the task with this title; check:<title> its check box
  <target>[2]      the second such node, top to bottom as the tree has them
  <target>@10%,50% a place inside the node rather than its centre
  <where>||<where> the first of them that's there (Android's own pages name a button differently)
"""
import html
import re
import sys

PLACE = r"(\d+(?:\.\d+)?)%,(\d+(?:\.\d+)?)%"


def nodes(xml):
    for m in re.finditer(r"<node [^>]*>", xml):
        a = {k: html.unescape(v) for k, v in re.findall(r'([\w-]+)="([^"]*)"', m.group(0))}
        box = [int(n) for n in re.findall(r"-?\d+", a.get("bounds", ""))]
        if len(box) == 4 and box[2] > box[0] and box[3] > box[1]:
            yield a, box


def names(a):
    return [v for v in (a.get("resource-id"), a.get("text"), a.get("content-desc")) if v]


def task_tag(tree, title, nth):
    """The id of the nth task row that holds this title: the last row tag before it in the tree."""
    row, rows = None, []
    for a, _ in tree:
        m = re.fullmatch(r"task-([0-9a-f-]+)", a.get("resource-id", ""))
        row = m.group(1) if m else row
        if row and row not in rows and title in (a.get("text"), a.get("content-desc")):
            rows.append(row)
    return rows[nth - 1] if 0 < nth <= len(rows) else None


def find(tree, target):
    nth = 1
    m = re.fullmatch(r"(.*)\[(\d+)\]", target)
    if m:
        target, nth = m.group(1), int(m.group(2))
    for prefix, tag in (("row:", "task-"), ("check:", "check-")):
        if target.startswith(prefix):
            row = task_tag(tree, target[len(prefix) :], nth)
            if row is None:
                return None
            target, nth = tag + row, 1
            break
    part = target[1:] if target.startswith("~") else None
    hits = [
        box
        for a, box in tree
        if (any(part in n for n in names(a)) if part else target in names(a))
    ]
    return hits[nth - 1] if 0 < nth <= len(hits) else None


def at(xml, width, height, x, y, where):
    if "||" in where:
        found = (at(xml, width, height, x, y, one) for one in where.split("||"))
        return next((place for place in found if place), None)
    m = re.fullmatch(PLACE, where)
    if m:
        px, py = width * float(m.group(1)) / 100, height * float(m.group(2)) / 100
        # The last pixel, not one past it: a touch there is dropped.
        return min(round(px), width - 1), min(round(py), height - 1)
    m = re.fullmatch(r"([+-]\d+(?:\.\d+)?)%,([+-]\d+(?:\.\d+)?)%", where)
    if m:
        px, py = x + width * float(m.group(1)) / 100, y + height * float(m.group(2)) / 100
        return max(0, min(round(px), width - 1)), max(0, min(round(py), height - 1))
    fx, fy = 50.0, 50.0
    m = re.fullmatch(r"(.+)@" + PLACE, where)
    if m:
        where, fx, fy = m.group(1), float(m.group(2)), float(m.group(3))
    box = find(list(nodes(xml)), where)
    if box is None:
        return None
    return (
        round(box[0] + (box[2] - box[0]) * fx / 100),
        round(box[1] + (box[3] - box[1]) * fy / 100),
    )


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as f:
        found = at(f.read(), *(int(v) for v in sys.argv[2:6]), sys.argv[6])
    if found:
        print(*found)
