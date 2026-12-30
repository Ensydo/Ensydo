# Both texts of a moved task stay where it isn't sure which is older

When what was written to a moved task's original is brought to its copy (`merge_into_moved`), a text
(the description, a comment) merges from the version both started from. Which one that is, isn't
always known:

- **With a synced version** it is the base where the copy's text has all its lines, or it was
  written before the task's only move. The time stands in for having seen it: a device that moved
  the task without that version yet still merges from it.
- **Else, and without a synced version, the lines of both stay**, the older text's first, whichever
  is newer. So it is when more than one push of the task got no answer: nobody can say which of them
  arrived, so the device has no synced version.
- **The newer text replaces the older one only where the older one is surely what the other was
  made from:** the same device wrote both, by the times of the values, and the older one before the
  task's only move. Two devices may each have written one without the other's. A copy that moved
  more than once says only when it last did, and a task that is or was done may be one that two
  devices each finished: there it isn't sure either.

**Why:** without a common version, a merge can't tell a line one side took out from a line the other
wrote. A line that comes back is seen and can be taken out again; one that goes isn't noticed. It's
the same choice as for [two copies in one list](two-copies-of-a-task-moved-to-one-list-at-once-become-one.md).
What's brought over is still stamped from the values' own times, so devices that do it at once make
the same record.
