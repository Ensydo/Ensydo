# 2026-12-04: Routines are filed in your own categories; lists made for a routine are hidden

Builds on [2026-12-03: Sharing a routine picks people](2026-12-03-sharing-a-routine-picks-people.md)
(the list underneath stays). The user's decisions on 2026-12-04, from the mockup
https://claude.ai/artifact/KfmTMFAvMQpiT2dpS55YU4:

- **Every routine sits in one of the user's categories**, shared or not (`habitPrefs.category`,
  already personal). The Routines page groups by category by default; its view options switch to
  grouping by list. Grouped by list, each card shows its category as a label.
- **Routines others share with the user land in "Shared with me"** until the user drags them into
  a category. Routines the user shares stay in their category.
- **A list made for a routine is plumbing, never shown as a list**: marked as such on the list
  record (both sides know it, not guessed from its name), left out of the sidebar, Move to, the
  list pickers, search, the trash, the export and Ask. Grouped by list, the Routines page puts all such routines under one
  "Shared with people" heading. Its invitation reads "… shared the routine …". Since no sidebar
  shows it, the routine's menu has Leave routine for someone it was shared with, and moving the
  routine out of it trashes the emptied list. Every list made since carries the mark, `false`
  too; a list record without it (made before, or by an older app version, whose Share still makes
  them) is guessed once, by its owner: a routine's when it's shared, named after its one routine
  and holds nothing else. No cut-off date: an older version's lists keep coming after a release.
- **"Put it in a list" stays a proper option** in the Share dialog, for routines that belong to a
  real list (Familie's chores): they show on that list's page as before and, on the Routines page,
  in the user's category with the list as a label.
- **The Share dialog is one or the other** (the user's pick of the mockup's "Two tabs",
  2026-12-04): a switcher at the top, "With people | In a list" (the app's segmented switcher with
  an icon each, the shared `SegmentSwitch`), and only the chosen side's controls: the person chips
  and Someone new…, or the list picker (the user's lists, and Only me while the routine is shared:
  unshared, picking a list just moves it). The button says what it
  does ("Share with kai", "Move to Launch Plan"). It opens on the side the routine is on now: In a
  list when it's in one of the user's real lists (or was dropped onto one), else With people. The
  explanation under it is plain muted text, no coloured box; Who counts? (Together, Each of us)
  has an icon on each choice. No hairlines.
- **"Shared with me" and "Shared with people" have different icons** (a group of people for the
  first, two people for the second), so the two headings and filters can't be mixed up.
- **A routine the user made in someone else's real list is theirs:** it goes under no category,
  not "Shared with me", until they file it. "Shared with me" is for routines others shared: in a
  list made for a routine, or in a real list where someone else made the routine. Habits now
  record who made them (`createdBy`, kept when a routine moves); older ones without it count as
  someone else's, as before.
- **Deleting a routine keeps its hidden list**, so Undo brings the routine back where it was (its
  people included). Only moving it out trashes the emptied list.
- **The Routines page's sidebar filters** cover categories and lists.
- **Wording:** "category", not "section". A list's section is shared and belongs to one list; a
  routine category is the user's alone and spans everything.

**Why:** the user wants to file a shared routine under his own category (Flossing under Teeth,
shared only with his fiancée), and four routines shared with four people must not make four
sections. A routine with its own members (option C of 2026-12-03) is still not needed: the hidden
list gives the same result with the machinery that exists.
