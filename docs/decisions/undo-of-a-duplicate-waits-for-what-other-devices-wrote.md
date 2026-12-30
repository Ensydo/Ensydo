# Undo of a duplicate waits for what other devices wrote

Undo of a duplicate deletes the copy for good, so that it leaves nothing in the trash. That holds only while nobody wrote in it, and a device can't know that by itself once the copy may have reached the server. So in an app that has ever synced the copy goes to the trash first, with a note on this device (meta `takenBack`). The next pull decides: if the copy's records are as they were made but for the trash, and no comment or subtask was added, it's deleted for good right then, on the server too; otherwise it stays in the trash, whole. An app that never synced deletes it at once, as before, so without a sync server nothing changes.

**Why:** the deletion used to go out for whatever version the server had. A line another person had just written in the copy went with it, on every device (fhuqhhzN). A deletion of the known version only (`base_seq`, as for a [move](a-move-s-purge-is-conditional-and-keeps-what-others-synced.md)) isn't enough: a new comment or subtask doesn't change the copy's own version, and a copy with subtasks could be deleted in part. In the trash first, every way it can be cut off (app closed, offline for days) leaves the copy in the trash, where it can be restored, until a later pull decides again.

The deletion is never queued: it's sent straight after the pull that showed the copy untouched, and the note and the copy stay until the server has answered. A queued one could go out with a later sync, after someone commented. It doesn't wait for the trashed copy to be pushed first: that would fail in a list that is full or paused, where undoing a duplicate has to make room.

A copy only taken back is no draft when another device deleted it or its list meanwhile: nothing was written in it here.

What this costs: until the next sync the copy is in this device's trash, offline until it's online again. It also stays there for as long as this user may only view the list, or something in the list can't be read here yet: that may be a comment on the copy.

What's left: between that pull and the deletion, the next request, another device can still write. A changed record then stays, in the trash (the deletion names its version), but without the others of its copy, and a comment or subtask added in that moment loses the copy it was written on. The server can't check for those, as it can't read what belongs to what. What this device changes in the copy during that one request goes to the drafts.

A subtask another device added stays a task of its own in the list, as with any task that goes to the trash meanwhile.

The finished copy of an undone tick isn't handled this way: every device makes it under the same ID, and a later tick of the same date must not meet it in the trash ([that decision](undoing-a-tick-leaves-another-device-s-later-one.md)). What another device wrote in it, unknown to the one that undoes the tick, still goes with it.
