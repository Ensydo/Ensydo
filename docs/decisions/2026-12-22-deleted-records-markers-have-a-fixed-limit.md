# Deleted records' markers have a fixed limit

2026-12-22, OBmcD1aZ.

A record that's deleted leaves a marker (its ID, no content) so every device hears of it. Markers
stay for good, and an account may own lists with up to 1,000,000 of them. Past that its new records
wait on the device, as they do when it holds too many records; edits and deletions still go, and
deleting a list takes its markers along.

**Why:** everything an account keeps on the server has a limit ([abuse limits](abuse-limits.md)),
and this one needs no upkeep. Removing old markers instead would: a device that was away for longer
than they're kept would bring deleted tasks back, unless each one is made to start over from the
server, and that risks edits it made offline. The limit is far above what anyone reaches by using
the app.
