# Pulls say when shares or members changed

The pull answer carries a hash of the user's pending shares (`shares`) and of each shared space's
members (`membersTag`); clients fetch `GET /api/shares` (and the CLI a shared list's members) only
when one changes, plus an hourly safety refetch of shares. **Why:** asked on every web sync and
every CLI command, these calls were about as many as the pulls themselves, nearly all of them
answering "nothing changed"; a CLI command needed twice the requests.

- **Why tags in the pull, not an SSE event kind:** the pull already runs after every change
  notification (and after a stream drop), so the tags ride on what's there and work for the CLI
  and the Android background page, which hold no stream.
- Rejected: a slower clock for `/shares` alone (a new invitation would wait up to that long).
- Servers without tags make clients fetch as before; older clients ignore the new fields.
