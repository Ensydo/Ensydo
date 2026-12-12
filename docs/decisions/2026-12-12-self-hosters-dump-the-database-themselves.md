# 2026-12-12: Self-hosters dump the database themselves; no backup image

The backup image (`ensydo-backup`, the Dockerfile's `backup` target with `deploy/backup.sh` and `deploy/export-all.sh`) is gone. `compose.example.yaml` is the app and Postgres; the self-hosting docs ("Backups") give a `pg_dump` command and a copy of the `files` volume to run from cron, and CI's self-hosting check runs that dump. Supersedes the backup parts of [A distroless image without pg_dump](a-distroless-image-without-pg-dump-dumps-run-beside-the.md) and [One prefix for our variables](one-prefix-for-our-variables-trusted-proxies-a-simpler-self.md).

- **Why:** our own server never used it (its database backups are the hosting provider's managed ones), so it was a second image to build, test, release and keep patched for self-hosters alone, and self-hosted apps rarely ship automatic dumps: people back up Postgres with the tools they already use for everything else.
- **What's lost:** the dump before every start (a new version migrated only after one) and the daily dumps with pruning. The docs say to dump before upgrading.
- **The move export goes too** (`ensydo-export-all` and its CI test): the one move it was made for is done. A move is a plain `pg_dump` plus the attachments (deploy/README.md, "Moving to another host").
- **Still true:** no pg_dump in the server's image and no backup code in the server.
