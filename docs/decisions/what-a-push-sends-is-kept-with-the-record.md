# What a push sends is kept with the record until it's answered

Before a push goes out, the texts and sets it carries (descriptions, what's hidden in the calendar) are noted with their records on the device (`LocalRecord::sent`), sealed with the storage key like the record itself. If the answer never comes and the app is closed, the next start finds that version on the server, knows it for its own and merges what was written since on top of it.

- It counts as the device's own only when both the values and their times are the ones sent. The same text written by somebody else, where the push never arrived, is theirs and stays.
- It goes when a push is answered or a newer version is merged. A push the server refuses, or a record it didn't take, takes out only what that push had noted: an earlier one may have got there.
- Each note names its push, by an ID made for it on the device. Writes that store a record only if it's still the one they read (`PutRow`) compare those too: a push notes without counting the record as changed, and a line typed at that moment would write the note away.
- A store that can't take the note doesn't stop the push. Getting what's written off a full device matters more than this.
- A draft of a task deleted elsewhere doesn't use it: noted isn't sent, and a draft must not leave out something nobody else has.
- It's in no backup, history or draft, and at most 8 versions and 256 KiB a record.

**Why:** what was sent was only kept in memory. A line typed, sent without an answer and taken out after a restart came back, and one typed on after it was there twice, half and whole (Zyx6h8Tk, found by the sync simulation). This takes the place of the known limit in [a text changed and changed back is unchanged](a-text-changed-and-changed-back-is-unchanged.md).

**What stays:** another device that already wrote on top of the version that got no answer. The server's version then isn't the one sent, so a line can still be there twice. Telling that apart needs the server to say which pushes it took, a change of its own. Nothing is lost by it.
