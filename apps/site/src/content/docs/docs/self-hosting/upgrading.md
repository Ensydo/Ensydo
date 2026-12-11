---
title: Upgrading
description: Moving to a new version.
---

```sh
git pull
docker compose -f compose.example.yaml up -d --build
```

The app migrates its database when it starts. Migrations only go forward; with
`compose.example.yaml` the backup service dumps the database before the new version starts
([Backups](/docs/self-hosting/backups/)). Apps load the new web app on their next start; the Android
app updates itself.

Read the [changelog](/docs/changelog/) before you upgrade: until
1.0, a release marked **BREAKING** may need the apps updated on every device.

**The data key** (the release that brings it is marked BREAKING in the changelog): from then on the
server needs `ENSYDO_DATA_KEY` and doesn't start without it. Before you upgrade, make one with
`openssl rand -base64 32`, put it in your `.env` and in your password manager (and a second copy
offline). At its first start the new version seals the addresses and logins already there with it.
Never change it afterwards: with another key the server refuses to start, and without the key
nobody can sign in any more.

**Several app containers:** set `ENSYDO_MIGRATE_ON_START=false` and run
`docker compose run --rm app node dist/cli.js migrate` as a deploy step. They also need
attachments in an S3 bucket.
