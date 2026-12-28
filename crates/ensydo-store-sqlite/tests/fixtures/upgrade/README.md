# Stores written by older releases (zrVb0iBW)

`../../upgrade.rs` opens each `<tag>.db` with today's code and compares it with `<tag>.fixture.json`.

- `<tag>.db`: a store file written by that release's own `SqliteStore`, core and kernel, with
  records synced once (clean) and records changed or made afterwards (dirty), a deletion for good
  still waiting to be sent, meta values and a calendar's cached file.
- `<tag>.fixture.json`: the records, meta values and calendars as that release read them back.

The data is made up and the keys are throwaway test keys written in the source. Don't regenerate a
file with newer code: it stands for what is on users' devices.

## Adding a release

The writer is `write_upgrade_fixture.rs.txt`. In a worktree of the tag:

1. Copy it to `crates/ensydo-store-sqlite/tests/write_upgrade_fixture.rs`.
2. In that crate's `Cargo.toml`, add to `[dev-dependencies]` what's missing of: `ensydo-core`
   with the features `screens` and `tzdb`, `ensydo-types`, `indexmap.workspace = true`.
3. Run it, with `--cfg newer` for every tag after v0.700.0:

       RUSTFLAGS="--cfg newer" FIXTURE_OUT=<dir> FIXTURE_TAG=<tag> \
         CARGO_TARGET_DIR=<a target directory of the tag's own> \
         cargo test -p ensydo-store-sqlite --test write_upgrade_fixture

   Don't share the target directory between worktrees without `cargo clean -p` of the workspace's
   crates: they have the same names, versions and paths, so cargo takes another tag's build as
   fresh.

4. Copy `<tag>.db` and `<tag>.fixture.json` here and add the tag to `TAGS` in `upgrade.rs`.

A later release may need the writer's `cfg` branches extended where its API has changed.

v0.700.0's core has no events for making lists, comments or checklists or for deleting for good:
the writer uses that release's kernel functions there.
