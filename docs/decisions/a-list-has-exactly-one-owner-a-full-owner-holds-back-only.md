# A list has exactly one owner; a full owner holds back only their lists; files are stored before they're recorded

- **A list that isn't deleted has exactly one owner, and the database says so**: migration 034's
  constraint trigger checks it when a transaction that changed a membership commits, so a
  hand-over (two updates) or a new list (the space, then its owner) passes and anything else
  fails. Leaving or removing a member locks the list row first, as "Make owner", sharing and
  account deletion do, and reads both roles under that lock; a promotion that hit no row
  rolls back. **Why:** "Make owner" racing the new owner's Leave could leave a list with no owner:
  nobody could delete it, remove anyone or rotate its key, and its records counted against no quota
  and ignored the billing pause. The trigger makes any later code path that breaks the rule fail
  instead of corrupting.
- **A push leaves out only the records of spaces whose owner is at the record quota**
  (`PushResponse.full`), space by space with the personal space first; the rest goes through, and
  the client keeps those records and tries again with its next sync (like a paused plan). The app
  says whose storage is full: the user's own, or a shared list's owner. **Why:** shared lists
  count for their owner, so a member who filled one would make every push of the owner fail (413
  for the whole push, every list and the personal space) and the other members' own lists with it.
  This limits the damage; it doesn't stop a member from filling a list (per-member caps and an
  owner's cleanup were the larger options, not chosen).
- **An upload is stored first and recorded after**, as copies are; the client keeps its
  "re-upload after a restore" mark while a file failed on the server's side (5xx), not for
  refusals. **Why:** a row without its file (the store write failed after the row) says the file
  exists: 404 for everyone, 409 for every retry, and a restore's re-upload never comes. A crash
  between store and row leaves only a stored file without a row. A refusal (too large, over the
  quota) would only be sent again with every sync.
- **Uploads and copies make an unknown list only together with the file's row, after the quota
  checks, and within the lists limit**, through the same helper as a push (`createLists`).
  **Why:** otherwise a refused upload makes a list all the same, and uploads to random IDs make
  lists without bound, bloating every pull and then refusing the account's real lists.
