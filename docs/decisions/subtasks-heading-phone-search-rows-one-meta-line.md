# Subtasks heading, phone search rows, one meta line

- **A task's subtasks have a heading, "Subtasks 1/3"**, like "Comments (1)", and a chevron on each
  row (it opens, a checklist item doesn't). **Done reads muted, never struck through**, for
  checklist items too, like finished tasks in lists. **Why:** they looked like a second
  checklist, and checklist items were struck through while subtasks weren't.
- **Phone search results put the list and date under the title**, so the title gets the whole
  width. **Why:** the hit was cut ("Prepare Q3 roa…") so the list and date could stay whole.
- **A row's details are one line in a fixed order:** date, progress, comments, attachments, notes
  mark, list, section, tags, assignee. List, section and tags shrink and truncate; two tags show,
  the rest are "+N". **Subtasks and the checklist share one progress** (`1/3` counts both; with
  subtasks it's the button that folds them). The section label doesn't show under section
  headings. Which date and where the line goes: [Task rows](task-rows-details-beside-the-title-or-below-it-quieter-and.md).
  **Why:** dense details that wrapped onto several lines made rows 64, 88 or 132 px tall.
