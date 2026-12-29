# Undoing a tick leaves another device's later one

The finished copy of a repeating task has the same ID on every device that ticks the same date, so two ticks leave one copy. Undoing the tick deletes that copy. The deletion now carries when the undo was, and takes the copy only if no device ticked the date after that: the time of the copy's `completedAt` is compared with the undo's. It goes to the server for one version, so a tick that arrives in between isn't deleted either; the server hands that version back, and the device decides.

**Why:** the deletion used to take whatever was there. A phone that ticked a task offline and undid it deleted, at its next sync, the copy another device had made since: the task was on its next date, and the finished one was gone from the history (DKxzZ0jS). The time of the last tick or undo decides about the task's own date already, so the same rule keeps the two in step: the last one a tick, the task moves on and its copy stays; the last one an undo, the date is open again and no copy is left.

Still open: a tick made after the undo, on a device that hadn't heard of it, when the server had the first copy and deleted it. That ID stays used up there, so the later copy isn't taken; the device that made it keeps it aside with the other changes it couldn't sync.
