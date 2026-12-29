# The Android app's background sync takes the new keys of shared lists

After its sync, a background run of the native Android app stores the new key versions of the user's lists that wait on the server, brings in what's written under them and says in each list that this user holds it (the core's `takeKeys`, FzAguOUx). Until now only the open app did.

**Why:** when a list gets a new key, everything written since is unreadable for a member until their app takes it. With the app closed their reminders, widget and news left those changes out, and the owner's devices, which re-encrypt [once every member holds the new key](after-a-key-rotation-the-owner-s-devices-re-encrypt-once-every.md), waited until they opened it.

- **By the open app's rules, in the same function** (`take_key_share`): only from the list's owner as the user's own record says, from the key they know. **Why:** a second way in would have to be kept as strict as the first.
- **Only keys.** Invitations, profiles and the rest of the housekeeping wait for the open app. **Why:** they need an answer or can wait; a run in the background has little time.
- **Never beside an open app:** the background run has a core of its own only while the app has none, and an app that opens ends it. The open app's core does it itself.
- **The share is accepted last,** once the key and what the list says are on the server. **Why:** a run can be cut off anywhere; the next one, or the app, then does the rest.
- **It asks nothing when the pull said that nothing waits, and a failure doesn't fail the run.** **Why:** a run every 15 minutes on every phone mustn't cost the server a request each, and what the sync itself brought is worth showing.

**What it costs:** one more request (`GET /api/shares`) in each run while anything else of theirs waits or is there to look up, as the pull's tag doesn't say what: an invitation without an answer, a profile the open app hasn't fetched, and always for someone in a group. Also on a server too old to send the tag.
