---
title: Backups
description: The database dumps compose.example.yaml makes, attachments, and restoring.
---

`compose.example.yaml` runs a `backup` service next to the app (the `ensydo-backup` image, the
Dockerfile's `backup` target). It writes `pg_dump` files to the `backups` volume:

- **At every start**, before the app starts, so before a new version migrates the database. The
  newest 10 are kept.
- **Once a day**, from `ENSYDO_BACKUP_HOUR` (default `2`) in `TZ` on. The newest
  `ENSYDO_BACKUP_KEEP` (default `30`) are kept.
- **By hand**, e.g. before a risky change:
  `docker compose -f compose.example.yaml exec backup ensydo-backup now`. These are never pruned.

Copy them off the machine:

```sh
docker compose -f compose.example.yaml cp backup:/backups .
```

A dump holds what the server has: encrypted content, accounts and sessions. The email addresses
and logins in it are sealed with `ENSYDO_DATA_KEY`, which isn't in the backups: keep the key
apart from them.

## Attachments

Attachments (encrypted on the devices) live in the `files` volume, not in the database: back it up
too. Or mount it into the backup service (`- files:/files:ro` under `backup`'s `volumes`): each
dump then gets a copy of the attachments beside it, in a directory of the same name ending in
`.files`, where files the previous copy already has are hard links. With attachments in S3, back
up the bucket.

## Restoring

Restore into an emptied database, never over the live one, then start a new sync epoch so devices
push back what the dump lacks. The steps, and what devices can and can't bring back:
[deploy/README.md, "Restoring a backup"](https://github.com/Ensydo/Ensydo/blob/main/deploy/README.md#restoring-a-backup).
