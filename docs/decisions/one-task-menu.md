# One task menu for rows and the open task, with keys

- **One menu** (`TaskMenuBody`) for a row's right-click, a row's ⋯, the open task's ⋯ and, on
  phones, their sheets: Add tiles (Subtask, Checklist, Tag / Comment, Attach, Drawing), Set (When
  and Priority with their one-click choices in the row, Deadline, Assignee), the task's buttons
  (Done, Pin, Move, Link, Duplicate), More (Follow, Activity, Won't do, Skip, To note, Section,
  Own task), Delete last. Each place fills in what it can do (`TaskMenuModel`).
- **Quiet**: no solid fills, group headings and room between groups; one line only above More and
  Delete. A new task or a note keeps every tile and button in its place, greyed out where it can't
  be used yet.
- **⋯ only, last in the bottom row** (before Save or ✓); no separate ⊕ "add" menu. The bottom
  row's buttons are 48 px with 22 px icons on phones, 32 px with 18 px icons on desktops, 4 px
  apart. ⤢ is beside the title in the side panel and a floating card (beside their ✕); a desktop
  card in place keeps it in its bottom row, since its title must stay as wide as its row's.
- **Keys** (`lib/task-keys.ts`): every entry has one; they work while the menu is open and on the
  open task while it isn't. Shown in tooltips and at the end of plain rows; holding Alt shows them
  all in their corners. **Why:** shown all the time they overloaded the menu.

**Why:** a ⊕ promised "add" while half its menu changed or deleted the task, so people looked
for a ⋯; the row's menu and the open task's menu had grown apart; the bottom row's 17 px icons
were small for a thumb. One menu is one thing to learn, and its keys are learned from it.
