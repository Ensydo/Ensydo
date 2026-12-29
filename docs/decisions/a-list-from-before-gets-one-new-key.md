# A list from before December 2026 gets one new key

Each list made before a server applied migration 061 gets one new key version, once, from its owner's app (FzAguOUx). The people in it stay, nobody is asked anything, and what's in it is encrypted again under the new key as after any rotation.

**Why:** every list then has a key that today's apps made and sent ([crypto](../crypto-details.md#sharing)), and nobody has to ask which of them made it.

- **The server marks, the owner's app decides** (`spaces.old_key`, migration 070). The mark says only that the list is old enough. **Why:** the server doesn't know which key versions there are or who made them; the owner's key records do. Marking a list too many costs one rotation, so the mark goes by 061's own time on that server. A list "never shared" is left alone only if it was made when lists already said who is in them (after 037).
- **It waits for everyone's apps.** A member's app that's closed reads what's new only once it takes the new key, so the owner's app waits until each person in the list, the owner too, synced in the last 30 days with only devices that take keys in the background (`SYNC_PROTOCOL` 7). A device that hasn't said it counts as one that doesn't. **Why:** nothing is urgent about one list, and hiding a task from someone is worse than a list that keeps its key. No list is ever forced.
- **`SYNC_PROTOCOL` 7 refuses nobody.** What the server refuses goes by its own number now (`MIN_SYNC_PROTOCOL`, still 6). **Why:** a member with an older app must go on reading and writing.
- **Anything unclear means later:** an open invitation or handover, someone only the list or only the server names, someone without a post-quantum key or the current list key, edits that aren't on the server yet. All of it is checked again on a fresh answer right before the key is made. **Why:** a rotation that marked someone gone here would take a list from someone nobody removed.
- **One list at a time for each person,** with a day between making the two keys where a viewer is in both (a viewer can't say that they hold a key), and looked at again directly before a key is made, so that two of the owner's devices keep to it too. **Why:** if anything goes wrong for someone, it's one list, and a list that has to wait doesn't hold up those of other people.
- **It's done when the server clears the mark:** only the owner, only the mark seen, and only while everyone's apps are ready. The app asks for it once every member holds the new key and no record is left under an older one. `select count(*) from spaces where old_key is not null` says how many still wait.

**What stays:** a list whose member never updates or never comes back keeps its key. So does one whose owner no longer opens the app.
