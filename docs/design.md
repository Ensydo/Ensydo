# Design guide

How Ensydo should look and feel. Read it before you draw a mockup, build a lab or change visible UI,
and check your screenshots against it before you show them to anyone. Each rule comes from a design
round where the opposite was tried and rejected. When a review corrects a design, add the rule here
so the next round starts from it.

## The direction: powerful minimalism

- **Start from the quietest useful screen.** The base view stays calm; power features are one obvious
  step away (a toolbar icon, a mode such as Plan, a popover, a keyboard shortcut, a hover reveal),
  never shown all the time. List where each extra feature lives.
- **Leave out** lane labels, badges, per-item meters, coloured borders and permanent side panels
  unless they clearly earn their place. A first calendar mockup with all of them was far too busy.
- **Clean is not bland.** Clean means calm structure _with character_: a friendly rounded type, a
  confident accent, generous rhythm. Stripping colour, weight and detail across the board (grey
  ground, white groups, two weights, a graphite accent) read as characterless and unfinished.
  Don't sell reduction as "clean".
- **On phones, refinement is felt, not seen.** Haptics, gestures with weight (sheets that follow the
  finger 1:1, velocity to close, rubber banding, edge swipe back), edge-to-edge layout, a seamless
  launch, large titles that shrink into the header, no web-page tells. New visible phone-only
  elements (widgets, planner pages, swipe-threshold visuals) were rejected.
- **A sheet with two heights follows the finger between them** (Cf39MnzJ): pushed up, it rises
  under the thumb, the row touched stays under it, and once at the top the same swipe scrolls its
  content; pulled down from the top it rests at half first (a flick too), only the next pull
  closes it. Jumping to the top on the first move up lost the thumb's place.

## Surfaces, lines, shape

- **No lines, almost at any cost.** No hairlines under headers, sticky headings or bars; separate by
  space and surface, not rules.
- **No outlines round groups and controls either** (2026-12-23, the native app's Settings). Good: a
  white group on a grey page, its rows apart by space. Bad: a white group on a white page, held
  together by a hairline frame with a line between its rows.
- **An item with its own surface is lighter than what it lies on** (2026-12-23): white on a grey page
  or sheet in light mode, a lighter grey than the page in dark mode. Never a grey item on white.
- **Colour sparingly, in the whole app** (2026-12-23): it's for what means something (a list's or
  area's icon, today, overdue, a priority, delete, the one main action). Good: a menu with icons in
  the text colour and only Delete in red. Bad: a menu whose every action has its own coloured tile.
  Not a licence to strip character: weights, rhythm and those colours stay (see "Clean is not bland").
- **Solid surfaces.** No blur or glass. No decorative backdrops (glows, aurora washes, gradients put
  there to make an effect visible): they look cheap.
- **Radius by level, concentric when nested.** Floating islands, cards, controls and small bits each
  have their step (`--island-r`, `--radius-*`). Anything inside a rounded surface takes the outer
  radius minus the padding between them, never the same value.
- **Brand colours come only from the brand pipeline** (the configurator settings, `brand.ts`,
  `tints.ts`, the tokens mirror). If a generated colour looks wrong or fails contrast, propose a
  change to the configurator's settings; never hand-pick an override.
- **"Brand gradient" means the full gradient as the fill** (`brand-mark`, Button's `brand`), not
  a faint tint of it (2026-12-07, Support Ensydo).
- **Contrast for brand shapes is judged by eye.** Bright, saturated colours on white are fine for
  bold shapes; flag a low ratio only when it breaks the read at its real size.

## Components and details

- **Shared components only.** Use `components/ui`; when a look is missing, add a variant or a new
  shared primitive there. No hand-rolled classes, sizes or raw `<button>`s at the call site.
- **Areas always show their icon in their colour** (`AreaIcon`, `ListIcon`) wherever an area is
  named: pickers, selects, menus, move-to lists, chips. A bare area name is a bug.
- **The phone header's pill always shows the list's title**, never the section scrolled to
  (gJnCcgLc): sections are jumped to from the bar's quick switcher.
- **The app icon keeps a readable tick** in every variant.
- **Prices are flat** in every currency (no .99).
- **The phone's bar (the pill and +) is app chrome, not part of a screen**: a transition between
  screens (a list switch, the page following Back's gesture in the native Android app) never
  moves, shrinks or fades it with the screen; it stays where it is.

## Copy

- Plain words over jargon. For people without an account the action is "Start syncing", explained
  where it appears (your tasks, lists and habits on all your devices); never "X needs sync" alone.
- Every mention of end-to-end encryption links "Learn more ↗" to the site's privacy section
  (`SITE_PRIVACY`). Selling points live in one place, other screens link there.

## Changing an existing design

- **Change only what was asked.** "Remove the blur" removes the blur; corners, edges, shadows,
  layout and layering stay pixel-identical. Compare screenshots of the same view before and after.
- **One variable at a time.** A font round changes the font, nothing else, on today's app.
- **Keep motion that works.** Performance fixes change how something is drawn, not how it moves (the
  phone task card stays floating and grows in place into the full-screen card).
- **Never remove a working feature or gesture** to fix a bug in it.

## How design rounds work

- **Options, not iterations.** A design question gets 2–3 distinct options of _one_ screen, each at
  full polish in the app's real shell (phone 412×915 first, desktop 1280×800 too), side by side in
  one lab, each with a one-line rationale and a recommendation. The reviewer picks, combines
  ("A with B's header") or rejects.
- **At most two rounds.** If the second round still misses, the brief was wrong: rewrite the brief,
  don't polish the mockup.
- **Self-critique first.** Before showing a round, a fresh reviewer checks the screenshots against
  this guide and the brief; fix what it finds.
- **Reversible details are built, not asked.** Spacing, a default, naming between equivalents:
  decide, ship to the dev server and let the reviewer react to the real app. Mockups and questions
  are for directions, new visible UI and anything irreversible.

## Reference screens

Options the reviewer picked; later rounds on the same screen start from them.

- **Desktop app settings** (xBNvsl1f, option A of its options lab; `/settings/desktop`): a
  "Desktop app" tab under App, listed only in the desktop app, with two groups: Quick add (an on
  switch, the keys as key caps with Change and Reset where the app owns them, the command where
  the desktop does) and In the background (Start at login, Quit). Why: everything only this app
  does sits in one findable place, and General stays as it is.

- **Phone Browse card's heights and drag** (Cf39MnzJ, option A of its options lab): opens at
  half; follows the finger up to tall, then the swipe scrolls its lists; down: lists back to their
  top, the card to half, then closed. Why: the thumb keeps its place, and swiping down never
  closes more than one step.
- **An open task's place and band** (fIfRS3I6; the phone card, the desktop card in place, the side
  panel, the phone's sheet, a new task's card): its bottom row sits on a band of its own, a shade
  darker than the card (black at 3 % light, 10 % dark), out to the card's edges, square at the
  top. The row starts with where it is: its list's icon on a grey tile, the list's name with a
  calm ⌄ and its section small and grey under it (a tap: Move to; away from its list, Move to has
  "Show in <list> →"), then the quick actions and ✓. What's set on the task sits on its own line
  just above the band. Phones have no ⤢ or × on the card (swipes, Back and ✓ do it). Scrolled,
  the title sticks at the top cut to its first line, and a tap writes in it where it is; what
  scrolls runs on under the bottom row and fades out there, its scrollbar ending above it. The
  card has no rim. Move to isn't a default bottom-row action any more. Why: one calm place says
  where the task is and how to move it, the title gets the full width, and the band anchors the
  actions.
