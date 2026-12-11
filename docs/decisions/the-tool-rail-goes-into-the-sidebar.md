# The tool rail goes into the sidebar

> **Superseded in part:** Search is an icon button on the sidebar head's first row, beside the bell (`SidebarHead`), not a view row above the lists.

On desktops there is no narrow tool rail at the window's left. Its tools are in the sidebar itself,
one island from the window's edge; phones keep their bottom bar and drawer.

- **The head** (`SidebarHead.svelte`): the account (picture and name; local mode says "This
  device"; cut with an ellipsis only when it still doesn't fit, the tooltip has it whole) and the
  bell (Updates, with the count of unseen reminders) beside it; under it Tasks · Habits · Calendar
  as a segmented control. The segments drop their icons, then shrink their words, rather than cut a
  word (German's "Gewohnheiten").
- **Search is the last built-in view row** (below Assigned to me, above the lists; Ctrl/⌘ K at its
  end, never shown as selected). **History is an icon button at the sidebar's bottom**, left of
  the fold.
- **The account menu** has Completed and the app's links (Website, Downloads, Reload page) in a
  small group of their own before Log out.
- **The sidebar stays in every tool.** Tasks: New task (its key T), the Inbox and smart views with
  grey icons, the lists. Habits: New habit (H), All habits, the categories (a click scrolls the
  Habits page to that heading) and the lists. Calendar: New task into the Inbox (I), its small
  month and what shows. Updates and History: the Tasks lists. The calendar keeps its own
  folded/out setting.
- **Folding** is at the sidebar's foot (Ctrl/⌘+\\); folded, a button at the window's top left
  brings it back, the islands' layout leaving it room (`FOLDED_ROOM`), and the left edge still
  peeks it out.
- **Width:** the edge drags the whole sidebar's width (`lib/sidebar-width.ts`: 290 px by default,
  270–480 px). A width saved while the rail still stood beside it comes over with the rail's width
  added (`ensydo:sidebar-w`, from `ensydo:sidebar-width`), so the list stays where it was.

**Why:** the rail and the sidebar beside it were two columns of navigation; one sidebar with its
tools on top reads calmer and gives the list the same room, and Habits and the calendar get a
sidebar of their own instead of none.
