# The server refuses a handover told with an old key

2026-12-26 (CmUuvtst)

The owner's app says the version beside each list key it sends a member (`kind: key`), the server keeps the highest per list (`spaces.key_version`), and `POST /api/spaces/:id/owner` with a lower one answers `409 { error: 'newer_key' }`. The app then makes a newer key and tells everyone again, within the three rounds it already has.

**Why:** Before a handover the owner's app syncs once more, but another of their devices could still send a new key between that sync and the handover. The new owner doesn't know that key and makes another of the same version, and then members can't read each other's changes. Only the server sees both in one order.

- **The number is only a hint for this refusal.** Devices take the version from inside the sealed text. A lying server can refuse a handover (it always could) or let one through (as before), nothing more.
- **Only the owner's key messages count.** An editor's number could stop every handover.
- **It's forgotten when the owner changes**, also when an account or agent is deleted: the last owner's word must not bind the next one.
- **Not the versions in the records' `key_id`:** a key is sent before anything is written under it, and every editor writes records.
- **One gap stays:** a device uploads a new key before it sends the first one on, and a handover landing between the two is let through. The lists' own repair ([Lists with two keys of one version mend themselves](lists-with-two-keys-of-one-version-mend-themselves.md)) covers it; holding a list for one device would need a lock that outlives a lost connection.
- **Without a number everything is as before**, so older apps still hand lists on, with that small gap.
