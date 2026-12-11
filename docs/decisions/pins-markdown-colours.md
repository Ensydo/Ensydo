# Pins, Markdown, colours

- **Pinning is a timestamp on the task (`pinnedAt`), not an order.** Pinned tasks show first in every view that groups or sorts, under their own "Pinned" heading, in the order they were pinned; they aren't dragged.
  **Why:** pinned tasks should stay at the top, not be sorted; a timestamp needs no order keys and merges like any field.
- **The description stays Markdown in `body`, edited as formatted text** (Tiptap with `@tiptap/markdown`): typed or pasted Markdown turns into formatting; there is no formatting bar ([No formatting bar](no-formatting-bar-markdown-typed-or-pasted.md)). Titles stay plain text with Markdown links (`[text](url)`) and URLs made clickable when shown.
  **Why:** Markdown keeps the checklist conversion and old descriptions working, and stays readable anywhere.
- **Tag colours are synced settings (`tagColors` by tag key), list colours a list field (`tint`) apart from the icon's colour.** The list colour marks tasks where tasks of several lists show (smart views, areas).
  **Why:** tags aren't records, so their colour has to live with the user; a list's colour belongs to the list and is the same for everyone sharing it.
- **Every tag has a colour from the start:** until one is picked, a stable one from the palette, hashed from the tag's name (never grey). Picking "Automatic" goes back to it; grey stays available for a neutral tag. The colour is picked from the tag icon beside a tag view's heading, which also works on phones.
  **Why:** tags that all start grey carry no colour to tell them apart.
- **Dragging a task more than 40 px to the right in a list makes it a subtask of the task above;** less is an ordinary move.
  **Why:** linking subtasks by drag mustn't get in the way of reordering.
