# Assignee filters take people in or leave them out

The filter bar's Assigned to and a saved filter's assignee chips go round as they're chosen
again: taken in (✓), left out (−, "Not you"), off; Unassigned is an option of the bar's menu too
("Assigned" when left out). A task passes when it's assigned to one of those taken in (if any
are) and to none of those left out (`assigneeMatches` in `packages/core/src/filters.ts`). Saved
filters write a left-out person as `!<id>` in `rules.assignees`.

**Why:** seeing only the tasks not assigned to you is a common need; a second press is the
cheapest control that keeps the bar as clean as before (one chip, one line of hint in its menu),
and no other filter in the app had an include/exclude to follow. The `!` prefix needs no schema
change; an older client reads `!me` as an unknown user ID and matches nothing.
