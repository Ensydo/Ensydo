# Databases written by older releases (zrVb0iBW)

`../../storage-upgrade.test.ts` rebuilds each `<tag>.fixture.json` as an IndexedDB and opens it with
today's code.

Each file holds:

- `database`: the database as that release's own web storage, sealing and sync engine left it
  (version, stores, indexes, raw rows), with records synced once (clean) and records changed or made
  afterwards (dirty), a deletion for good waiting to be sent, and waiting files and drafts;
- `read`: what that release read back from it;
- `server`: the fake sync server as that release's last sync left it.

The data is made up and the keys are throwaway test keys written in the source. Don't regenerate a
file with newer code: it stands for what is on users' devices.

## Adding a release

The writer is `write_upgrade_fixture.ts.txt`. In a worktree of the tag:

1. `pnpm install --frozen-lockfile`, and from v0.719.0 on build the kernel's WASM
   (`crates/ensydo-wasm/shim/build.sh --app`, see that tag's `docs/development.md`).
2. Copy the writer to `apps/web/src/lib/write-upgrade-fixture.test.ts`. For v0.700.0 it imports
   `@ensydo/core` and `@ensydo/core/fake-server` instead of `@ensydo/kernel` and
   `@ensydo/test-support/fake-server`.
3. In `apps/web`:

       pnpm exec svelte-kit sync
       FIXTURE_OUT=<dir> FIXTURE_TAG=<tag> \
         pnpm exec vitest run --project node src/lib/write-upgrade-fixture.test.ts

4. Copy `<tag>.fixture.json` here, run `pnpm exec prettier --write` on it and add the tag to `TAGS`
   in `storage-upgrade.test.ts`.
