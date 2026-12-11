# What the app tells is on the islands' material

> **Superseded in part** by [Crashes and failures share one card](crashes-and-failures-share-one-card.md): the crash note shares one card with failures that need the user (no banner for those), at the top of the screen on phones.

Undo, the "show where it went" follow, the activity card, the banners and the crash note share one
design across the app: the islands' material.

- **Phones show Undo and notes on a card of their own** right above the nav bar
  (`UndoCard.svelte`). Undo: a compact card at the bar's left end, always the pill's height, Undo
  first (an arrow, its time on a ring), then one word (the entry's `short`, with a muted `line`
  where the word leaves out news: "Done" / "Next: Tomorrow"), and Follow at its right end where a
  task went out of sight (that list's icon and a ›, in its colour, no name); it grows with its
  words up to the pill's end, so the room over + stays clear. A note: a card from the pill's left
  end to +'s right edge, up to two lines. The full sentence stays for screen readers and desktops.
  **Why:** inside the pill nearly every message was cut off.
- **Desktops, Undo is an island pill** (`UndoDock`): the islands' material, fully round, the
  countdown ring concentric in its round end, Show as a soft chip, the shortcut as a hint.
- **Notifications:** the activity card on the islands' material (radius 20, 10 px from the window's
  edges like every island). What the user changed on another device comes as a one-line capsule
  that opens into the card when tapped: it's expected news, so it stays small.
- **Banners** (problems, offers and nudges, invitations, the showcase's): one component,
  `Banner.svelte`, on the islands' material; the tone is only in the icon's disc (red for a
  problem, the accent for an offer) and the buttons.
- **The crash note** is on the same surface (a red disc, Reload as a word); on phones above the nav
  pill, so it never covers its buttons.

`.island-surface` and `.island-disc` (`routes/islands.css`) are the shared material and disc.

**Why:** one surface and one material for everything the app tells reads as part of the app, not
as something laid over it, and Undo as a word needs no icon to learn.
