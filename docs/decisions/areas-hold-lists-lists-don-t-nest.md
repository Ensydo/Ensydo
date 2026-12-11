# Areas hold lists; lists don't nest

Lists used to nest without limit. That cost more rules (loops, depth, a "Lists inside" view option,
trash dialogs) than it gave, so there are two fixed levels instead: areas, and the lists in them.

- **Every list lives in exactly one area; an area holds lists and nothing else** (no tasks, notes
  or habits); lists don't nest. Sections stay the level inside a list. The Inbox and the smart views
  stay outside areas.
  **Why:** two fixed levels are what people actually use (TickTick folders, Things areas), and
  they're easy to explain.
- **Named Areas / Bereiche.** **Why:** short in menus, the same in both languages, means the same
  as in Things; "Spaces" clashes with the code's spaces (every list is one) and suggests switching
  between them.
- **An area is a list record with `kind: 'area'`** (packages/core schema), so it has its own space,
  key, members and owner like any list, and a list goes into it with the parent field or a
  placement (inside a shared area the parent is on the list, otherwise it's the user's own
  placement).
  **Why:** sharing an area is then exactly sharing a parent list (its lists come along, members who
  leave or are removed lose them, keys rotate), with no new server state and no new record kind
  that old clients would park as pending. An old client shows an area as a list.
- **Areas have an icon on a square in their colour**, with the list icon and colour pickers.
- **Clicking an area opens its overview:** its lists' tasks grouped by list, each heading opening
  its list. Adding there goes to the list of the group added in; the header's + to the first list.
- **Every user has a "Personal" / "Persönlich" area:** a real area, renamed, given an icon and
  colour or deleted like any other; its heading shows only once there's a second area (or "Shared
  with you"), so a new user sees a flat sidebar. The app makes it after a sync when the user has no
  area of their own that isn't shared, and before their first new area, so that one doesn't take
  their lists (`ensurePersonalArea`; one derived ID, `personalAreaId`, so two devices make one).
  Deleted or archived, it isn't made again.
  **Why:** a built-in group named "Personal" next to an area the user had named "Personal" read as
  a bug.
- **Lists with no area show in the user's first area of their own that isn't shared** (normally
  "Personal"), or in a built-in "Personal" group while they have none. A list with no parent (made
  by an older client) is written there the first time it's moved.
  **Why:** no migration needed for flat lists; in a shared area it would look shared.
- **A list shared alone lands in "Shared with you"**, a built-in group (no page, can't be renamed,
  only shown while it has lists); its member files it into one of their own areas, for themselves
  only (a placement). A list shared alone can't go into a shared area: only its owner can share it
  further.
- **Moving a list into a shared area asks "Share … with …?"; out of one, "Stop sharing … with
  …?"** Only the list's owner moves it out of a shared area; members can add lists to it and
  reorder them.
  **Why:** a list has exactly one owner; a member moving the owner's list into their own area
  would take it away from the owner.
- **Deleting an area asks: move its lists to another area, or trash them with it.** **Archiving an
  area archives its lists with it, or moves them first, asked the same way; the area shows in
  History › Archive.** The last area can't be deleted.
- **Areas are dragged to reorder them** (per user, like lists); **a folded area shows its red count
  on its heading.**
- **Where it isn't obvious which area a list is in, its name carries it: "Personal › Groceries"**
  (Today and Upcoming group headings, a task's list chip, search results, the move menu); not while
  there's only one area.
- **Search gets `in:<area>`, the CLI and MCP `--area`.**
- **Nested lists are folded into areas by the app after every sync** (core `foldAreas`,
  nesting.ts): a top-level list with lists inside that the user owns gets a new area of its name,
  icon and colour, and moves into it as its first list, tasks and all ("Home › Home"); lists deeper
  than one level go into the area too, named by their path ("Garden › Beds"). The area of a shared
  list is shared with its people, who join it without being asked (the invitation names the list
  they're in: `holds`). Tasks an older client adds to an area move to the area's first list. No
  task moves in the fold itself.
  **Why:** moving the list keeps its ID, links, sections, habits and comments, where making the
  parent the area would have moved every parent's tasks with copy and purge. The area's ID is
  derived from the list's (keyed with the user's ID key, `foldedAreaId`), so two of the user's
  devices folding at once make the same area instead of two; the same goes for tasks moved out of
  an area (`movedRecordId`). No claim or lock is needed.
- **Imports:** TickTick folders become areas, lists without a folder go to the first area;
  Todoist's top-level projects with sub-projects become areas, deeper projects path-named lists, a
  parent project's own tasks a list with its name; flat imports go to the first area (or an "Into
  area" choice once there are several).
- **Habits** stay as they are: the user's own, or in a list, never directly in an area.
- **Sidebar heading:** an area's icon turns into its fold chevron in place on hover or focus (touch
  keeps the icon and shows the chevron at the end); a hover + beside the ⋯ makes a list in it, and
  "New list here" is the first item of the area's menu.
  **Why:** a chevron floating mid-row at rest looked unsettled; the icon/chevron swap (Notion,
  Linear) keeps the row as clean as a list's.
