# The server learns less: opaque reminder tokens, coarse device names

**Why:** each was metadata the server kept without needing it to work.

- **Reminders:** clients upload `{token, fire_at}`, the token a keyed hash of the task's ID and
  the fire time (the reminder key is derived from the master key, [crypto.md](../crypto.md));
  pushes and reminder email links carry the token, and the device finds the task by hashing its
  local tasks for that time. Every client uploads the same way. **Why one way:** fewer paths to
  keep right.
- **Devices:** sessions store only a coarse name (`Firefox · Android`, `Android app`, `CLI`). The
  device list and per-device logout stay. **Why:** they're the answer to a lost phone.
