# Components: stock Material 3 or our own

The native app mixes styled stock Material 3 components with our own, by a decision on the
design (the "mixed approach"). Both take their looks from the same tokens (`ui/tokens/Tokens.kt`,
generated from the web's CSS by `tokens/generate.ts`, `pnpm tokens:android`).

## Stock Material 3, styled

Use the stock component and style it, don't rebuild it:

- the collapsing title bar
- `SwipeToDismissBox` (its mechanics; the actions drawn behind are ours)
- `DropdownMenu` (a header's ⋮ is our own card, below), with our Lucide icons (`LucidePaths`, one file per icon in `ui/lucide/`) in `leadingIcon`
- sheets (`ModalBottomSheet`) and the controls in them. In the making (Settings › Developer, Bottom sheets): a menu's rows are `SheetMenu`, a page's head `SheetHead` (ui/SheetMenu.kt), and what a sheet opens is a page of it, `SheetPages`, not a second sheet
- `FilterChip`
- the + FAB
- the `DatePicker` grid inside our date sheet
- text buttons: ours (`ui/Material.kt`'s `TextButton`), never M3's, whose blue can't be read on a dark
  card (`StockButtonsTest`)
- `SingleChoiceSegmentedButtonRow` (`ui/Choice.kt`) for a choice of a few, and a sheet with
  `RadioButton`s for a longer one (Settings' `SelectRow`: text size)

They're styled in one place, `ui/Material.kt`: `EnsydoMaterial` (inside `EnsydoTheme`) gives
`MaterialTheme` the web's colours (`ColorScheme`), type (`Typography`), corners (`Shapes`) and
touch size (`LocalMinimumInteractiveComponentSize`, 44 dp: the web's touch control). Pass a
component's `*Defaults` (colours, shapes) from the tokens where the theme doesn't reach; never
literal values. Two slots differ from the web: `DropdownMenu` takes
`shape = RoundedCornerShape(Radii.radiusXl)` and the + FAB `CircleShape`.

## Our own

Built from the tokens (`LocalColors.current`, `Type`, `EnsydoTokens`):

- task rows (`ui/TaskRow.kt`)
- the task card (`ui/TaskCard.kt`)
- the time picker
- a page's messages (`ui/UndoToast.kt`: `MessageHost`, `MessagePill`): a pill in the +'s row, on stock
  `SnackbarHostState`; the stock host grows its content in, also with Animations off
- the search card
- quick add
- section headers
- a page's or sheet's main button: `PrimaryButton`, and beside or under it `SecondaryButton` (`ui/SheetParts.kt`):
  one look everywhere, `buttonShape` and 48 dp; only the `modifier` differs
- the header that stays, a darker ground with the title and its buttons (`ui/SunkHeader.kt`, F)
- a page header's title row: `HeadTitle` (`ui/HeadTitle.kt`), its icon, name and link mark, for every header,
  the island and the pill. Icon and gaps never change; a long name gets smaller letters, down to 18 sp, before
  it's cut. The largest size is a switch in Settings › Developer
- a page header's button: `HeaderAction` (`ui/ListHeader.kt`), 44 dp with a 20 dp icon, on a stock
  `FilledTonalIconButton`; several in a group: `Buttons`
- a page's own search in its header: `HeadSearch` (`ui/HeadSearch.kt`), the header's search button turns
  into the field; a page has it under `LocalHeadSearch`, Settings' pages through `SearchedPage`
- a place's views under its header (`ui/ViewTabs.kt`; Upcoming's, Routines'): words on the header, the chosen
  one on a pill that slides to the next. What's chosen on a header, a view or a filter chip, has the
  same ground, `HeaderTones.chosen`, which shows on any header
- the switch between views put away in Month (`screens/calendar/ViewsFold.kt`), by the week strip's `Grip`
- a header's ⋮: `HeaderCard` with `MenuGroups` of `MenuRow`s (`ui/HeaderMenu.kt`), a list's and the calendar's
  (`screens/calendar/CalendarMenu.kt`); a switch in it stays open, what a row opens is a page of the card
- on trial, behind switches in Settings › Developer (`ui/DevSwitches.kt`): the other headers, and lists
  as groups of rounded rows (`ui/ListGroups.kt`: a page's `PageGroups`, `Grounded` round each row)
- the settings' groups and rows (`ui/SettingsGroup.kt`): the whole row is the button and ripples
  ([decision](../../../../docs/decisions/2026-12-27-the-android-app-s-settings-rows-are-the-buttons.md)):
  - an action: `ActionItem` (`destructive`: red); one about a thing in the row, with its word at the end: `WordRow`
  - a choice: `SelectRow`; a switch: `SwitchRow`; a link: `LinkRow`
  - a group's main button: `PrimaryButton` with `GROUP_BUTTON`
  - asking first: `ConfirmSheet`; a switcher alone on the page: `BareGroup`
  - a press of your own in there: `rowTap`, not `tap`
- the bottom pill (`ui/NavPill.kt`): its surface morphs into the Browse and Search cards and the
  +'s hold menu grows from it, with the web's gliding highlight, which no stock bar or floating
  toolbar does (`NavigationBar` also fixes its 80 dp height and item layout); its items,
  highlight and spacing follow the web's MobileNav
- the bar while tasks are selected (`ui/BulkBar.kt`): on the bottom pill's surface, in its place. That surface is
  `Modifier.islandPill` (`ui/IslandLook.kt`; `drawIsland` where it's drawn by hand): anything floating at the bottom
  takes it
- a tag: its colour as a `Dot` (`ui/Dot.kt`), `DotSize.InLine` in a chip or a line, `DotSize.Row` in a row to pick
  from. The tag icon means tags in general, never one of them
