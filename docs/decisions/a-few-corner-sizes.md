# A few corner sizes; the phone's bottom bar stays round

`layout.css` has corner tokens (Tailwind `rounded-<name>`), derived from `--radius` (10 px at a
16 px root): buttons and menu items `rounded-md` (8), `control` 10 (fields, popovers), `surface`
14 (popovers, menus, dialogs, the search popup), `sheet` 14 (what floats or slides in: bottom
sheets, the bar's menu card, the selection bar, notification and Undo cards, tips, the comment
field on phones), `pill` 8 (chips: tags, filters, reminders, a task's date and other properties;
count badges), `page` 18 (page-level surfaces: the islands, the Get started card, Settings'
groups and cards). New UI picks a token instead of a px value; scripts read the radius from an
element that has it. `cn` (`lib/utils.ts`) knows the token names, so `rounded-pill` overrides a
component's `rounded-md`. Nested corners are the outer one minus the padding (concentric).

- **Phone and desktop share one scale.** **Why:** fewest numbers; the phone matches the desktop.
- **Chips are squared like buttons (8), not pills.** **Why:** round chips looked odd beside a
  mostly square app; 8 rather than 6 keeps one number fewer.
- **Circles stay circles** (+, round icon buttons, avatars, dots, switches), **and the bottom bar
  keeps its round shape**, with its buttons and the Undo in it. **Why:** the bar is the one
  signature shape.
- **Page-level surfaces get their own, larger token.** **Why:** cards had drifted between 14 and
  20 px by accident; one token keeps them equal.
- **Phone sheets that end short of the top float like the bar's cards** (`--sheet-float-inset`,
  `--sheet-float-bottom` as the bar's, `--sheet-float-radius` 26 as the bar's cards): `BottomSheet`
  without `detents`/`edge`, menus that open as sheets, the confirm sheet. Full-height sheets
  (Settings, `edge`) and half-open `detents` sheets stay edge to edge with round top corners.
  **Why:** three sheet shapes looked unplanned; the rule is "ends short of the top → floats".
