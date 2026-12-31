# Style guide

How the web app (`apps/web`) is styled, so every screen looks like the same app. The values live in
one place each; components use their names. The lint rule `ensydo-style/tokens`
(`apps/web/dev/style-tokens.js`, part of `pnpm check`) refuses hand-picked sizes, corners, layers,
curves and colours in class strings. **/dev/style** (`routes/dev/style`) shows every token and
recipe in light and dark: look there before making something new.

Where things are defined:

| What                                                                               | Where                                                                                              |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Base colours (shadcn: background, foreground, muted, accent, border, destructive…) | `src/routes/layout.css` `:root` / `.dark`                                                          |
| Corners, shadows, motion                                                           | `layout.css` "Corners", "Shadows", "Motion"; `lib/motion.svelte.ts` (`MOTION`, `EASE`) for scripts |
| Text sizes, extra colours, layers, recipes                                         | `src/routes/kit.css`                                                                               |
| List, tag, habit colours (a hue and a strength)                                    | `lib/colors.ts`, `tints.css` (`tint-h-*`, `text-tint`, `bg-tint`)                                  |
| The brand (gradient, solid, the Ensydo accent), the other accents                  | `lib/brand.ts`, `lib/tints.ts` → `tints.css` (`pnpm tints`)                                        |
| Islands / glass materials                                                          | `islands.css`, `glass.css` (they restyle the recipes below; don't fight them per component)        |

**No blur:** every surface is solid; the glass and island colours are mixed over the page colour
([decision](decisions/no-glass.md)).

When a token is missing, add it to `kit.css` (and `cn`'s list in `lib/utils.ts`, or tailwind-merge
drops classes it can't place), show it in /dev/style, and use it. Don't write the value inline "just
this once".

## Text

All text sizes are in rem, so Settings › Text size scales them. **Never px.**

| Class              | At a 16 px root | For                                                            |
| ------------------ | --------------- | -------------------------------------------------------------- |
| `text-tiny`        | 10              | badges, kbd hints                                              |
| `text-initials`    | 8               | the letters in a row's smallest avatar (px: part of a picture) |
| `text-micro`       | 11              | counts, labels in grids and on small chips                     |
| `text-xs`          | 12              | section labels, segmented controls, secondary chips            |
| `text-meta`        | 13              | menu rows with a mouse, details beside a title, small buttons  |
| `text-sm`          | 14              | body text in dialogs and panels, buttons, desktop rows         |
| `text-row`         | 15              | phone sheet rows, touch menu rows, the bar's cards             |
| `text-check`       | 15 (desktop)    | checklist items (`md:`)                                        |
| `text-body`        | 16 (desktop)    | a task's description (`md:`), as the text editor               |
| `text-section`     | 19              | a section's or group's heading, a board column's name          |
| `text-base` and up | 16+             | titles, headings                                               |

A size drawn inside a fixed-size graphic (a calendar icon's date) may stay px with a lint
exception. Headings:

- **Section label** (over a group of rows or settings): `section-label` (xs, medium, wide tracking,
  uppercase, muted). Not `font-semibold`, not a size of its own.
- **Quiet title in sentence case** (a Settings group, "You often buy" under a shopping list):
  `settings-title` (13 px, medium, muted), as the phone apps' label.
- **Dialog title**: the ui `Dialog.Title` as it is (`text-base font-medium`); editors don't make
  theirs smaller or bolder.
- **`<h3>` inside a panel**: `text-sm font-medium`.

Muted text has three steps: `text-foreground`, `text-muted-foreground`, `text-subtle-foreground`.
Days of other months in the calendar are `text-other-month`.
Not `/60`, `/70`, `opacity-70` on text: opacity is for states (disabled, fading out).

## Colour

- Status: `text-success`, `text-warning`, `text-info`, `text-destructive`; soft fills `bg-success/10`,
  `bg-destructive-soft`. One tone per theme, so no `dark:` pairs.
- Calendars' today and now line: `text-today` / `bg-today`. The Inbox's icon: `text-inbox`.
- **Accent for actions, ink for state** (every accent): the
  accent (`bg-primary`, hover `bg-primary-hover`, `text-primary-text`) colours only primary
  buttons, brand text and links. Anything that shows a state (checked switches and checkboxes,
  a picked day or chip, count badges, dots, progress, sliders, the item under the finger, drop
  targets, the row flash, the focus ring) is the state ink: `bg-state text-state-foreground`,
  `ring-state`, `border-state`. The brand's mark (the phone's +, New task, first sync) is
  `brand-mark` (its gradient, `--brand-gradient`, white on it): the brand is defined only in
  `lib/brand.ts` (`pnpm tints` writes it into `tints.css`); it runs corner to corner on any
  shape. A primary button's label weight is `--primary-label-weight` (kit.css).
- Quiet fill (a track, a kbd, a chip on a card): `bg-fill-quiet`. Selected / drop target / the
  item you're at: `bg-selection` (a tint of the state ink) with `text-foreground`. Search hit: `bg-highlight`. Scrim behind a dialog or sheet: `bg-scrim`.
- Lists, tags, habits and calendars carry their own colour through the tint system, never palette
  classes.
- No Tailwind palette classes (`text-blue-500`, `bg-emerald-600`, `bg-black/40`). A real palette
  (a colour picker's swatches, priority flags) lives in one data file with a file-level exception.

## Corners

Four names (`layout.css` "Corners"): `rounded-control` (fields, popovers, segmented controls),
`rounded-surface` (dialogs, cards, menus), `rounded-sheet` (what floats or slides in: bottom
sheets, toasts, Undo, banners, tips), `rounded-pill` (chips, badges, a task's properties). Updates' and History's cards use
`rounded-card` (a step rounder). Buttons and menu items keep `rounded-md`. Circles stay `rounded-full` (+, avatars, dots, round icon
buttons). A task's checkbox uses `rounded-tick` (32% of its size, the same in the list, open and in the calendar), every other checkbox and check-like square `rounded-check`. Other tiny marks use `rounded-sm`. Never `rounded-[Npx]`; plain
`rounded` (4 px) only for marks of a few px.

## Measures

Sizes several places share that are no step of the spacing (kit.css "Measures"): `max-h-menu` (60vh),
`max-h-popover` (70vh), `max-h-dialog` / `-dialog-tall` / `-dialog-full` (85, 90, 92dvh), `h-dialog-steps` (a dialog of steps) and
`max-h-menu-full` for what floats and scrolls; `border-mark` and `ring-mark` (1.5 px) for a line that
marks something; `size-tick` for a row's checkbox on phones; `min-h-check-line` for a checklist's line there; `h-bar-thin` (3 px);
`leading-event` / `-event-phone` and `h-event-phone` for a calendar's bars; `stroke-bold` for the icon in a filled button.
`h-[round(0.75rem,1px)]` is `h-3`: every step of the spacing is rounded to whole pixels already.

## Shadows

`shadow-sm` = raised (a thumb, a small chip inside a surface), `shadow-lg` = float (everything over
the page). Tailwind's other shadow sizes map onto the same two. Upwards: `var(--shadow-float-up)`; on
something cut with clip-path while it moves: `filter: var(--shadow-float-drop)`. No `shadow-[…]`
with literal values; a 1 px edge is `ring-1 ring-outline` (floating) or `border` (in the page).

## Surfaces

- **Floating** (menus, popovers, hand-made cards over the page): `surface-float`
  (`bg-popover rounded-surface ring-1 ring-outline shadow-lg`). No `border` on floating things.
  The islands give it their material when it carries a ui `data-slot` or is listed in islands.css
  "Menus".
- **Cards in the page**: the ui `Card`, or `bg-card rounded-surface ring-1 ring-outline`.
- **Dividers**: `<Separator />` for a standalone line (horizontal or vertical), `border-t` /
  `divide-y` for rows in a list. Never `h-px bg-…` by hand or a hairline in another colour.

## Layers

`z-(--z-raised|chrome|float|dock|overlay|toast|editor|tip)` (`kit.css` "Layers"). Inside a component's
own stacking context, `z-10`…`z-30` for local order are fine. A few things sit between two layers
on purpose (Undo at 35, the activity card at 45, sticky section headings at 5 under the glass
header): those keep their number with a lint exception saying why; don't round them to a token. Dialogs, sheets, menus and popovers
share `--z-overlay`: the one opened last is on top, as it should be.

## Controls and states

**Control sizes follow the pointer, layout the width** (`kit.css` "Control sizes", YizmQ0qO): one
scale, dense with a mouse and finger-sized on touch (`html[data-pointer]`), whatever the window's
width:

| Size              | Token / class       | Mouse | Touch | For                                        |
| ----------------- | ------------------- | ----- | ----- | ------------------------------------------ |
| xs                | `h-control-xs`      | 24    | 36    | tiny inline actions                        |
| sm                | `h-control-sm`      | 28    | 36    | small buttons, chips, segments             |
| default           | `h-control`         | 32    | 44    | buttons, fields, selects, menu items, tabs |
| lg                | `h-control-lg`      | 36    | 48    | a page's or sheet's main action, sign-in   |
| bar               | `size-control-bar`  | 28    | 44    | icon buttons in headers and toolbars       |
| icon in a control | `size-control-icon` | 16    | 18    |                                            |

The ui components use them (`Button`'s `size`, `Input`, `Select`, `Tabs`, menu items, the
sidebar's rows, `menuRow`); a hand-built control takes the classes (`h-control`, `min-h-control`,
`size-control-sm`). Never a `pointer-coarse:`/`max-sm:`/`md:` height or size on a control, nor
`h-`/`size-` on `<Button>`: the lint rule `ensydo-style/control-sizes` refuses them (a deliberate
exception: `<!-- eslint-disable ensydo-style/control-sizes -->` with a comment why).

- **Widths follow the text size** (bOl5nuCD): breakpoints are in rem, never px, in classes, CSS and
  `matchMedia` alike (`lib/breakpoints.ts`), so with a larger text size in the browser the whole
  layout goes to the narrower one. `max-xs:` (20rem) is a phone with such text, and never
  applies at the normal size. `lib/breakpoints.test.ts` finds a px query in CSS or code.
- **Focus**: `focus-ring` (ring 2 px, `ring/50`) on everything focusable that isn't a ui component.
  `focus-ring-inset` for rows inside a card that clips them (an `overflow-hidden` settings group). Anything with `tabindex="0"` or `role="button"`
  has a visible focus.
- **Hover**: `hover:bg-accent` on rows and quiet buttons. `hover:` is mouse-only already (layout.css);
  don't add `pointer-fine:hover:`. Raw CSS `:hover` needs `:where([data-pointer='mouse'] *)`.
- **Pressed**: `active:bg-accent` on rows.
- **Selected** row or item: `bg-accent` plus `font-medium` or `text-foreground`.
- **Disabled**: `disabled:opacity-50 disabled:pointer-events-none` (same with `data-disabled:` and
  `aria-disabled:`). No other opacity, no `cursor-not-allowed`.
- **Segmented control**: `segmented` on the track, a `Segment` (`ui/segment`) for each part (the chosen one by
  `aria-checked` / `aria-current` / `aria-selected` / `data-state=active` / `data-on`), plus
  `segmented-lg` where the switch leads a page (Appearance, sign-in). Lay the track out yourself
  (`grid grid-cols-3` or flex).
- **Edges**: `cover-sides` paints the page to both sides of a sticky heading, over what scrolls by it;
  `fade-cut` fades a name out before a row's own buttons (`--cut`: their width).
- **A drawing's picture in dark**: `dark:drawing-invert`, Excalidraw's own dark mode.
- **Rows in menus**: `MenuRow` (`ui/menu-row`): `h-control`, `text-meta`, 16 px icons;
  in the phone's date sheet (`large`) 48 px, `text-row`, `size-4.5` icons. Phone sheet rows:
  `text-row`, `size-4.5` icons, `min-h-control` or `h-12`.
- **Icon buttons**: the ui `Button` with `size="icon" | "icon-sm" | "icon-xs"` (`icon-bar` in a
  header or toolbar), not a hand-sized `<button class="size-8">`.
- Icons: `size-4` (desktop), `size-4.5` (phones, 18 px), `size-5` for the bar's big ones. Never
  `size-[18px]`.

## Motion

`docs/motion.md` says when things move. In classes: `duration-(--motion-<name>)` with `ease-out`,
`ease-in-out` or `ease-sheet`; a bare `transition-*` already gets `--motion-fade` and `ease-out`. In
scripts, `MOTION.*` and `EASE.*` from `lib/motion.svelte.ts`, never a literal ms or
`cubic-bezier(…)`. In CSS, `var(--motion-*)` and `var(--ease-*)`.

## Spacing

Tailwind's spacing steps (`gap-2`, `px-3`…); arbitrary `[…px]` spacing only to line something up
with a measured part (and say what in a comment).

Paddings that follow something measured at run time have names (kit.css "Edges of the screen and
page"): `pt-safe-top`, `pb-safe-bottom` (the notch and the home bar; `pb-safe-5` adds 5 steps,
`pb-safe-or-4` keeps at least 4), `pb-nav-room` (a scroller's end over the bottom bar),
`ps-view-start`/`pe-view-end` (a view's gutter; `view-bar-*` with the scrollbar, `view-rows-*` for
its rows). Scrollbars are Tailwind's `scrollbar-none`, `scrollbar-thin`,
`scrollbar-gutter-stable|both`.

## Edges: nothing clipped

Nothing may cut off a border, ring or outline (**Why:** it's easy to miss, and it keeps coming
back). A scroller clips on both axes, so a row with `overflow-x-auto` cuts its chips'
rings at the top and bottom, and a scroll area cuts the focus ring of a field at its very top.

- Give scrollers room for the ring (e.g. `py-1 -my-1`), or use an inset ring.
- An element whose edge is cut on purpose (a card edge to edge on a phone) gets `data-clips`.
- Check with `clippedEdges(page, root)` from `e2e/helpers.ts`, on a phone, with something selected
  and a field focused. `pnpm screenshots` runs it on every screen, lists what it finds in red on
  the contact sheet and fails on it.

## The native Android app's theme

The Compose app (`apps/android/native`) takes its design tokens from these CSS files and has none of
its own: `Tokens.kt` (`app/src/main/java/com/ensydo/nativeapp/ui/tokens/`) is generated by
`apps/android/native/tokens/generate.ts` and is never edited by hand. It holds the colours (light and
dark, with alpha, every custom property of `layout.css`, `kit.css`, `tints.css` and the other
`routes/*.css` that resolves to a colour), the list colours per hue and strength, the type scale,
the weights, spacing, control sizes (touch and mouse), corners, and motion durations and curves.
Z-index layers, shadows, recipes and the attribute-scoped tokens (islands, glass, text size,
density, the other accents and page colours) are left out.

The script compiles the CSS with Tailwind and has headless Chromium resolve every value (oklch,
`color-mix()`, `calc()` and `var()` chains included), so there's no CSS maths of our own. A token the
CSS no longer defines fails the run; nothing falls back to a default.

- After changing a token (or `tints.css`, `pnpm tints`): `pnpm tokens:android`, and commit the
  result with the CSS.
- `pnpm tokens:android:check` exits 1 and lists the tokens that differ. CI runs it (the `tokens` job
  of `ci.yml`, part of `gate`), so a pull request that changes the tokens without regenerating
  can't merge.
- It needs the web app's dependencies and Playwright's Chromium (CI's Playwright image; locally
  `pnpm --filter @ensydo/web exec playwright install chromium`).
- A token with a new name needs nothing else for `--text-*`, `--radius-*`, `--ease-*`, `--motion-*`,
  `--spacing-control-*` and the colours: the generator finds them by name.
