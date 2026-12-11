# A subtask in another section than its parent shows there, still its subtask

- **Under its parent while in the same section, a row of its own in another one** (core's
  `isApart`, `sectionGroups`, `listRows`): in a list by its sections and on a board by section, a
  subtask in another section than its parent (both open) shows in that section as a row (a card)
  of its own, "↰ <parent title>" first on its details line. Under the parent only the subtasks in
  its section show (`subtasksWith`), and a quiet line under them says where the others are ("1 in
  Doing · 1 in Review", `subtasksAway`); the parent's count still counts them all. The open parent
  lists all of them, those elsewhere with their section's name. Other views (Today, tags, a list
  grouped by date) show subtasks under their parent. Completed subtasks, and the open
  subtasks of a completed task, stay under it. **Why:** when a subtask always showed under its
  parent, its own `section` was stored but never shown: Move to section on a subtask changed
  nothing on screen, and subtasks moved into another section (by the CLI, say) never showed there. Unlinking on a move (option B) would forget the parent;
  showing the link only in the details (C) makes every subtask a flat row.
- **Moving a task to another section takes along the subtasks that are with it** (core's
  `withSubtasksAlong`, in `updateItem`/`updateItems`, so the app, the CLI and the MCP tools do the
  same): those in the section it leaves, what's under them, and its completed ones (they show
  under it), in the same write; the ones in another section stay (a section that's gone counts
  as none, as on screen). A moved copy's subtasks (another
  list) all go into the section it's put in. An Undo puts back only what the move changed
  (`updateItems(…, { along: false })`). **Why:** "the subtasks that are with it" go where it goes,
  as they already did on screen.
- **Move to section and a drag into another section keep the link, one rule:** a subtask dragged
  out of its parent into another section stays its subtask there; let go at the top of its own
  section it's a task of its own. After either, the Undo offers "Make it a task" too. Make it a normal task on a
  subtask shown in another section leaves it where it is.
- **`ensydo ls` prints such a subtask in its own section with `↰ <parent code>`** (and any subtask
  listed without its parent, e.g. `ls --section Doing`).
- **Open subtasks get their parent's section once** (`alignSubtaskSections`, the web app after
  each sync, the CLI twice a day): where an open subtask of an open task holds another section
  that was written before `SUBTASK_SECTIONS_SINCE` (when subtasks began to show in their own
  section), it's given its parent's,
  with what was with it. It writes that value stamped just after the one it replaces, not now.
  **Why:** those sections were written without being seen, and the subtasks would have jumped
  away from their parents by themselves. Every device runs it, old tabs and devices updated later
  go on writing, and a device can run it on stale data (offline, before its pull): touching only
  values from before the change and stamping them just after the old value, its write beats the
  old value everywhere and loses to any section set since, on any device, whenever that arrives.
  So a subtask moved on purpose is never moved back, and running it again or on several devices
  at once changes nothing more (`subtask-sections.test.ts`). An old build moving a parent without
  its subtasks is still followed (their values stay older), until one of them is moved since. A
  subtask moved since the cutoff (by an `ensydo` CLI before its update, say) is taken as meant:
  it shows in its section. It writes no activity history (`writeMany(…, { history: false })`):
  nobody moved them, and every device would say so.
