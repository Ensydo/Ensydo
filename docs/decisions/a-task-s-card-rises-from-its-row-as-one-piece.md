# A task's card rises from its row as one piece, its title on it

- **Opening, a task's card over its row starts as the row's own strip,** exactly over the row,
  its title over the row's, and rises to where it rests with its title on it, growing to its
  size as it goes: one curve (`EASE.sheet`, 340 ms × the card's pace). Closing, it goes down into
  its row as one, shrinking to the row's strip (its height first: at full height it covers the
  rows below), and is gone the frame its row shows, the same title in the same place. At any
  distance, desktop and phone, list, board and Today/Upcoming alike.
  **Why:** a title flying from its row to the card as a copy over the rows between crosses their
  text low on the screen. On the card's opaque surface it never is over another text, and it
  still visibly goes from its row to its place.
- **Closing, the title never vanishes:** nothing hides the row's title (the card's surface covers
  it), and the card is held where it ended until it's gone. **Why:** hiding the row's title makes
  it blink as the card lands, and a close reopened while closing could leave it hidden for good.
- **Played on the compositor:** `translate`, `scale` and a px `clip-path` (FloatTaskCard's
  `startRide`), its shadow a drop-shadow on a surface cut the same way under it. **Why:** played
  frame by frame on the main thread, a busy frame stops it.
- Checked by `e2e-motion/title-glide.spec.ts`: the overlap probe (no frame of the title over
  other text) and the title's pixels on every compositor frame (never under 40 % of its ends).
