# Assigning tasks

- **One assignee per task, a member of its shared list, stored as a user ID in the item** (`assignee`, last write wins). The picker and the row's avatar only show in shared lists; "Assigned to me" collects them.
  **Why:** one person per task like TickTick keeps it simple; inside the encrypted item, the server doesn't learn who does what. Member emails come from the members endpoint the sharing dialog already uses, so no new server code.
- **Moving a task keeps its assignee only if they're in the list it goes to:** core's `moveItem` drops it in a list that isn't shared, or a shared one whose members (when the app knows them) don't include them; Undo assigns them again. An assignee who isn't a member of the task's list counts nowhere: not on the row, in the filter bar's "Assigned to", "Assigned to me" or the CLI's `--mine`. Such stale values stay in the data and go when the task is next assigned or moved.
  **Why:** a person filter showed on a list that isn't shared after a task was moved out of a shared board. Ignoring stale values on read fixes old tasks without rewriting real data.
