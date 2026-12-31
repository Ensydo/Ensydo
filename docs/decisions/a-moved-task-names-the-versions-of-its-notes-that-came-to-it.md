# A moved task names the versions of its notes that came to it

Several devices may bring the same notes over to a moved task and write on below them before they
hear of each other. Their versions then merge from what both had synced, which doesn't have those
lines (2YpxOSV5).

- **The task says which versions were brought over to it**, in the notes' entry of `broughtAt`: one
  property for each, its hash, with when it was written; the newest five. They come along when the
  notes are brought on. **Why properties and not a list:** properties merge one by one, a list would
  lose one side's.
- **The text stays on the device that brought it** (meta `carriedTexts`, sealed like all of them),
  until no task still to be synced names it, or its list goes; the newest 20, and 1 MB together at
  most. Beyond that notes merge as before. Never in the task, a backup or a log.
  **Why:** with the texts in the task, long notes would take their space several times.
- **A line counts as one both have only if both texts still have it** (`moved/carried.rs`). The names
  merge by themselves while the text may come from one side whole, so a task can name a version
  whose lines it never had. The lines of what both had synced count too, also where one side changed
  or took them out: they say where the version's others belong.
- **What comes of it is checked against the merge without the names:** no line of that may be there
  less often than in the text that has it more often, none more often than in that merge, and no two
  lines may change places. Else that merge is taken. **Why:** a line that's there twice is seen and
  can be taken out; one that goes, or that comes back after it was deleted, isn't.
- **Only the notes.** A comment's text isn't merged line by line between devices.
- The entry's own time is when the version was written, never the one the notes have in the copy: an
  app from before this would read it as the time of a value that was brought over
  ([why those are kept](what-is-brought-over-to-a-moved-task-is-stamped-after-the-copy.md)).

A device that merges two such versions without having brought one over itself doesn't know the text;
it keeps the lines of both, as before.
