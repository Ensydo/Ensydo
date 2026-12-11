# Record format 3, payload schema 4, binary sync

- **Record format 3 compresses the payload (raw deflate with a preset dictionary) before encrypting it,** and puts the format byte into the AAD. The dictionary (`record-dictionary.ts`) is part of the format and never changes; a new one is a new format.
  **Why:** most records are small, where plain deflate gains little; the dictionary holds the JSON skeleton every record shares. Compression before encryption can leak content through the length when an attacker can add chosen text next to a secret and watch the size (CRIME/BREACH). Here the server sees each record's size anyway, records are written by their owners, and a list's members already read its content, so the length tells the server about as much as before.
- **Payload schema 4: one timestamp per record (`t`), per-value ones (`ts`) only for values changed later; plain values instead of `{ v, t }`; defaults left out; HLC timestamps in base 36 with a 10-digit random device ID.** A new task went from about 600 bytes of JSON to under 200; encrypted, a typical task is about 110 bytes (format 2 with schema 3: about 580).
  **Why:** two thirds of a record were the same 37-character timestamp, repeated per field (compression hid it on the wire, not in IndexedDB, memory or merges). Device IDs stay random (not per-user counters): they must be unique among everyone sharing a list.
- **A default value set after the record was made is kept, not left out** (a task restored from the trash: `deletedAt` back to null). It has to win over the older value a stale copy on another device may still have.
- **`checklistMode` and `repeatEnd` stay their own fields.** `checklistMode` is the task detail's checklist toggle (checkbox lines in the description become a checklist and back), not derived from having lines. `repeatEnd` separate from `repeat` lets a completion on one device (counting down `left`) and a rule change on another both survive.
- **Sync bodies are MessagePack** (`@msgpack/msgpack`), so ciphertexts travel and pending records are kept as bytes.
  **Why:** base64 in JSON made every record a third larger and cost an encode and decode each.
- **Decrypting and parsing runs in a Web Worker in the web app** (`SyncEngineOptions.openRecords`).
  **Why:** a first sync of 100k records spent seconds there, freezing the UI.
- **Old formats are migrated once, then their readers are dropped:** the server refuses pushes in an older record format. See [Compatibility may break, data may not](compatibility-may-break-data-may-not.md).
