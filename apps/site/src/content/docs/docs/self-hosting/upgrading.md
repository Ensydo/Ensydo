---
title: Upgrading
description: Moving to a new version.
---

```sh
git pull
docker compose -f compose.example.yaml up -d --build
```

The app migrates its database when it starts. Migrations only go forward: take a dump before you
upgrade ([Backups](/docs/self-hosting/backups/)). Apps load the new web app on their next start; the Android
app offers its update in the account menu.

**The server in Rust:** from this release the image runs the server written in Rust, on the same
database and settings. Building it compiles Rust, which takes much more memory and time than
before: on a small server, build on another machine. Its commands are `/ensydo-server <command>` instead of
`node dist/cli.js <command>` (e.g. `docker compose -f compose.example.yaml exec app /ensydo-server invite you@example.com`).

Read the [changelog](/docs/changelog/) before you upgrade: until
1.0, a release marked **BREAKING** may need the apps updated on every device.

**The backup service is gone** (`compose.example.yaml` used to run an `ensydo-backup` container
that dumped the database): copy the dumps you want to keep out of it first
(`docker compose -f compose.example.yaml cp backup:/backups .`), then upgrade with
`docker compose -f compose.example.yaml up -d --build --remove-orphans`, set up your own dumps
([Backups](/docs/self-hosting/backups/)) and remove the old volume (`docker volume ls`, the one
ending in `_backups`).

**The data key** (the release that brings it is marked BREAKING in the changelog): from then on the
server needs `ENSYDO_DATA_KEY` and doesn't start without it. Before you upgrade, make one with
`openssl rand -base64 32`, put it in your `.env` and in your password manager (and a second copy
offline). At its first start the new version seals the addresses and logins already there with it.
With another key the server refuses to start, and without the key nobody can sign in any more. To
change it later, follow [Changing the data key](/docs/self-hosting/data-key/).

**Several app containers:** set `ENSYDO_MIGRATE_ON_START=false` and run
`docker compose run --rm app /ensydo-server migrate` as a deploy step. They also need
attachments in an S3 bucket.
