# UI components: what exists

The rule (CRP634ZP): **`apps/web/src/lib/components/ui` owns how controls look** (size, corners,
colours, states, type). App components and pages compose them and lay them out: flex, grid, gap,
margin, width, position. A look that's missing becomes a **variant or a new ui component**, never
classes at the call site. Every component and variant, by pointer and theme:
**`/dev/components`** on any dev server (`pnpm dev`). Tokens behind them: [style.md](style.md)
and `src/routes/kit.css`; where a component comes from: [ui-libraries.md](ui-libraries.md).

## Need X → use Y

| Need                                                       | Use                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any button                                                 | `Button`: `variant` default, outline, secondary, ghost, quiet, muted, destructive, link; `ink`: its label in the text's colour on a muted line                                                                                  |
| A red action beside others                                 | `Button variant="destructive-ghost"`; as a settings row's outlined button `destructive-outline`; deleting from a bar or a row `destructive-tint`; a question's solid red one `destructive-solid`                                |
| Its size                                                   | `size` xs, sm, default, lg; icon-only: icon-xs, icon-sm, icon, icon-lg, icon-round (−, +, a sheet's close)                                                                                                                      |
| A phone sheet's button                                     | `Button size="sheet"` (as round as its cards; `sheet-lg` the one Save), `touch` for a plain one                                                                                                                                 |
| A calendar's arrows, a notice's actions, a panel's ✓       | `Button` `variant="pager"`; `size` notice, notice-quiet; confirm, confirm-lg; a main button while what it does is on `variant="tinted"`                                                                                         |
| Side-by-side choices as buttons                            | `Button size="choice"` (`choice-lg` in a phone's sheet); small round ones `chip`                                                                                                                                                |
| A link inside a sentence                                   | `Button variant="link" size="inline"` (the surrounding text's size)                                                                                                                                                             |
| A header's or toolbar's icon button                        | `Button size="icon-bar"` (dense with a mouse, 44 px on touch; `icon-bar-lg`: bigger icon)                                                                                                                                       |
| A button that is only words                                | `TextButton` (`variant` quiet; more, opens the rest of a panel; action, action-accent; strong, on a coloured bar; link, link-quiet: underlined, in grey small print, where the accent of a `Button variant="link"` is too loud) |
| A chip to press: a filter, a choice, what's set on a task  | `Chip` (`look` plain, fill, ring, set, token; `touch`, `on`)                                                                                                                                                                    |
| A heading that opens or folds what it names                | `HeadingButton` (`quiet` for a fold); a list's section `SectionToggle` (`ghost`, `warn`, `tone`); in the page's title `PageTitleButton` (`look` section, icon)                                                                  |
| An attached file's tile, page, name, play and ×            | `FileButton` (`look` picture, drawing, page, name, play, play-sm, remove); `FilePage` draws a document's first page                                                                                                             |
| The calendar's own rows and buttons                        | `CalendarButton` (`look` title, plan, habit, task, deadline, deadline-touch); a phone month's day `CalendarDayCell`; what's shown, in a group's heading `CalendarLayerButton` (`look` fold, action, eye)                        |
| A button on black: picture editor, file viewer             | `MediaButton` (`look` icon, viewer, action, tool (`tool-lg`), choice, swatch, current, tab, solid, quiet, danger, outline)                                                                                                      |
| Text field, one line                                       | `Input` (`h-control-lg` for a form's main field; `variant` filled, title; `key`, `key-typed`: a recovery key, `code`: a backup code; `underlined`: a filter's name; `heading`: a heading being renamed)                         |
| A name heading its editor, with icon                       | `IconNameField` (`IconTile` + `Input variant="title"`)                                                                                                                                                                          |
| A field with an icon, button or suffix                     | `InputGroup` (`.Root` `size` lg, sheet; `.Button` `size="action"`: its Add; `.Input`, `.Addon`, `.Text`, `.Textarea`)                                                                                                           |
| Text field, several lines                                  | `Textarea`                                                                                                                                                                                                                      |
| Pick a file                                                | `FilePick`, never seen; a Button opens it (`ref.click()`)                                                                                                                                                                       |
| The text field in a row or well with its own edge          | `InlineField` (`size` sm, lg, row): only the text                                                                                                                                                                               |
| The sidebar head's search field                            | `SearchWell` (`.Root`, `.Field`, `.Action`: the tool switcher's track look)                                                                                                                                                     |
| Pick one of a few, inline                                  | `Segment`s on a track with `segmented` (kit.css); `segmented-lg` where it leads a page                                                                                                                                          |
| Pick one of many                                           | `Select` (never a native `<select>`; `.Trigger variant="filled"` beside its label in a sheet, `panel` across a panel)                                                                                                           |
| A small button in a panel of options                       | `PanelButton` (`look` side: beside a select; part: each on or off in a track)                                                                                                                                                   |
| A heading's button, shown while the pointer is on it       | `Button reveal` menu, add (in a `group/section`), file (in a `group/att`)                                                                                                                                                       |
| On/off                                                     | `Switch`; a tick in a list: `Checkbox`                                                                                                                                                                                          |
| A value on a range                                         | `Slider`                                                                                                                                                                                                                        |
| Tabs over content                                          | `Tabs`                                                                                                                                                                                                                          |
| A row in the sidebar's menus                               | `Sidebar.MenuButton` (`variant` heading: an area's, quiet: an action; `opensMenu`: tinted while its menu is open), `Sidebar.MenuItem dragging`, `Sidebar.MenuBadge quiet`                                                       |
| A menu from a button / right click                         | `DropdownMenu` / `ContextMenu`; `DropdownMenu.Content inkIcons`: its icons in the text's colour; `.Item current`: the one you're at                                                                                             |
| The same button many times on a page                       | `DropdownMenu.Late`: the menu is built as the pointer or focus comes to the button                                                                                                                                              |
| A row in a sheet or popover                                | `MenuRow` (`large` in a phone's sheet, `chosen`, `action`); on another element `menuRow()` (lib/utils.ts)                                                                                                                       |
| A row in a phone's ⋯ sheet or in-place menu                | `TouchRow` (`size` row, lines, menu, pick, back, up; `open`, `chosen`, `destructive`)                                                                                                                                           |
| A row of a settings card that opens                        | `CardRow` (`size` lg: two lines or an avatar, xl)                                                                                                                                                                               |
| Which tag it is                                            | `TagDot` (`components/app`; `row` in a menu): the tag icon means tags in general                                                                                                                                                |
| Search with a list                                         | `Command` (`.Item` `variant` more, chip, chip-more)                                                                                                                                                                             |
| Overlay: centred / from an edge                            | `Dialog` / `Sheet`; a question: `AlertDialog` (`Dialog.Title` `variant` large, quiet)                                                                                                                                           |
| A small panel by its trigger                               | `Popover`; a hint: `Tooltip` (or `tip()`); an icon opens it: `Popover.Trigger` `variant` icon, icon-sm, icon-sm-on; heading, a title; ring, a round mark; `Popover.Content clear` only places it                                |
| A date grid                                                | `Calendar`                                                                                                                                                                                                                      |
| The When sheet's buttons (dates, times, reminders, repeat) | `WhenButton` (`look` says which, `size` touch, dense), typed: `WhenField`; its month: `Calendar` parts with `size`                                                                                                              |
| A checklist's line                                         | `ChecklistField` (`line`: hides its grip while written in), `ChecklistButton` (`look` remove, grip, fold), `Checkbox size="line"`; `clip-room` (kit.css) on what folds                                                          |
| The add row at a list's end                                | `AddButton` (`look` first, kind, row)                                                                                                                                                                                           |
| The phone's search: rows, chips, round icons               | `SearchButton` (`look` row, recent, filter, icon; `on`, `lit`); the search dialog's `Command.Button` (`look` remove, field, key), `Command.Root`/`.Input` `sheet`, `.List` `tall`                                               |
| What just happened: Undo and what's beside it              | `UndoButton` (`look` ring, act, act-touch, show; card, card-act, card-show in the phone's card)                                                                                                                                 |
| A colour to pick                                           | `ColorSwatch` (`outline`: none); a hue slider's thumb with its lens `ColorThumb`                                                                                                                                                |
| The shade behind something floating                        | `ScrimButton` (a tap closes; dialogs and sheets have their own)                                                                                                                                                                 |
| A person                                                   | `Avatar`                                                                                                                                                                                                                        |
| Loading                                                    | `Skeleton`, `Progress`                                                                                                                                                                                                          |
| A shortcut                                                 | `Kbd` (`variant` quiet, on-primary, segment)                                                                                                                                                                                    |
| A line between things                                      | `Separator` (rarely: the app has almost no lines; `size` bar, bar-touch between a bar's groups, island in the Undo pill)                                                                                                        |
| The app's sidebar                                          | `Sidebar` (`.MenuButton`, `.Trigger`…; `.IconButton` in its head and foot, `.MenuHint` while a menu is empty; `.FoldButton`, `.GroupButton` fold)                                                                               |

## Adding a look

1. Look in /dev/components and this table first.
2. Close to one that exists: add a **variant** (`tv` in the component, e.g. a Button `variant` or
   `size`), with its name saying what it's for, not how it looks.
3. Nothing close: a **new component in `components/ui/<name>/`** (shadcn-svelte's, adapted, or our
   own on bits-ui; [ui-libraries.md](ui-libraries.md)), shown on /dev/components and listed here.
4. Sizes come from the control sizes (`h-control`, `size-control-sm`…), colours and corners from
   kit.css tokens.

## The check

ESLint (`pnpm check`, CI) refuses, outside `components/ui` and the labs:

- raw `<button>`, `<input>`, `<select>`, `<textarea>` (`svelte/no-restricted-html-elements`);
- look classes on a ui component: heights and sizes, text size and colour, corners, background,
  border, ring, shadow, font (`ensydo-style/primitive-looks`);
- arbitrary values on looks: `h-[50px]`, `p-[7px]`, `bg-[#fff]`, `[mask:…]`
  (`ensydo-style/arbitrary-values`); arbitrary layout (`w-[…]`, `top-[…]`) is fine;
- control sizes picked by the width or per site (`ensydo-style/control-sizes`, [style.md](style.md)).

The hits from before the check are in **`eslint-suppressions.json`**: a file can lose them, never
gain. Fixed some? `pnpm exec eslint --prune-suppressions <files>` drops them (ESLint fails on
an entry that's gone otherwise). `dev/suppressions-shrink.js` fails `pnpm check` when the file
grows, so `--suppress-all` is no way out. A real exception takes
`<!-- eslint-disable rule -->`…`<!-- eslint-enable rule -->` around the element with a comment
saying why.
