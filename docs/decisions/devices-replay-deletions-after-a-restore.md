# Devices replay deletions after a restore

A restored dump has every record purged and every list deleted for good after it, so moved tasks would come back in their old list beside the copy. Each device logs the purges and list deletions the server confirmed (its own and pulled ones) for 40 days and queues them again in `restart` ([sync](../architecture/sync.md), "Sync epoch").

- **Why on the devices:** the server's tombstones are in the database that gets restored, and a log outside it would be one more thing to back up and restore in step. Devices already queue deletions until confirmed, and they're what brings writes since the dump back too.
- **Why pulled ones too:** so any one device that synced since the dump is enough, not only the one that deleted. A purge is logged only where the record was here (a new device's first pull doesn't log the account's whole history), a list only where this user owned it.
- **40 days:** longer than the server keeps its daily dumps (`ENSYDO_BACKUP_KEEP`, default 30). An older dump brings back what was deleted before the log's window.
- Not done: removing records whose ID is in a live task's `formerIds` after a restart (a second guard for moves). With the log it would only matter when no device that saw the move syncs.
