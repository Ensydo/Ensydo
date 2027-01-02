#!/usr/bin/env python3
"""TRIAL, never to land. Of one block: the gestures, those whose touch screen left two records, and the
fingers taken away, by kind of tap. Each XCTest gesture has a touch screen of its own (a senderID).

  trial.py <ios-says.txt> <trial.log> <way> <block>

Prints " | SCREENS …" lines, and "at <time>" for each time whose whole log is worth keeping.
"""
import collections, re, sys

says, log, way, block = sys.argv[1:5]
taps = []
for line in open(log, errors="replace"):
    m = re.search(r" \| TAP (\S+) (\S+) (\d\d:\d\d:\d\d\.\d{3})", line)
    if m and m[1] == way:
        taps.append((m[3], m[2]))
taps.sort()
def kind(at):
    before = [k for t, k in taps if t <= at]
    return before[-1] if before else "?"


marks = collections.defaultdict(lambda: [0, 0])
gone, lost = collections.defaultdict(list), {}
for line in open(says, errors="replace"):
    if " backboardd[" not in line:
        continue
    at = line[11:23]
    # Its two marks, each with the kind of the tap before it: does a good tap ever have them?
    if "unknown digitizer" in line:
        marks[kind(at)][0] += 1
    elif "previous touch down" in line:
        marks[kind(at)][1] += 1
    m = re.search(r"digitizer did disappear.*?senderID: (0x[0-9A-Fa-f]+)", line)
    if m:
        gone[m[1]].append((at, line[:10], "; touching;" in line))
    elif "canceling paths contacts" in line and "; touching;" in line:
        # Right after the line of its screen.
        near = [(t[-1][0], s) for s, t in gone.items() if t[-1][0] <= at]
        lost[max(near)[1] if near else "?" + at] = (at, line[:10])


rows = collections.defaultdict(lambda: [0, 0, 0, 0])
for sender, lines in gone.items():
    row = rows[kind(lines[0][0])]
    row[0] += 1
    row[1] += len(lines) > 1
    row[2] += sender in lost
    row[3] += len(lines) > 1 and sender in lost
for sender, (at, _) in lost.items():
    if sender.startswith("?"):
        rows[kind(at)][2] += 1
for name, (all_, twice, away, both) in sorted(rows.items()):
    print(f" | SCREENS {way} {block} {name}: {all_} gestures, {twice} doubled, {away} lost, {both} both")
for name, (unknown, skipped) in sorted(marks.items()):
    print(f" | MARKS {way} {block} {name}: {unknown} unknown screens, {skipped} events skipped")
for sender in sorted({s for s, t in gone.items() if len(t) > 1} | set(lost)):
    at, day = (gone[sender][0][:2]) if sender in gone else lost[sender]
    print(f"at {day} {at} {sender}")
