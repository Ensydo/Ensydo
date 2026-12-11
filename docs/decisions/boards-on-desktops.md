# Boards on desktops

- **Adding a task doesn't close the side panel** (Board details: Side panel): the task open there
  stays while the new task is written in its column. Only a card open in place (or the floating
  card) gives way to the new one.
  **Why:** closing it on every new task lost what it showed.
- **The board's empty space drags it sideways** with the mouse (between the columns, below their
  cards, the board's ends), with a hand cursor (`boardPan`). Cards, headers (they drag the column),
  buttons and fields don't. A drag that moved it isn't a click.
  **Why:** otherwise the wheel and the scrollbar are the only ways across a wide board.
