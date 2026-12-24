---
title: Changing the data key
description: Moving a running server to a new ENSYDO_DATA_KEY, the way back, and old backups.
---

`ENSYDO_DATA_KEY` seals the email addresses, logins, two-step secrets and feedback in your
database. You can change it on a server that has data: give the server the new key and the one
the database has now, and it moves everything to the new one. Nobody has to log in again, and the
tasks aren't touched: the server can't read those with any key.

## Changing it

1. **Upgrade first**, on its own, with your key as it is. Check that the server runs.
2. **Make the new key** with `openssl rand -base64 32` and put it in your password manager, with a
   second copy offline. Keep the old one there too: your backups so far need it.
3. **Stop the server**, every app container of it:

   ```sh
   docker compose -f compose.example.yaml stop app
   ```

4. **Take a backup** ([Backups](/docs/self-hosting/backups/)). The change writes every sealed value
   again, so the disk needs room for a second copy of them; feedback screenshots are the large part.
5. **Set both keys** in `.env`:

   ```ini title=".env"
   # the new key
   ENSYDO_DATA_KEY=
   # the key the database has now
   ENSYDO_DATA_KEY_OLD=
   ```

6. **Start the server** (`up`, as `start` would keep the old settings). It makes the change before it
   answers requests:

   ```sh
   docker compose -f compose.example.yaml up -d
   docker compose -f compose.example.yaml logs app
   ```

   and logs:

   ```text
   data key: changed. Everything is under ENSYDO_DATA_KEY alone (key ID 2; … sealed values opened, … hashes checked). ENSYDO_DATA_KEY_OLD isn't needed: remove it, but keep that key for backups from before the change.
   ```

7. **Remove `ENSYDO_DATA_KEY_OLD`** from `.env` once you've seen that line, and run the same `up -d`
   again. As long as it's set, every start checks again and logs the line.

If the log says that this database never had `ENSYDO_DATA_KEY_OLD`, nothing was changed: the two
keys are probably swapped.

The server is away from step 3 to step 6. The change itself takes seconds, a few minutes at most
with gigabytes of feedback screenshots. If your platform stops containers that don't answer within
a time limit, or you set `ENSYDO_MIGRATE_ON_START=false`, make the change with the command, between
steps 5 and 6:

```sh
docker compose -f compose.example.yaml run --rm app /ensydo-server change-data-key
```

`/ensydo-server check-data-key` reads everything with `ENSYDO_DATA_KEY` alone and says whether the
old key is still needed. It changes nothing.

**Stop the old server first; don't leave it running next to the new one.** Should it still run, it
can't write anything under the old key, sends no more reminders and its `/api/health` answers 503,
but everyone on it gets errors until it stops, and the emails of reminders due at that very moment
can be lost.

## What people notice

- Codes the server mailed just before (sign-up, a new address) no longer work: ask for a new one.
- Limits on failed logins start again from zero.
- Sessions, passwords, passkeys, authenticator apps and backup codes keep working.

## If something goes wrong

- **The change stops or is cut off:** nothing has changed. It's all or nothing. Start the server
  again to try again, or go on with the old key alone in `ENSYDO_DATA_KEY`. A value it can't move is
  named in the log by table and row.
- **Back to the old key after the change:** the same steps with the two values swapped. Stop every
  app container first: one that still has them the other way round would change the key back.
- **Back to an earlier version of Ensydo that can't change keys:** first change back to the old key
  with this version, then start the earlier one. It refuses to start otherwise. Two-step backup
  codes made before the change don't work there; they do again on this version. On a server with paid
  plans, addresses that had a trial could start another there.
- **Or restore the backup** from step 4, with the old key.

## Old backups

A backup stays sealed with the key it was made with. To restore one from before the change, set its
key as `ENSYDO_DATA_KEY_OLD` and today's as `ENSYDO_DATA_KEY`, and run `change-data-key` right after
restoring the dump (after `/ensydo-server migrate`, if the dump is from an older version). Without the key it was made with, nobody can sign in to what it holds.

**Changing the key doesn't change old backups.** Whoever has one of them and the old key can still
read the email addresses, two-step secrets and feedback in it, and the two-step secrets are still the
ones in use. So delete backups from before the change when you no longer need them, and the old key
with the last of them. If someone else may have both, the people concerned should turn two-step
sign-in off and on again, which makes a new secret and new backup codes. The old key opens
nothing the server still reads or a new dump holds. Postgres clears the values from before out of its
own files over time, so treat copies of the disk from around the change like old backups.
