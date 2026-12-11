# Notes

- **Notes are items with `kind: 'note'`, mixed into lists next to tasks** (like TickTick): no checkbox, date, reminders, repeat, priority, assignee, checklist or subtasks; title, Markdown body, tags, pin, section, comments and attachments stay. A row shows a note icon and the body's first lines. They aren't in the date views and aren't counted. `ensydo add --note` in the CLI. Turning a task into a note (and back) only flips `kind`: the record keeps the task's date and so on, hidden, so nothing is lost.
  **Why:** one record type for both keeps sync, sharing, moving and search as they are.
- **Edits to the same lines on two devices keep both versions,** see the three-way merge in [sync](../architecture/sync.md).
