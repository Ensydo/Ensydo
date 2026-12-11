# Task rows: details beside the title or below it, quieter and warmer

**Why** in short: details right after the title's last word made rows the busiest part of a list.

- **Where the details go** (`lib/details-place.ts`): right after the title's last line when they
  fit there with room to spare (after a cut title's …, cut only as much as they need); else on a
  line of their own, under the title and its description. Decided per section (a list's section,
  a board column): once half of its rows need their own line, all do, so a section doesn't
  zigzag. Measured in a microtask after a size or content change, before paint; the paragraph gets
  `data-details-below` (layout.css stacks it).
- **Fewer details:** one date (the deadline once it's 3 days away or closer, else the start);
  comments, files and has-description are icons without numbers (the numbers are in their
  labels), grouped at the end and a little fainter; details and description are a step quieter
  (`.row-details` lowers `--muted-foreground`).
- **Look:** title line height 1.3; 2 px checkbox stroke; done boxes grey (the accent is for what's
  open); priority boxes coloured and tinted; Today always blue; 10 px from box to title; a warm
  white with the greys around it warm too.
