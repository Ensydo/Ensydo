# How the iOS app looks

The owner's rules, for every screen ([more](../../docs/design.md#surfaces-lines-shape)):

- **No hairlines.** No outlines, no lines between rows: space and a lighter surface do that. Bad: a framed group with lines between its rows.
- **Colour very sparingly.** Icons and text are `foreground` or `mutedForeground`. Colour is for `primary` on the one main button, a list's own colour, the Inbox's and the built-in views' icons (`Tone.inbox`, `Tone.view`, the same on every platform), priority, late and today. Bad: a coloured tile for every action.
- **An item is lighter than what it lies on:** white on grey in light mode, a lighter grey in dark mode.

The app looks like the native Android app, except for [what iOS keeps](#what-ios-keeps). Sizes are points, the same number as Android's dp and sp, at the default text size and Normal density. **Never copy a number that has a name:** colours, type, corners and row padding come from `Look/Tokens.swift`; the names below are those.

The pictures are the 57 of the Android app, light and dark (`01-inbox` to `57-get-started`; the task K5EMCfye says how to fetch them). Each has a `.txt` with every element's place and size. Look at both modes. [Some parts of them aren't to be copied](#dont-copy-these).

## Page

The owner's decision of 28 December 2026 ("Build the new iphone concept"), so here iOS differs from Android's pictures on purpose. One header for every page: `.header(…)` in `Look/Header.swift`.

|                 |                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ground          | one plain `background` to all four edges: no grey header, no round corners, no line. Settings: their grey, also one ground                                                                                                                                                                                                                                     |
| Content         | starts 16 from the side, ends 16 from the other                                                                                                                                                                                                                                                                                                                |
| Title           | large, on the page: `header` (34 bold) with its icon 29 in the page's colour, 10 between them, 16 from the side. Settings, Browse and calendars have no icon. A line under it (the date, the year) in `mutedForeground`                                                                                                                                        |
| While scrolling | icon and title follow the finger into the bar and shrink on the way (`TitleGlide`), and end left aligned in line with the buttons, right beside the back button if there's one. They touch neither side's buttons. A long name uses the page's full width, on two lines at most, and gets an ellipsis only in the bar. Reduce Motion: the two places crossfade |
| Under the bar   | the content fades and blurs softly: the system's scroll edge effect, and a fade of our own behind the small title                                                                                                                                                                                                                                              |
| Buttons         | the system's, in glass: search and ⋯ on the right. ⋯ is a system menu; View options is its first entry                                                                                                                                                                                                                                                         |
| What stays      | the switcher (the system's segments) and Upcoming's week days stay under the bar; a page that doesn't scroll as a whole has its title in the bar from the start                                                                                                                                                                                                |
| Tag filter      | under the title: a chip on `chip` with the tag icon and "Tags"                                                                                                                                                                                                                                                                                                 |
| +               | 60 round in `primary`, bottom right above the tab bar                                                                                                                                                                                                                                                                                                          |

A page never draws its own bar or title: what's missing goes into the one header.

## Task row

Pictures: 01, 05, 22; selecting: 27.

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

Pictures: 05, 21, 22 ([decision](../../docs/decisions/section-headings-without-a-line.md)).

|                 |                                                                   |
| --------------- | ----------------------------------------------------------------- |
| Name            | `listSection`, in the list's or group's colour, else `foreground` |
| Line            | none                                                              |
| Icon            | 18, 6 before the name                                             |
| Height          | 40                                                                |
| Above           | 32; 10 right under an "Add task" row                              |
| Beside the name | a day's date or "in 3 days", 6 after it, `xs`, `subtleForeground` |
| Folded          | chevron 14 after the name, `subtleForeground`                     |
| Its ⋯ or +      | 16 in a 44 target at the end of the row, `subtleForeground`       |

The colours: Pinned violet with a pin (`Tone.pin`), Overdue `destructive` with a clock, Inbox `inbox`, a list's group in the list's colour with its icon, This Evening `foreground` with a quiet moon, Completed `foreground`.

Headings inside the task card (Subtasks) are small: `xs`, medium, `mutedForeground`.

## Browse

Pictures: 03, 04; updates: 10; account: 11. On Android it's a sheet, on iOS a tab: the same rows on `background`.

|                    |                                                                                  |
| ------------------ | -------------------------------------------------------------------------------- |
| Row                | 44 high, corner `item`, 10 from the screen's sides, 12 inside                    |
| Icon, gap          | 20, then 12 to the name                                                          |
| Name               | `row`, `foreground`                                                              |
| Current or pressed | filled `sidebarAccent`, name `rowMedium`                                         |
| Counts             | late in `countLate` `destructive`, then today's in `count` at 60 %, 6 apart      |
| Area               | its icon on a tile in the area's colour, name in `rowSemibold`, chevron after it |
| List in an area    | 32 further in, so its icon starts under the area's name                          |
| Search             | a field on `fillQuiet`, corner `control`, 44 high at least. Its page: 23, 24     |

## Task card

Pictures: 12 to 18; new task: 19, 20.

On Android it floats 6 from the sides with corner `card` and rides out of its row; swiped up, it fills the screen. On iOS it's the **system's sheet** with a medium and a large detent and the system's grip and corners. What's in it is Android's:

|             |                                                                                                                                                                                                                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ground      | `card`                                                                                                                                                                                                                                                         |
| Title       | `cardTitle`, not larger: it's the row's title, opened. Box 20 at 12 from the side, title at 42                                                                                                                                                                 |
| Order       | title, notes, subtasks or checklist, files, comments; 16 between them, 24 before comments                                                                                                                                                                      |
| Chips       | at the bottom, above the band, not under the title: 32 high, corner 8, 13 inside at the sides, text `body`, 6 apart. Only what's set is there. On `fillQuiet`; only a late or today's date has a tint                                                          |
| Band        | at the bottom, 60 high, black at 3 % (dark: black at 10 %, so darker than the card)                                                                                                                                                                            |
| In the band | the list's icon 18 on a 32 tile (corner `tile`, `foreground` at 5 %), 10, the list's name in `row` with the section under it in `micro`; checklist and ⋯, icons 22 in `mutedForeground`; a round 42 button with a white tick in `primary` that closes the card |

So there's no navigation bar in the card: the list's name is in the band.

**New task** is the same card: box, title, "Add a note", chips once something is set, and the band with the list, When, checklist and ⋯. With text the round button adds the task (on Android it's the microphone without).

Subtasks stand on `muted` at 60 %, corner `tile`, 4 inside; box 16, text `body`.

## Sheets and menus

Pictures: 11, 13, 14, 25, 26; When: 44 to 49.

|                          |                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Sheet                    | the system's, on `popover`                                                                                                                  |
| Title                    | `sheetTitle`, centred                                                                                                                       |
| Field                    | `input` on `fillQuiet`, corner `control`, 12 inside at the sides, 11 above and below; label above in `label`, `mutedForeground`. No outline |
| Main button              | 48 high, corner `item`, `primary`, `rowSemibold`, 16 from the sides                                                                         |
| Second button            | the same on `fillQuiet`, name in `foreground`. No outline                                                                                   |
| Row of a menu in a sheet | 48 high at least, icon 18 to 20 in `foreground`, 12, name in `row`. What deletes is `destructive` and last                                  |

**When:** the field on top, then four tiles (56 high, 8 apart, corner `control`, icon over name), the month, then Start time, Deadline, Repeat and Reminder as tiles two by two, all on `fillQuiet`. The picked day is a round in `state`, not blue; today's number is in `today`. Clear is text in `destructive`; the tick is the one `primary` button.

**Segments** (theme, layout): a `fillQuiet` track with the picked one on `segmentOn`.

A short menu on a button (⋯, priority) is the system's `Menu`, as Android uses its own.

**Undo:** one toast above the tab bar, `state` with `stateForeground`, for 6 seconds.

## Settings

Pictures: 32 to 43. Rows on groups, groups on a grey page.

|          |                                                                                                    |
| -------- | -------------------------------------------------------------------------------------------------- |
| Page     | grey: `cardsColumn` in light, `background` in dark                                                 |
| Group    | `cardsCard`, corner `card`, 8 from the screen's sides, 4 inside above and below, 24 between groups |
| Its name | above it, 24 from the side, `meta` medium, `mutedForeground`, 6 below                              |
| Row      | 44 high, icon 18, name in `row`, chevron 16 in `mutedForeground`. No line between rows             |
| Button   | on `fillQuiet`, `rowMedium` in `foreground`, corner `control`, no outline, no +                    |
| Hint     | under the group, `meta`, `mutedForeground`                                                         |

Use the system's switch, in `primary`.

## Routines and calendar

Pictures: 09, 28 to 31; 08. Routines: the day circles stand right, grey until done; today's has a ring in the routine's colour. The month is the one place with thin lines, between its days.

## iPad

One, two or three columns by the window's width, as in the Android app (`Columns` in EnsydoKit, from `ui/Columns.kt`). The width counts divided by the text's size, so large text gets fewer columns.

| Room         | What's beside each other                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| under 600    | one column: the iPhone's app exactly, in a narrow Split View too. Also any window under 480 high, and every iPhone                                                             |
| 600 to 1199  | the page, and the open task beside it. No task open: the page alone. The tab bar stays                                                                                         |
| 1200 or more | Browse (302), the page, and the open task. No tab bar: Browse has all of it. The page's row or tile in Browse has `fillQuiet` laid under it, and there's no way back beside it |

- **Ground:** `cardsColumn` under all of them, no lines between them. The task is an island on it: `card`, corner 24, 10 from the top and the list, 12 from the right and the bottom.
- **On that ground** Browse's tiles are on `fillQuiet`, as `chip` would hardly show, and their second line goes under the icon and the name, for the whole of it to fit on one line. In dark the card's band is lighter than the card, not darker: the ground's colour would end the island above it.
- **Rows** are 660 wide at most and stay in the middle of a wide page, with the title and the buttons above them. A page that fills its width (the calendar) has its title at the edge, too.
- **The open task's row** is on `fillQuiet`. Another task takes its place at once, another page closes it. What was being typed is saved.
- **An × in the card's top right corner** closes it (44, 6 from the edges, the icon 20 in `mutedForeground`), as on Android's tablet, and so does the band's Done. The title leaves it 34. A sheet has none.
- **A window with its own three buttons** (not the whole screen): the small title in the bar ends after them, and after the back button, which the system puts there too. A tab's name that doesn't fit there whole is left out ("Übersicht" in Browse's column); a list's gets its ellipsis.
- **The guide** points at Browse's tiles for Routines and the calendar, from Browse's own column.
- **It comes** 28 from the right, fading in, in 220 ms. Reduce Motion: at once.
- **A card stays what it was opened as,** a sheet or an island, until it's closed, so that turning the iPad loses nothing half typed. An island in a window that became narrow fills it.
- Everything else that's a sheet on the iPhone (new task, When, Settings) is one here too, the system's.

Not yet as on Android: the layers' own column in Routines, the calendar's days by its width.

## What iOS keeps

- The glass tab bar, bars and toolbar buttons. Content under them stays solid: no material behind rows, cards or headings.
- The system's sheets with detents, grip and corners, the edge swipe back, context menus, swipe actions, system alerts, the date picker.
- San Francisco. Android uses its system font too.
- Dynamic Type, through `.type(…)`. At the large sizes a row grows and nothing is cut off.
- 44 as the smallest target, also where Android has 36.
- Its own tab bar as it's built now.
- Selecting tasks starts from a row's swipe or the page's ⋯ menu: a long press drags the row.
- Completed switches between its two halves with the system's segments, not chips.
- New task has no microphone: the keyboard has one.

## Don't copy these

- **50 to 53:** a navigation on trial. 54, 56 and 57 still have its bar and search button: take only the invitation card, the empty Inbox and the first-steps bubble.
- **57:** the bubble covers the status bar and the title. Keep it below the status bar.
- **03, 04, 11, 53:** your own picture is always a blue "S". Show the picture, or the letters and colour from Profile (34).
- **Not decided yet, so not in the pictures:** a large coloured list header, lists as tinted groups, task menus with tiles. Don't build them.
