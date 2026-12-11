# The server keeps record IDs unique between shared spaces

**Threat:** M, a member of two lists S and L (a viewer in L is enough), pushes a record into S
under the random ID of an item in L. Devices of another member that pull M's copy first keep it
and ignore L's real item ("exists in two spaces"), so the item is hidden for them.

**Fix, on the server** (`push` in `apps/server/src/sync.ts`, index `records_id`): a push that
_creates_ a record in a list or profile space under an ID that already exists in another list or
profile space **the pusher is a member of** is dropped: not written, not in `accepted`,
`conflicts` or `refused`. Unless the pusher is owner or editor of every such space: they could
change or delete the item anyway. Personal spaces don't count either way: members' key records
can share an ID there, and the client lets the personal space win. The pushing device keeps its
copy dirty and sends it again with every sync; honest clients never get there (random IDs, moves
copy under a new ID).

- **Only a member's push is dropped:** a push from someone outside every space that has the ID is
  kept. **Why:** the threat needs M in L (a random ID is only known to L's members), while a
  backup restored into a new account on the same server brings the old account's IDs along, and
  dropping those would keep the restored tasks on the restoring device only.
- **Why on the server:** the alternative, keying every client's rows, view and URLs by
  `(space, id)`, would be days of work across sync and every device's data.
