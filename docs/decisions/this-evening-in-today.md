# This Evening in Today

- **A task is in Today's "This Evening" part when its start date is today and its `evening` flag is set** (optional boolean item field, read as false when missing, so old clients and records are untouched). Moving the start date to another day (or taking it away) clears the flag, wherever it happens (`actions.change`, the batch bar). A time of day, even after 18:00, does not move a task there.
  **Why:** the evening is a part of the day of its own. The flag is a manual choice, and a date that moved makes it meaningless, which a stale flag would bring back when the task returns to today. Dragging between the parts isn't built: Today has no manual order to drag in.
- **"tonight", "this evening" and "heute Abend" in quick add set the flag with today's date and no time.**
  **Why:** the evening part is the time of day for them; a time would also remind and sort them.
