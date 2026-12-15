# Apps on the TS kernel must update to sync (SYNC_PROTOCOL 6)

Once every client ships the Rust kernel (web, Android, desktop, extension, CLI), the sync protocol
goes to 6 and both servers answer the builds from before with `426 { error: 'update' }`.

- **Why:** the two kernels don't do everything the same way (a text merge's hunks, for one). As
  long as builds on the TS kernel sync, their writes and the Rust kernel's meet on the same records,
  and every difference becomes a bug on someone's data. A bump ends that the way earlier bumps ended
  old ID formats and old boxes: the old build stops syncing and says to update, its local data
  stays and syncs once it's updated.
- **Cost:** every installed app stops syncing until its store (Play, the extension stores, Flathub)
  or its download has the new build. So the bump lands only after every client's move has merged
  and the Rust server has run in production for about a day, not in the release that moves the
  clients.
- The bump changes `SYNC_PROTOCOL` in `packages/core/src/protocol.ts` and in `ensydo-types`
  together; `protocol.test.ts` fails when they differ.
