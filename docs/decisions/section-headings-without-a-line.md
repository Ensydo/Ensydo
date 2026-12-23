# Section headings: bigger, without a line

A section's or group's heading (lists, Today, Upcoming, boards; web, desktop and the native Android app) is its name at 19 px, a
little heavier than before, with no line after it. Room above it sets it apart: more on phones, less with a
mouse, where an Add a task row stands before it.

- **Its icons go with the text** (the list's icon, the fold arrow, ⋯, +, ›), a phone's large fonts included
  (`--section-icon`, `--section-mark` in `kit.css`; `headingIcon`, `headingMark` in the native app).
- Replaces the hairline after the name, a board's columns included.

**Why:** the headings were hard to find between the tasks: a pixel larger than a row, held apart by a rule.
Size and room do that without a line ("no lines, almost at any cost", [design.md](../design.md)). 21 px with
44 px above it was tried too: on a phone it pushed the tasks too far down.
