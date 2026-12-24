---
title: Backups
description: Backing up the database and the attachments, and restoring.
---

Back up two things: the database and the attachments. `compose.example.yaml` takes no backups by
itself; run these from the folder with your `compose.example.yaml`, e.g. daily from cron, and copy
the results off the machine.

## The database

A dump with `pg_dump` from the `db` service:

```sh
f=ensydo-$(date +%Y%m%d-%H%M%S).dump
docker compose -f compose.example.yaml exec -T db \
  pg_dump -U ensydo --format=custom --exclude-table-data=sync_epoch ensydo \
  > "$f.partial" && mv "$f.partial" "$f"
```

A failed dump leaves only a `.partial` file, never a `.dump` that looks good.

`--exclude-table-data=sync_epoch` leaves the sync epoch out, so a restore from it makes devices
sync everything again by themselves (see Restoring). Take one before every upgrade too: the new
version migrates the database when it starts.

A dump holds what the server has: encrypted content, accounts and sessions. The email addresses
and logins in it are sealed with `ENSYDO_DATA_KEY`, which isn't in the dump: keep the key apart
from it. A dump needs the key it was made with: after
[changing the data key](/docs/self-hosting/data-key/), keep the old one as long as you keep dumps
from before.

## Attachments

Attachments (encrypted on the devices) live in the `files` volume, not in the database. Copy it
after the dump, so the copy has every file the dump refers to:

```sh
docker compose -f compose.example.yaml cp app:/data/files ./ensydo-files-$(date +%Y%m%d-%H%M%S)
```

Or point your usual backup tool at the volume's folder. With attachments in S3, back up the
bucket.

## Restoring

Restore into an emptied database, never over the live one, then start a new sync epoch so devices
push back what the dump lacks. The steps, and what devices can and can't bring back:
[deploy/README.md, "Restoring a backup"](https://github.com/Ensydo/Ensydo/blob/main/deploy/README.md#restoring-a-backup).
