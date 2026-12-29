# A cut-off move out of a list that's now in the trash is finished

A move cut off by closing the app is finished at the next start ([decision](a-move-cut-off-by-closing-the-app-is-finished-at-the-next-start.md)), but not when one of the two lists is in the trash. For the old list that was too careful: the move was given up, the task stayed in the trashed list as well, and restoring that list brought it back a second time (AfgZ1ESQ, seed 760400 of the sync simulation).

- **Only the list the task went to must be out of the trash.** The old list may be in it, or in one that is. **Why:** finishing removes the originals and keeps the copies. With the copies' list in the trash, that would leave the task only there; with the old list in the trash, the copies are in a list that's in use, and the result is that of a move that wasn't cut off.
- **Everything else that stops it still does:** a task or comment trashed, restored or missing on either side, a list that's gone or view-only, an old task given to someone else. **Why:** there one of the two may be the only one left, or have something the other doesn't.
