# A list's view type follows the user to their other devices

- **A list's view type (list, board or notebook) is the user's, synced across their own devices**
  (web and Android): a `listLayout` record in the personal space (`{ list, layout }`,
  MK-encrypted, ID derived from the list ID with the ID key, label `ensydo list layout record`),
  written by the core's `lists/setListLayout` Event (kernel `set_list_layout`). A device shows it
  over its own earlier choice and over the list record's `layout`.
  **Why:** someone who turns a list into a board on the desktop expects the board on the phone
  too; the view type says what the list is for, more than how a screen shows it.
- **Only the view type syncs.** Grouping, sorting, what cards show and every other view option
  stay this device's choice, as before.
  **Why:** those follow the screen (a phone groups differently from a wide window); the view type
  doesn't.
- **In a shared list each member keeps their own.** The record is personal-only, so a copy in a
  list's space is ignored and the list record's `layout` stays only the starting value.
  **Why:** one member making a list a board mustn't change it for everyone.
- **Smart views are left out:** their looks stay per device.
- **Moving over:** after its first pull, each device writes its own earlier choices once
  (`lists/moveListLayouts`), only for lists that are here and have no record yet (checked inside
  the write), stamped with a fixed, very old time and the device's own ID. A device that never
  chose writes nothing.
  **Why:** a choice made before the update shouldn't be lost, but it must never win over a pick
  made on any device since; two devices moving theirs over converge on one, and the next real
  pick wins.
- **Moved over once per device, for the first account that syncs on it.** A device keeps its
  earlier choices per device, not per account, so the "moved" mark is per device too (web
  `ensydo:view-types-moved` in local storage, Android's list store); a second account signed in
  later carries nothing over (its lists still show this device's choice there, unsynced).
  A record already there, even one this app can't read yet (a newer app's view type, kept
  pending), counts as a pick. The device answers that it's done only once the core's Event came
  back without an error; until then it tries again (writing twice is harmless).
  **Why:** whether another account used the device before isn't knowable: the choices were never
  keyed by account, and a signed-out account's local data is deleted. Once per device is the
  smallest safe rule. What's left: if someone else used this device before the update and the
  next account to sync isn't the one who chose, the choices for the lists of theirs it is in
  (shared ones) go over as its own, only the view type, under the very old stamp, so any pick
  made anywhere still wins.
- **A duplicate takes the view type picked for its original** (`duplicateList`), so the copy
  shows the same on every device.
- **Not deleted with the list:** a record left for a list that's gone is ignored (nothing reads
  it), and a restored or backed-up list takes its view type along under its new ID.
