# Deleting an account

Settings › Sign-in & unlock › Delete account; for admins Settings › Server › People › Delete and
`cli.js delete-user <email>`. Server side in `apps/server/src/accounts.ts`.

- **Gone:** the person, their agents, their personal and profile spaces, lists nobody else (no
  other person) is in, the stored files of all of these (disk or bucket) at once, and everything
  hanging off `users` (sessions, key blob, identity, passkeys, push and wake
  subscriptions, reminders, shares, pending invitations). `rate_limits` rows expire on their own.
- **Stays:** what they wrote in other people's lists (tasks, comments, files) and the
  `invitations` rows they sent or used (`invited_by`/`used_by` become null). Members see them as
  **"Deleted user"**: the server keeps `deleted_members (space_id, user_id)` and pulls carry it as
  `spaces[].deleted`. **Why:** a comment thread with holes reads worse than one from a deleted
  user; the members knew the user ID already, so it tells them nothing new.
- **Shared lists they own: they decide about each one** (hand it to a member who's a person, or
  delete it for everyone), and the server refuses self-service deletion (`shared_lists`) until
  every one is decided. The form offers the member who's been in it longest first. **Why:** deciding in the form is one step,
  instead of making people hand lists over first.
- **Admins and the CLI can't ask, so shared lists go to the person who's been in them longest;**
  only a list with no other person in it is deleted. **Why:** deleting other people's data is the
  one thing that can't be undone; a list handed over can still be deleted by its new owner.
- **New keys:** the deleted person's devices may still hold the keys of lists they were in, and
  they can't rotate anything themselves. The server marks those lists (`spaces.rekey_at`); the
  owner's app (web and CLI, core's `rekeyLists`) makes a new key version after its next sync like
  after removing a member, then clears the mark (`DELETE /api/spaces/:id/rekey?seen=`, only up to
  the mark it saw). Leaving a list the normal way still doesn't rotate ([crypto details](../crypto-details.md), "Rotation gaps").
- **Confirmation:** a password account's password (checked by the server, throttled like a
  password change); other accounts' passphrase or recovery key (checked in the app against the
  key blob: the server can't), plus typing DELETE (LÖSCHEN in German).
  **Why:** an unlocked device left open shouldn't be enough.
- **The last admin can't delete their account while other people are left** (`last_admin`).
- **Additive migration** `026_account_deletion.sql` (a table and a nullable column).
