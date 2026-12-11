# Nested tags, renaming and the tag filter bar

- **A tag is nested by a "/" in its name** ("work/meeting" is inside "work"); still plain strings, no tag records and no schema change. The tree is derived from the names in use (a parent nobody uses is implied). The tag view of a parent includes its children's tasks; Search lists tags as a tree (indent, fold chevron) while nothing is typed and flat while typing, because the sidebar has no tags.
  **Why:** Things/TickTick-style nesting without new sync work.
- **Renaming a tag rewrites every task that has it (and the tags inside it) in one `updateItems` write, moves the picked colours, and onto an existing tag merges them;** Undo puts the old tags and colours back. It is in the tag view's ⋯.
  **Why:** tags have no records, so a rename is a rewrite of the items; one transaction means all or none.
- **The tag filter bar (chips above a list, Today, Upcoming and the other task views) is part of the page filter:** `TaskFilter.tags`, session state, cleared when the view changes. A task needs every chosen tag, a parent chip matches its children; it is hidden while no task in the view has a tag.
