# Deployments

A server runs a released image (see [Releases](#releases)). To run your own server, start from [`compose.example.yaml`](../compose.example.yaml) (its header; the guide is under `apps/site/src/content/docs/docs/self-hosting/`).

## Releases

Images are built **once per commit**: CI (`.github/workflows/ci.yml`, job `image`) builds `ensydo:ci` and tests it as the run's artifact; it pushes no image. Only a release publishes images.

**A release is one run of the Release workflow** (`.github/workflows/release.yml`, its header has the details), on the clock (every 3 h while the repo variable `RELEASE_SCHEDULE` is `on`) or by **Run workflow** (Actions › Release; optionally with a commit of main, and `dry=true` to build and test everything without writing anything). Nobody types a version. Every job checks out the commit it releases, never main's newest (P90QCkU0: a workflow that called scripts its commit didn't have shipped two releases without an APK). The run's jobs, in its graph:

1. `version`: which commit and its version (`packages/release/src/gh-release.ts` `version`): without a commit, main's newest commit since the last release whose own CI runs all passed and that no red nightly holds back ([docs/release-gates.md](../docs/release-gates.md#the-release-run)); none: the run ends there. With a commit: that one, once its CI is green. Its version comes from the conventional commits since the last tag ([docs/release-gates.md](../docs/release-gates.md#versions-and-notes)).
2. `image`, then `e2e`: the server image, built once from the commit, and the whole e2e suite on them in 4 shards. Beside them `site`: `pnpm marketing:shots` on the commit's image, then the website's image built with those pictures. A scene that can't be reached or throws stops the release like a red gate.
3. `tag`: `vX.Y.Z` on the commit, only once everything above is green: a red run leaves no tag and uses up no version.
4. `images`: `ghcr.io/<owner>/<repo>:X.Y.Z` (also `:X.Y` and `:latest`) as the tested image with only `ENSYDO_VERSION=X.Y.Z` added to its config (same layers; `/api/health` and Settings show it), and `-site` as `site` built it. Nothing else is rebuilt.
5. `notes` makes the GitHub release `vX.Y.Z` (Features / Fixes / Performance from the commits, `ensydo-build: <n>` last), then `android`, `cli`, `extension`, `desktop` and `windows` attach their files: the signed APK and App Bundles ([apps/android](../apps/android/README.md)), the Wear OS watch app `ensydo-X.Y.Z-<short>-wear.apk` (signed with the same key; only when the watch's code changed since the newest release that has one, or none has one: `packages/release/src/wear.ts` decides and the job log says why), the agents' CLI `ensydo.mjs`, the browser extensions, the Flatpak and the Windows installer. The extension also goes into the rolling release `extension`, updated in place (new assets uploaded before the old ones are deleted, so its download links never break; the `extension` tag doesn't move), which keeps the previous `.xpi` when Firefox signing fails. `play` puts the App Bundles on Google Play's internal tracks.
6. `latest` makes the release GitHub's latest only once every file is on it.

The APK's release keystore is kept outside the repo (the releases sign with it from the repo's secrets). **Back it up**: an app signed with another key can't update the installed one.

**A partial release** (an attach job red after the tag) is repaired with "Re-run failed jobs" on that run within the artifacts' 3 days; a new run would find nothing to release.

The server serves these files to the apps and download pages (`apps/server/src/releases.ts`): `/api/app/latest` (the phone's newest APK, plus `linux`, `windows` and `wear`: the newest release that has each), and stable links `/api/app/latest.apk`, `/api/app/latest/linux`, `/api/app/latest/windows`, `/api/app/latest/wear` that redirect to the file. The watch APK is never offered as the phone's.

Each step's logic is a command of `packages/release` (TypeScript that Node 24 runs as it is: `node packages/release/src/gh-release.ts <command>`; `version`, `tag`, `release`, `attach`, `wear`, `extension`, `play-upload`, `latest`), with unit tests and coverage floors like the other packages; the workflow only orders them and runs the build tools. `DRY=1` runs a step by hand against the real repo without writing anything (usage at the top of `src/gh-release.ts`).

**Migrations stay compatible with the release before** (expand and contract). A deploy can have no downtime: the new container starts and migrates while the old one still serves, so for a while the previous release's code runs against the new schema (with several instances for longer). So one release only adds: new tables, new columns that are nullable or have a default, indexes built `CONCURRENTLY`. Dropping, renaming, or changing what a column means takes two releases: one whose code stops using it, then a later one that removes it. Starting several instances at once is safe: `migrate` takes an advisory lock (`apps/server/src/db.ts`), one instance migrates and the others wait and find nothing left.

**Migrations:** before moving a server to a release whose `apps/server/migrations/` changed since the version it runs, check them: an additive one that ran in the release's e2e suite can go; one that drops or rewrites data waits for a manual dump first. Pinning a release, after a run released `X.Y.Z`:

```sh
docker buildx imagetools inspect ghcr.io/<owner>/<repo>:0.7.0   # the digest
# then pin `<owner>/<repo>:0.7.0@sha256:…` where the deployment takes its image
```

**Backups** are the deployment's: the image has no pg_dump and the server no backup code. Dump with Postgres's own tools, `pg_dump --format=custom --exclude-table-data=sync_epoch` (the self-hosting docs, "Backups", have the command for `compose.example.yaml`; CI's `dev/selfhost-smoke.sh` runs it), and copy the attachments (`FILES_DIR`) after the dump, so the copy has every file the dump refers to.

### Restoring a backup

Restoring takes the database back in time, while devices remember sync positions (`seq`) from after it. A new **sync epoch** tells them to pull everything again and push what the dump lacks, so changes made since on any device that still has them aren't lost ([architecture](../docs/architecture/sync.md#sync-protocol), "Sync epoch").

1. Stop the server (the `app` service), so nothing writes during the restore.
2. Restore the dump into an **empty** database: empty it first (as its owner: `psql "$DATABASE_URL" -c 'drop schema public cascade; create schema public;'`, or drop and create the database), then `pg_restore --exit-on-error --single-transaction --no-owner -d "$DATABASE_URL" ensydo-….dump`. Never `pg_restore --clean` into the live database: it drops only what's in the dump, so after an upgrade a table a newer migration added keeps its foreign key to `users`, `users` can't be replaced, and the rest goes back to the dump around it (a mixed database the server won't start on, or runs on wrongly). With `--single-transaction` an error leaves the database empty rather than half restored: fix it and run the restore again. Put the attachments copy taken with it back into `FILES_DIR`: e.g. `rsync -a <copy>/ /data/files/` (adds what's missing; files from after the dump stay, unused), owned by the server's user (65532).
3. **Always:** run `node dist/cli.js new-epoch` in the server's container (same `DATABASE_URL`). A dump made with `--exclude-table-data=sync_epoch` (as the docs' command) leaves the epoch out, so a restore from it starts a new one by itself, but a dump without that option keeps it, and then devices go on as if nothing happened: their new writes get `seq`s the server already handed out before, so they miss each other's changes. Running it after one of those does no harm. The server only notices a device that is ahead of the database by itself, and restarts just that one (docs/architecture.md, "Sync epoch").
4. Start the server, then open the app on each device that was used since the dump (or let it sync): each pulls everything once and pushes what the server lacks. Clients from before the sync epoch existed don't recover: log them out and in again, which loses their unsynced changes.

What devices bring back by themselves: records (tasks, lists, settings, key records) from any device that still has them; tasks deleted for good or moved and lists deleted for good, from the 40-day log of any device that synced them (devices from v0.423.0 on; at least one has to open the app; [architecture](../docs/architecture/sync.md#sync-protocol), "Sync epoch"); attachments added since, from a device that still has a copy (the app keeps its uploads and the files it opened, until its storage quota gets tight; v0.424.0 on, not the CLI; architecture, "Attachments"); push and wake subscriptions and the public key for sharing, on the next start.

**What lives only on the server goes back to the dump's state for good**, so redo it by hand:

- **Shares and members.** Members added since are gone (a list created and shared since comes back with only its owner; the others drop it from their devices): invite them again. A member removed or who left since is a member again: they can pull the list (but not read what's under the key rotated at the removal) and push under the old key, so remove them again (which rotates once more). Pending invitations, roles and owner hand-overs go back too. A new key version sent since that a member hadn't taken in yet is gone: that member sees what's under it as unreadable until the owner rotates again or re-invites them.
- **Passphrase, password and recovery key changes** (the key blob, its `rev`, `password_hash`): the old ones work again and the new ones don't. Change them again (Settings → Sign-in & unlock). Backups made since need the recovery key of their day anyway (architecture, "Keys").
- **Accounts, agents, sessions, passkeys and linked logins created since** are gone. Devices logged in since land on the login screen (their local data, unsynced edits too, stays for the next login of the same account); log in, pair agents (`ensydo login --agent`) and register passkeys again. An account made since has to sign up anew, and gets a new user ID: its data comes back only from a backup file (Settings → Backup, restore into a new account; architecture, "Backups"). Account settings changed since (email, reminder emails, language, telemetry, email verification) go back too.
- **Reminders scheduled on the server** go back to the dump's schedule until a device syncs: each uploads its schedule again after starting over in the new epoch (gP07sTwa). Reminders that fired since and are still unsent in the dump fire again only if the restore is less than an hour after them.
- **Text edited on two devices** that both hadn't synced it before the restore: there's no synced base after a restart, so the newer edit of a field wins instead of a three-way merge.
- **Attachments no device has a copy of** stay unreachable (404) when they're missing from `FILES_DIR`: restore the attachments copy taken with the dump (step 2).

The drill is `apps/server/test/sync-engine.test.ts` ("a database restored from a dump").

### Moving to another host

Unlike a restore, a move keeps everything as it is: same rows, same sync epoch, same sessions, so devices carry on without noticing. Stop the server, dump the whole database with the epoch (`pg_dump --no-owner --no-privileges`, plain SQL) and copy the attachments; restore with a psql at least as new as the dump's pg_dump (18's dump starts with `\restrict`) into an empty database, as the role that should own the tables: `psql -X -v ON_ERROR_STOP=1 --single-transaction "$DATABASE_URL" < dump.sql`, and compare row counts per table before starting the server on the new host. Attachments go into `FILES_DIR` or, with S3, into the bucket under the same keys (`<space>/<file>`).
