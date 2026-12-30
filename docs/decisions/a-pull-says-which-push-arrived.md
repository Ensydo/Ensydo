# A pull says which push arrived

A push that carries texts or sets, or a new record of a kind that has them (a task without notes yet), names itself (`push_id`, a random ID made for it on the device and noted with what it sends, `LocalRecord::sent`). Where its answer never came, the next pull asks about it (`pushed`, at most 8), and the server says what it took of it. The device then takes the version it sent for the merge base before it merges the page: any newer version on the server was written on top of it.

- The server keeps, per session and space, only the last push that named itself and wrote something there: its records' IDs and `seq`s (`last_pushes`), until the end of the next month. An app pulls before it pushes again, so that's enough. Many failed pushes in a row, one that arrived long ago and one that arrives only after the pull asked about it can still be missed; those merge as before.
- A page the server read before the push arrived isn't built on it: a record it has in an older version is left as it was.
- A task moved to another list before the answer was known takes what it sent along with the version it copied (`MoveBase.sent`): the server's version of it comes back to the copy, and was merged there against the one before the push, or for a new task against the copy itself, which put back what had been typed over.
- An older server says nothing, an older app asks nothing: both work as before.
- **What a dump tells:** a row is named by a hash of the session's token and the space, the push by one of the token, the space and its ID. So it doesn't say that one in a personal space and one in a shared list came from the same app, which would tell who wrote what in the list. It does say which records of a space one app wrote together in its last push there, without saying whose app (in a personal space that's the owner's anyway), and several dumps show the same row change. And it says in which month that was, no closer.
- The server learns nothing new while it runs, and an answer that's made up gets it nothing: it could always hand out an old version or leave a record out.

**Why:** a device knew the version it had sent only when the server's was still that very one ([what a push sends is kept with the record](what-a-push-sends-is-kept-with-the-record.md)). Once another device had written on top of it, the two were merged against the version before both, and a line sent and typed on was there twice, half and whole, or one that was taken out came back (Zyx6h8Tk, found by the sync simulation).

**Not chosen:** the push's ID in the clear beside each record (every member of a list, and a dump, would see which records one device wrote), and comparing texts to guess what's whose (the same words typed by two people are both to be kept).
