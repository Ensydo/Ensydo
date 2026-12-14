# Ported test files

Core test files that pass in full on the Rust kernel: `pass-share.ts` fails when one doesn't (as
it does for any counted test that fails on Rust). Add a file with each new test file of the
kernel's (`run.sh <file>`).

One empty file per test file, named after its path under `packages/core/src` with `/` as `__` and
`.ported` added: `repo/habits.test.ts` is `repo__habits.test.ts.ported` (not `.ts`, which tools
would take for a test or source file; `marked` in `plugin.ts` reads them). A file each, so pull requests that port different
modules don't touch the same lines.
