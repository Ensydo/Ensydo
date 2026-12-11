# Invitations by email go only to addresses the app noted

**An invitation that waited for someone to sign up (a pending share) goes out only for an address the user's own devices invited**: the share sheet writes an `invited` record in the personal space (list, lower-cased email, when) before it asks the server for the pending share, and `completePendingInvites` sends the list's keys only for pending shares with such a record, at most 15 days old (the server keeps one 14 days), to the account whose email is that address. Once the invitation went out, or the user withdrew it, the record is marked `done` (not purged: inviting the same address again writes the same ID, and a purged ID can't be written again).

**Why:** if the app sent the keys for every pending share the server said the user made, a server could make one up for a list and an account of its own and get the list's keys sealed to it without anyone doing anything. The account's key is still trusted on first use, as when the user types the address in the share dialog. Pending shares the server lists without such a record are never carried over: trusting them once would be the same hole.

See also [Inviting people without an account](inviting-people-without-an-account-and-confirming-emails.md).
