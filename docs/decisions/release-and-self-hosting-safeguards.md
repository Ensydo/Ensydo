# Release and self-hosting safeguards

- **CI audits `@ensydo/web` and `@ensydo/desktop` without `--prod`.** **Why:** their builds ship
  devDependencies (svelte, kit, bits-ui in the bundle; electron in the desktop app), which
  `--prod` skips. Their dev-only tools get GHSA waivers when needed.
- **Workflows use the v3 artifact actions:** a test (`packages/release` `repo-files.test.ts`)
  fails on a v4 artifact action in any workflow. **Why:** Gitea refuses v4, so a red gate would
  keep no traces.
- **Restores go into an emptied database** (`drop schema public cascade`, then `pg_restore
--exit-on-error --single-transaction`; `deploy/README.md`). **Why:** `pg_restore --clean` drops
  only what the dump has; after an upgrade, a newer table's foreign key keeps `users` from being
  replaced while the rest goes back.
- **compose.example.yaml publishes 8080 on 127.0.0.1 only.** **Why:** Docker's published ports
  pass host firewalls, so on a VPS anyone could sign up first and become the instance admin, over
  plain HTTP. The first-admin race remains for whoever opens the port anyway.
