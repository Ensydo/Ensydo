# Checklist mode

- **A task's checklist lives in the task's record, one field with per-line, per-property timestamps** (merge strategy `entries`), not as subtasks or records of their own.
  **Why:** lines are tiny and belong to the task (they move, repeat and get trashed with it); records of their own would cost a sync round and a server row each. Per-line timestamps keep concurrent edits on two devices, which a single last-write-wins field would lose.
- **Switching modes is lossless:** turning a description into a checklist takes its Markdown checkbox lines (`- [ ] milk`) as the lines and keeps the rest as the description; turning it back appends the lines that way.
  **Why:** nothing is lost when switching by accident, and a checklist pasted as Markdown converts at once.
- **A repeating task's next occurrence starts with its checklist unchecked;** the completed copy keeps the ticks.
