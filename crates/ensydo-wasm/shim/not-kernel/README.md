# Test files that aren't the kernel's

Core test files the shim doesn't run and its pass share doesn't count: their subject stays TS
(`SHELL` in `plugin.ts`: the shell's part, or the tests' stand-ins), or they only write fixtures.

One empty file per test file, named after its path under `packages/core/src` with `/` as `__` and
`.not-kernel` added: `sync/storage.test.ts` is `sync__storage.test.ts.not-kernel`. A file each, so
pull requests that add different ones don't touch the same lines (as `../ported/`).
