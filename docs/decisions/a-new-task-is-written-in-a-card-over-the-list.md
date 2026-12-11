# A new task is written in a card over the list, nothing moving until it's added

- **A new task in place is written in the open task's card (FloatTaskCard) over the list,** in
  lists, boards' columns and views of tasks from several lists (Today, Upcoming), desktop and
  phone, with the same code as opening a task in place. The list keeps only a mark where the task
  goes (NewTaskCard, `data-new-task-mark`), which takes no room; the card grows from that line.
  **Why:** a card in the list pushes every row below it down as it opens and back up when given up.
- **Added, its title goes into its new row as an open task's card closes (one piece), and the rows
  below make the row's room once, then. Given up, the card fades and nothing moves.** **Why:** a
  row must take its room somewhere; once, as the title lands there, is the least movement.
- **At the end of a list** there's no room under the last row for the card: the mark keeps the
  card's room and the list glides up to show it while the card opens (not before: that made the
  card come 330 ms later on phones). **+ dragged into the list** keeps the room the drag made, so
  the rows stay where they were let go.
- The side panel (⤢), the calendar and a new task floating over the page (its place out of sight)
  keep their own cards.
