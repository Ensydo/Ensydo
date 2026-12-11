# A list's read-only link is sealed with a secret the server never sees

A list's owner can share it with people who have no account: one live link, view only, opened in
any browser. How it works is in [sharing](../architecture/sharing.md#links) and
[crypto](../crypto-details.md#links).

- **One link per list, view only, no edit links.** **Why:** records aren't signed yet
  (crypto-details, "Not built yet"): anyone who could write would write as anyone. Reading needs
  only the keys.
- **Only the owner makes, changes, copies and turns it off; editors see that there is one.**
  **Why:** turning it off rotates the list's key, which only the owner does; and only the owner's
  devices hold the secret (in a viewLink record in their personal space), so no one else could copy
  it.
- **The link is `/s/<token>#<secret>` (older `/v/` links still open): the server stores the
  token's hash and a blob sealed with the secret (the list's key versions and its people's names),
  never the secret.** **Why:** the server must never get plaintext or keys (AGENTS.md); the fragment
  never leaves the browser, and the token's hash lets the server find the blob without keeping a
  working token in its database.
- **The blob holds every key version, and the owner's devices seal it again after each rotation.**
  **Why:** the link must read old and new records alike, and must not hold up a rotation or the
  re-encryption after it, as a member who hasn't confirmed the new key would. It's always at the
  newest once sealed again.
- **Expiry: in 1, 7 or 30 days (default) or never. No password option.** **Why:** a password would
  be one more thing to share alongside the link, and the secret in the link already does its job.
- **Turning it off, or its expiry, deletes it on the server and rotates the list's key, as removing
  a member does. An expired link is turned off by the owner's next device to sync.** **Why:** the
  old link then reads nothing new, and nothing at all once re-encrypted; the server refuses an
  expired link at once, so the rotation can wait for a device that holds the key.
- **Names, never emails.** Comments and assignees show the names (letters, colours) the owner's
  device puts in the blob from the people's profiles. **Why:** a link goes to strangers; an email
  address is personal data the people in the list didn't agree to show them.
- **No search engines, a neutral preview.** `/s/*` (and `/v/*`) sends `noindex`, and chat link
  previews say "A list shared on Ensydo". **Why:** the server can't know the list's name, and a
  link pasted somewhere public shouldn't be found by search.
- **One answer for every link that doesn't work** (turned off, expired, unknown, its list deleted
  or handed on), and one message for turned off and expired. **Why:** a visitor learns nothing
  about why, and the owner's choice to turn it off reads the same as a date passing.
- **A handover or a deleted list ends the link.** **Why:** only the maker's devices hold the
  secret; a new owner couldn't turn it off or seal it again.
- **The viewer is its own page and stores nothing** (no database, no service worker, no
  telemetry). **Why:** a visitor isn't a user of the app; nothing of the list should stay on their
  device beyond what the page shows while open.
- **Live while open:** the server's change feed, keyed by the list for its link, and a fetch every
  minute. **Why:** the app's event stream is per user; scoping it to the token needs only a key per
  list, and the poll covers streams a proxy cuts.
