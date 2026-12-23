# How the iOS app looks

> **Draft.** To be redone from the Android app's final screenshots; don't build from it yet.

The iOS app looks like the native Android app, with as little difference as possible, except where the platform differs: the system's glass bars, sheets, menus, swipes and Dynamic Type stay. This page says what to match, part by part. Sizes are points, the same number as Android's dp and sp, at the default text size and Normal density.

**Never copy a number that has a name.** Colours, type, corners, row padding and motion come from `Look/Tokens.swift` (`scripts/tokens.ts`, from Android's `Tokens.kt` and `Theme.kt`). The names below are those. What stands here as a number has no token.

The pictures to compare with are in `apps/android/native/app/screenshots/` (`<name>-light.png`, `<name>-dark.png`), named at each part. Where a picture and this page disagree, this page says why, or the page is out of date.

## Surfaces and colour

The owner's rules of 2026-12-23, for every screen ([more](../../docs/design.md#surfaces-lines-shape)):

- **No hairline outlines.** Good: a white group on a grey page, rows apart by space. Bad: a framed group with lines between its rows.
- **An item's surface is lighter than what it lies on:** white on grey in light mode, a lighter grey in dark mode.
- **Colour sparingly.** Good: a menu with icons in `foreground`, only Delete in `destructive`. Bad: a coloured tile for every action.

## Page

Pictures: `list`, `today`, `upcoming`.

|                        |                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Ground                 | `background`, solid, to all four edges                                                                                               |
| Content                | starts 16 from the side, ends 16 from the other                                                                                      |
| Title                  | the page's first item, scrolls with it: icon 24 in the page's colour in a 32 box, 8 gap, name in `title`; 44 high, 12 above, 8 below |
| Once the title is gone | the name as the inline title of the system's glass bar                                                                               |
| Buttons                | View options and ⋯ in the system's bar, icons 20 in `foreground`                                                                     |

The system's large title (34) is much bigger than Android's and has no icon: use the inline title with our own row under it.

## Task row

Pictures: `rows`, `rows-selecting`, `rows-large-text-light`.

|                                    |                                                                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Row                                | 44 high with one line: 7 + 30 + 7 (`RowPadding`). No line between rows, no gap                                   |
| Pressed or flashing area           | 8 from the screen's sides, corner `row`                                                                          |
| Box                                | 19 square, corner 0.32 of its side, ring 1.5 in the priority's colour, else `foreground` at 30 %                 |
| Done box                           | filled `mutedForeground` at 55 %, tick 14, stroke 1.75 in `background`                                           |
| Box's left edge, title's left edge | 16 and 46 from the screen's side. The box is centred on the title's first line                                   |
| Title                              | `rowTitle`, 2 lines at most, `foreground`; done: `mutedForeground`, not struck through; won't do: struck through |
| Subtask                            | 24 further in per level                                                                                          |
| Target                             | at least 44 × 44 around the box                                                                                  |

**Details** (date, progress, list, tag, marks): `rowMeta` with tabular figures in `rowDetails`, parts 10 apart, icons 12 at 70 %, tag dot 6. Late dates are `destructive`, today's `info`, both medium.

They stand **beside the title's last word**, 8 after it, when there are at most 3 parts and 40 stays free after them; else on a line of their own under the title. A second line makes the row taller, so this is what most changes how a list looks.

Icons are Lucide, as on Android, not SF Symbols: `RefreshCw`, `CalendarDays`, `Bell`, `Hourglass`, `MessageSquare`, `File`, `TextAlignStart`; progress is a ring, not a checklist icon. SF Symbols stay in what the system draws itself (tab bar, menus, swipes, alerts).

## Section heading

The owner's choice of 2026-12-22 ([decision](../../docs/decisions/section-headings-without-a-line.md)), built on the web. **Android's pictures still show the old one** (17, with a line): build the new one.

|            |                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------- |
| Name       | 19 on a 26 line, weight 650 (`.semibold`), in the list's or group's colour, else `foreground` |
| Line       | none                                                                                          |
| Icon       | 18, 6 before the name                                                                         |
| Height     | 42                                                                                            |
| Above      | 32; 10 right under an "Add task" row                                                          |
| Folded     | chevron 14 after the name, `subtleForeground`                                                 |
| Its ⋯ or + | 16 in a 44 target at the end of the row, `subtleForeground`                                   |

The colours: Pinned violet with a pin (no token: name `#7F22FE`, dark `#A684FF`; pin `#8E51FF` in both), Overdue `destructive` with a clock, Inbox `inbox`, a list's group in the list's colour with its icon, This Evening `foreground` with a quiet moon, Completed `foreground`.

Headings inside the task card (Subtasks) are small: `xs`, medium, `mutedForeground`.

## Browse

Pictures: `browse-areas`, `browse-progress`. On Android it's a sheet, on iOS a tab: the same rows on `background`.

|                    |                                                                                  |
| ------------------ | -------------------------------------------------------------------------------- |
| Row                | 44 high, corner `item`, 10 from the screen's sides, 12 inside                    |
| Icon, gap          | 20, then 12 to the name                                                          |
| Name               | `row`, `foreground`                                                              |
| Current or pressed | filled `sidebarAccent`, name `rowMedium`                                         |
| Counts             | late in `countLate` `destructive`, then today's in `count` at 60 %, 6 apart      |
| Area               | its icon on a tile in the area's colour, name in `rowSemibold`, chevron after it |
| List in an area    | 32 further in, so its icon starts under the area's name                          |
| Search             | a field on `fillQuiet`, corner `control`, 44 high at least                       |

## Task card

Pictures: `task-card`, `task-card-full`, `card-chips`, `task-card-subtasks`, `task-card-checklist`.

On Android it floats 6 from the sides with corner `card` and rides out of its row; swiped up, it fills the screen. On iOS it's the **system's sheet** with a medium and a large detent and the system's grip and corners. What's in it is Android's:

|             |                                                                                                                                                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ground      | `card`                                                                                                                                                                                                            |
| Title       | `cardTitle`, not larger: it's the row's title, opened. Box 20 at 12 from the side, title at 42                                                                                                                    |
| Order       | title, notes, subtasks or checklist, files, comments; 16 between them, 24 before comments                                                                                                                         |
| Chips       | at the bottom, above the band, not under the title: 32 high, corner 8, 13 inside at the sides, text `body`, 6 apart. Only what's set is there                                                                     |
| Band        | at the bottom, 60 high, black at 3 % (dark: 10 %) over the card                                                                                                                                                   |
| In the band | the list's icon 18 on a 32 tile (corner `tile`, `foreground` at 5 %), 10, the list's name in `row` with the section under it in `micro`; ⋯; a round 42 button with a white tick in `primary` that closes the card |

So there's no navigation bar in the card: the list's name is in the band.

Subtasks stand on `muted` at 60 %, corner `tile`, 4 inside; box 16, text `body`.

## Sheets and menus

Pictures: `list-edit`, `when`, `account-sheet`.

|                          |                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Sheet                    | the system's, on `popover`                                                                                                                  |
| Title                    | `sheetTitle`, centred                                                                                                                       |
| Field                    | `input` on `fillQuiet`, corner `control`, 12 inside at the sides, 11 above and below; label above in `label`, `mutedForeground`. No outline |
| Main button              | 48 high, corner `item`, `primary`, `rowSemibold`, 16 from the sides                                                                         |
| Second button            | the same with a 1 `outline` edge and no fill                                                                                                |
| Row of a menu in a sheet | 48 high at least, icon 18 to 20 in `mutedForeground`, 12, name in `row`. What deletes is `destructive` and last                             |

A short menu on a button (⋯, priority) is the system's `Menu`, as Android uses its own.

**Undo:** one toast above the tab bar, `state` with `stateForeground`, for 6 seconds.

## What iOS keeps

- The glass tab bar, bars and toolbar buttons. Content under them stays solid: no material behind rows, cards or headings.
- Sheets with detents, the edge swipe back, context menus, swipe actions, system alerts, the date picker.
- San Francisco. Android uses its system font too.
- Dynamic Type, through `.type(…)`. At the large sizes a row grows and nothing is cut off.
- 44 as the smallest target, also where Android has 36.

## Not decided yet: don't build these

They're behind switches on Android (`ui/DevSwitches.kt`), off, until the owner picks. Pictures with `-a-`, `-b-`, `-c-` or `-A-`, `-B-`, `-C-` in the name show them.

- Lists as rounded, tinted groups (`list-groups`), the large coloured header (`list-header`), sheets with tiles or joined groups (`task-card-more`, `when`).

The new navigation (Inbox, Today, Upcoming, Browse in the bar and + beside it) is chosen but still being built on Android. The tab bar can have these four places now; routines as circles, the week strip and Browse's tiles wait until they're on Android.
