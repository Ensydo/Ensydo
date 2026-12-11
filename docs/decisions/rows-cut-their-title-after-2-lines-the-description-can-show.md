# Rows cut their title after 2 lines; the description can show below it

View options, per list like the rest of its view (`view.lines`, `view.notes`; device-local for the other views), in lists and on boards: **Title lines** 1–4 or All (default 2), and **Description**, its lines in one row joined with " · ", cut where the row ends (Markdown's leading marks dropped). With the description shown, the row drops its notes mark.

- **Only the title is cut, never its details.** The title and its details are one paragraph (the details follow the last word), so clamping the paragraph would cut tags and dates. A title longer than the limit becomes a clamped block (`data-clamped`, measured by one shared ResizeObserver before paint, `lib/title-clamp.ts`) and the details take their own line under it.
  **Why:** the details are what the row is for when the title is long; and a clamp on the paragraph hides them without a trace.
- A card opened in place still shows the whole title.
