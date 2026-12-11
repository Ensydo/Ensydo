# Task details in place or in a side panel that floats

- **View menu "Task details: Inline / Side panel"** (per device, `ensydo:task-details`). Inline, a task opens as a card in its place in the list; its enlarge button opens just that task in the side panel without changing the setting.
  **Why:** both ways of working stay possible: the list and the task together, or the list kept whole beside the details.
- **The desktop side panel is a card floating in the list pane** (inset, rounded, with a shadow) instead of a pane split off by a full-height handle. Beside a list, the list ends before it; on a board it floats over the columns, which keep scrolling underneath (the board gets room after its last column, the header's buttons stay clear, and an opened card's column slides out from under it).
  **Why:** a flat pane didn't match the app's cards, and a board's columns should run on under it.
- **Its width is set by dragging its left edge** (a short grip shows on hover or focus; arrows, Home and End work too; double-click resets), per device in pixels (`ensydo:detail-card-width`), 20rem up to 55% of the pane. Until it's resized it takes a third of the list pane.
