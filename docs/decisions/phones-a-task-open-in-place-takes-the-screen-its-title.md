# Phones: a task open in place takes the screen, its title folds on scroll

**Why:** with the app bar, a sticky section heading and a strip kept clear of the bar on top of
the keyboard, a card open in place gets only about 336 of the 545 px above the keyboard, and a
long title never scrolls.

- **Room** (PlaceCard, phones, not floating): the card may run from the list's top (8 px) down to
  where the bottom bar's pill ends (the bar has stepped aside meanwhile, see
  [Phones: the card holds its buttons](phones-the-card-holds-its-buttons-the-bar-steps-aside.md)),
  keyboard up or down. It covers what sticks to the list's top. Once it's that tall, its padding
  keeps its last row clear of the pill; a shorter card stays above the bar.
- **The header steps aside** (ListColumn, `lib/header-away.ts`): while a card is open in place in
  a list (not a board), the page's header leaves the layout at once and slides up; the list's
  scroll (or, at its top, its padding) makes up for it, so nothing in the list moves. Closing, it
  slides in over the list and takes its place in the layout once there. No FLIP needed: the list's
  content never moves on the screen.
- **Where it is:** a small "List › Section" line at the card's top.
- **The title scrolls with what the card holds** (not above it); once it's past the top, a
  one-line header (a checkbox's look, the title cut to a line) shows at the card's top; a tap goes
  back up to the title. Never while the title is being written in. Desktops keep their card.
