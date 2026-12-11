# Dragging works in every grouping and sorting

**The group decides what a drop changes, the sorting where it lands.** Dropped into a date group
a task takes that day (keeping its time; a lone deadline moves instead, a deadline before the new
day moves along), "Later" next week, "No date" takes every date away; a priority group sets the
priority, a tag group swaps the task's first tag (the one it's grouped by) or takes it off, a list
group (views across lists) moves it to that list with Undo, Today's This Evening sets the evening
flag. Overdue and Pinned take no drops; a task dragged out of Overdue is today's.

- **Sorted by date or priority, a task moved within its own group takes the value of the task
  above it** (below, at the top; never a date in the past). Dropped into another group or section,
  only the group's field (or the section) changes, never also e.g. its priority; sorted by title
  or last change, only the group changes. In manual order it goes between its neighbours of the
  same list. A list's sorted sections and a board's sorted columns take drops too (the section
  changes, not the manual order). Dragging is off only where a drop could change nothing: no
  groups and sorted by title or last change, or several lists mixed in manual order without
  groups.
- **While dragging, the empty groups show** (every day of the week, Later, No date, every
  priority, every list, No tag, This Evening), so a task can go there.
- **Why:** grouping or sorting a view shouldn't cost dragging; this is what TickTick and Things do
  with sorted and grouped views, and the drop says what it changed (a toast with Undo).

**On touch, a task held still and let go selects it only after 1.5 s** (a drag starts after
250 ms); swiping selects quickly. **Why:** a drag that barely moves mustn't turn into a selection.

**Motion:** in grouped views the rows making room and the headings move by our own FLIP
(`Drag.#flipAround`), not dnd-kit's transition. **Why:** dnd-kit moves only the rows whose place
in their group changed, so a group growing above pushed the others down in one frame. The new
order is applied at the next frame, out of the pointer event (the copy under the finger skipped a
frame otherwise). In a list with sections dnd-kit's transition stays, but a row dragged into
another section makes the other sections glide too (`Drag.#glideSections`): only the sections
other than the two, since dnd-kit's glide of a row already counts its own section's move (a FLIP
on that section as well took the row twice as far). The same at the drop.

**Quick edit:** while a task is dragged, the phone's bottom pill gives way to a dashed "Quick
edit" target (a desktop has it at the bottom of the list pane). Held over it for 250 ms it opens
into When (Today, Tomorrow, Next week, No date), Priority, Section (in a list with sections; else
Move to a list) and Complete; let go on one, only that changes, with Undo, and what the task
already has shows greyed. Meanwhile the list shows as it was and doesn't scroll. It works in
every view, also those that can't reorder. Today and Tomorrow in the desktop sidebar take dropped
tasks too, as lists do. **Why:** a quick reschedule or reprioritise on the phone without opening
the task, and dragging means something even where the order can't change; the hold keeps a drag
past the pill to the list's end from opening it.

**A board's columns are any grouping:** a board is grouped by section, date, priority or tag (no
"none": it's columns), with the same drop rules as a grouped list; while a card is dragged the
empty groups show as dashed columns, and the columns glide sideways as they come and go. Pinned
tasks stay in their column, completed ones in the Completed column. A grouped board's columns
have no Add task (+ and T write a floating card), and a grouping a board doesn't offer (none, set
in the list layout) shows by section. **Why:** grouping shouldn't depend on the layout.
