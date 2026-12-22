# A list's sections are an outline in its margin, and nothing sticks on top of it

> **Superseded** in part by [The islands](islands.md): phones' header no longer names the section in view; it always shows the list's title, and the bottom bar's quick switcher jumps between sections. No heading has a line any more, a board's columns included, and the room above and below them changed: [Section headings: bigger, without a line](section-headings-without-a-line.md).

- **Desktop: the sections are an outline in the margin left of the list** (`SectionOutline`,
  `lib/section-outline.ts`). Their names, 27 px apart and cut after 22 characters, while the margin
  has 230 px (48 to the list, 150 for the names, 32 to the edge); short ticks 14 px apart, with
  the names in a panel on hover, from 76 px (32 + 20 + 24); nothing below that. One section is
  enough. It starts level with the sections and sticks at the list's top in its own margin; the
  section in view takes the list's colour, a click glides there. Section headings scroll by.
  **Why:** a sticky strip above the tasks, with the filter bar stuck above it while a filter was
  on, made two bars with hairlines over the list; at most one thing should stick. A fixed
  character limit keeps the outline's width the same.
- **The header names the section in view (› Name ▾, a menu to jump) while the outline doesn't**
  (ticks, no room, and always on phones, which have no outline), once the first heading has
  scrolled away. Phones keep their sticky section heading too.
  **Why:** where you are should always be in sight, with a way to jump.
- **The filter chips in a list scroll away with it, also while a filter is on.** Out of sight,
  the header shows what's chosen (each tag, Completed, Assigned with an ×; phones one count
  with an × that resets).
  **Why:** a pinned filter bar would be a second sticky layer; the header is in sight anyway.
- **Section and group headings in a list have no line, on phones and desktop alike, and sit a little closer to their first task instead.** Only a board's column headings keep their hairline, which keeps the columns apart.
  **Why:** a sticky bar above a sticky heading made two bars and two lines.
