# Two copies of a task moved to one list at once become one

Two devices that moved the same task to the same list before hearing of each other's move left it there twice for good (BN754RI5).

- **A device whose copy isn't on the server yet when it hears of the other one joins its own into that.** The copy that got there first stays; the device's own goes, on the device only, and nothing is deleted on the server. Its ID goes into the `formerIds` of the one that stays. **Why:** no other device ever saw the task twice, so nobody can have deleted one of the two as one too many.
- **Two copies that both got to the server stay two.** That takes two devices that sync in the same moment. **Why:** a user who sees the task twice deletes one of them. A device that joins them before it hears of that could join into the deleted one, and the task would be lost. A duplicate can be deleted; a lost task can't be had back.
- **Only live copies in the same list, which name the same task as the last they were moved from, where the user may write.** Copies in different lists stay: both users meant their list, and nothing says which one is right. So do two of which one is in the trash.
- **The newer value wins, and a description keeps the lines of both.** **Why:** the text both started from isn't known any more, and a wrong guess would delete lines. A line that one side removed can come back; none is lost.
- **A comment both copies carried** (same author and time) **is there once; the others follow,** and so do subtasks, which pair up the same way.
- **No IDs derived from the task's old one,** which would make both devices write one record. **Why:** a move that was undone and made again would get an ID the server has already deleted for good, and the task would be lost.
- **When in doubt, both stay:** a copy with files (the server ties them to it), copies an old version of the app stamped anew, two that are too large together, one whose list of former IDs is full, and copies from before the server was restored from a dump, where one that was on it looks as if it never had been. A task that is there twice from before isn't looked for.
