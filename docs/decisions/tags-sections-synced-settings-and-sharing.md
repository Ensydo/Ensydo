# Tags, sections, synced settings and sharing

- **Tags are plain strings on each item** (`tags` field, max 20), compared case-insensitively; no tag records. **Priority** is 0 to 3 on the item. Both merge last-write-wins.
  **Why:** the tag list is derived from the decrypted items, so it needs no new record type or sync work.
- **Sections are their own records (`type: 'section'`) in the list's space; a task points at its section** (`section` field). A deleted section is a tombstone purged with the trash, and tasks pointing at a gone section show without one.
  **Why:** concurrent edits to different sections merge cleanly (an array on the list record would be last-write-wins as a whole), and deleting needs no writes to the tasks, so Undo is one field.
- **Older clients keep what they don't know:** a record type they don't know stays pending like a newer schema (instead of failing the sync), and unknown fields are kept and merged last-write-wins.
  **Why:** the Android app and other clients lag behind the web app; without this, a new record type stopped their sync and their edits dropped new fields.
- **Synced settings live in one encrypted `settings` record in the personal space** (ID derived from the personal space, so all devices write the same record, merged per field). What depends on the screen or the input (theme, density, text size) stays per device.
  **Why:** the server must not learn preferences either; what depends on the screen (phone vs. desktop) shouldn't follow you, while your look (the accent) should.
- **The sharing key pair is derived from the master key** (`crypto_kdf`, then `crypto_box_seed_keypair`) instead of generated and stored.
  **Why:** every device has the same key pair without syncing a secret, there's no race between two devices creating one, and it changes only if the master key does (it never does: password changes only re-wrap it).
- **Invitations use `crypto_box` (authenticated), not `crypto_box_seal`.**
  **Why:** the recipient can check who sent the key, so the server can't slip in a list of its own under someone's name.
- **Removing a member rotates the list key.** See [After a key rotation the owner's devices re-encrypt](after-a-key-rotation-the-owner-s-devices-re-encrypt-once-every.md) for what happens to old records.
- **Email is the only extra notification channel, and it never contains task content** ("You have a reminder" and a link). No option to send titles in plain text.
  **Why:** E2EE stays intact without exceptions.
- **Sharing: trust on first use, no organisations.** Lists are shared with users of the same instance by email; the owner can remove members. A person's **security code** (the key's fingerprint) is in their details, your own in Settings → Profile; comparing is optional, and a changed key gets a loud warning.
  **Why:** hex codes and a compare step on every first share confuse people who share a shopping list; the warning on a changed key is what catches a swapped key later.
