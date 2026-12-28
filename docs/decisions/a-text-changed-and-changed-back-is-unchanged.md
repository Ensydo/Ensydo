# A text changed and changed back is unchanged

When two versions of a description (or of a set, such as the hidden calendars) merge and one of them has the value of the last synced version, the other one's value holds, whichever of the two is newer. Its time becomes the newer of both, so it also holds on a device that has the changed-back version. Only a value older than the last synced version is left out: that's an old version brought back. The last synced version (`merge_base`) keeps the time of each text and set for this.

**Why:** typing something and taking it out again gives the field a new time with the old text. The newer time used to win, so what someone else had written meanwhile was gone on every device, with nothing saying so (AfgZ1ESQ, found by the sync simulation).

Before, setting a text back counted as the newer write. Someone who sets it back after seeing the other's change still gets that: their last synced version is the changed one by then. The exception is a device that sent its change, got no answer, and was then set right by someone else before it asked again: its change comes back. A text that's there once more is better than one that's gone.

**A known limit, with nothing lost:** it can also be the device's own change that comes back. What a push without an answer sent is only kept in memory (`State::unanswered`). Someone adds a line, the push arrives but its answer doesn't, the app is closed, and then they take the line out again: the app no longer knows the server has the line from here, takes it for someone else's, and it's there again. That takes all three in this order. Keeping it across a restart means a write in the store before every push, in a form that's as protected as the records themselves, so it's a change of its own (Zyx6h8Tk).
