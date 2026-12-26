# A second switch joins both apps' data

- **When the native app comes back after an undo, it joins its own store with what the Capacitor app holds now, into a new store beside both** (s0w7UGSM). Neither source is written, and a try cut off starts again from the two.
  **Why:** either side may hold work that is nowhere else: changes made offline, or everything of somebody without an account. Taking one side alone would lose the other's. And joining twice isn't the same as joining once, so a half-joined store is never a source.
- **The first move notes a digest of each record it took, keyed with the store's key.** An old record that is unchanged since is skipped.
  **Why:** a clock can't tell what has been taken already, and merging the same text twice would double it. Keyed, because a plain hash of a record's content would say something about it.
- **A local profile's recovery slot is the newest one made:** the old app's if it changed since the last move, else the native app's.
  **Why:** only the last recovery key shown is the one the person has written down.
- **Changed on both sides: merged as sync merges, and in doubt both versions stay.** The one that isn't the record goes to the kept versions.
  **Why:** the same rules everywhere, in the kernel, and nothing is dropped silently.
- **A deletion that wasn't sent yet gives way to the other app's later change in that record or list.**
  **Why:** the server deletes for good. The next sync would have sent the change and deleted it right after. A task too many can be deleted again; a lost one can't be made again.
- **Two different keys of a list, or two master keys, are never merged.** A list key the server knows stays; two that differ stop the join. With two master keys nothing is sent before the password has said which one is the account's.
  **Why:** a change sent under a wrong key can't be read by anybody.
- **Once the joined store is checked, the swap only goes forward** (`move/ready`), and the native store from before is kept until the app has opened the new one.
  **Why:** one direction with steps that can run twice is easier to get right than putting things back, and there's no moment without a whole store.
- **Another account's store is set aside with its key, never joined and never deleted.** An account's opens only after its log-in, and its session goes. A profile without an account opens with a tap. There's one per owner, never replaced by another.
  **Why:** whoever logged out in the old app doesn't expect their tasks to show here, and whoever logged in there mustn't cost them unsent changes.
- **Accepted: without an account, something deleted for good in one app only may come back.** The app says so.
  **Why:** a record missing on one side can be deleted there or new on the other, and nothing says which. Keeping it is the mistake that can be undone.
