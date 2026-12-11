# Comments

- **A comment is a record of its own in the task's list's space** (`comment`: item, Markdown body, author, times), not a field on the item. Moving a task copies its comments along; purging it purges them.
  **Why:** two people commenting at the same time never conflict, and members of a shared list read them like the task.
- **Unread comments: a `read` record per task in the personal space** (up to when the user read its comments), written when the task's details show them. A task with comments by others after that shows its comment count in the accent colour.
  **Why:** per user and synced, so reading on the phone clears them on the desktop. One record per task, so marking one task read never conflicts with another.
- **Only the author edits or deletes a comment, enforced by clients.** The server can't read who wrote it; signed records would make it hold against a malicious member.
