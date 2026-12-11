# No `group-has-*` / `peer-has-*` Tailwind variants

Opening search on a phone was laggy. Tailwind writes
`group-has-[x]/g:y` as `.y:is(:where(.group\/g):has(x) *)`. Chrome can't narrow down what such a
`:has()` affects, so it marks **all of `<body>`** for a style recalc whenever something its
argument could match changes: a focus change, a `data-state` flip, an inserted input. That's
most interactions. With a real-sized list on screen it's ~1000 elements, and the
`content-visibility` rows off screen get rebuilt each time. Opening search did it 8 times. Measured at 4× CPU throttling on a
Pixel 7 profile with a real-sized list: about 120 ms of the 165 ms task that opens the sheet.

- They came with shadcn-svelte's components (checkbox, switch, command item, input group,
  avatar group, alert dialog, sidebar menu button), mostly for parts we don't use (Field, avatar
  groups, command shortcuts). Those classes are gone. The sidebar's list row says
  `data-menu-open` while its ⋯ menu is open, instead of `group-has-data-[state=open]`.
- `src/lib/style-cost.test.ts` fails on a new one: shadcn adds them again with every component
  we add or update.
- A `:has()` on the element itself (`has-[x]:y`) or a plain `a:has(x) b` rule doesn't do this:
  Chrome tracks those precisely. Only `:has()` inside `:is()`/`:where()` falls back to the whole
  subtree.
