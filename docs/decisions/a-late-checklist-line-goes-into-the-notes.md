# A late checklist line goes into the notes

When a checklist is turned into text while another device, offline or just not synced yet, writes a new line in it, the device that merges the two versions puts that line into the notes as a checkbox line and deletes it from the checklist, as turning it into text does with the others (kzi5E7I1).

**Why:** the merge kept the line, but in a checklist that is off, where nobody sees it until someone turns it on again. To whoever wrote it, it was lost.

- **Only a line whose words the text's version doesn't have,** from a version that is still a checklist: one it never had, one that was still empty there (Enter makes the line, its words come later), or one deleted there that was brought back with Undo. Such words are new on one device alone, so one device writes them into the notes. A line both versions have with the same words may be merged on several devices at once, and each would add it.
- **Words changed in a line go there as a line of their own,** next to its old box. That box isn't rewritten: somebody may have typed the same words since, and those would be gone.
- **A new line never takes another line's box** with the same words: a line twice is better than one that somebody wrote and that's gone. (Two people's equal lines, each put into the notes on its own device, become one there, as equal lines typed into the notes do.)
- **Everywhere two versions of a task merge:** a pull, a change kept for a task that moved to another list, two copies of a move that become one, the Android app's two stores. Not when a list is restored offline on several devices, nor when a backup is restored over a task that has become text meanwhile: there such a line still waits in the checklist.

**What it costs:** a line that was ticked, not written, just before the change arrived keeps the older tick in the notes; one deleted by hand on the device that made it text is back when another device had changed its words; one deleted and brought back before the change arrived is there twice. Words changed in a line while the checklist was turned into text and on again elsewhere are the line's own ([decision](a-checklist-turned-on-again-has-its-old-lines.md)), unless its box in the notes was reworded: then they're still lost. An app from before this still leaves the line hidden when it's the one that merges.
