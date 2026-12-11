# The local e2e build runs only when its sources changed

**`dev/build-cached.sh` is the local e2e webServer's build:** it runs `pnpm build` only when a hash of the build's sources differs from the one stamped into `build/` and `dist/`. The sources are every file git sees in what goes into the build (`dev/build-sources.sh`: apps/web, apps/server, packages/core, packages/client, the lockfile, patches, …) plus the env the build reads. Tests (e2e specs, Playwright configs, unit tests) aren't in the hash, so fixing a spec doesn't rebuild; neither is the commit (a new commit of the same files is the same build). `BUILD_FORCE=1` builds anyway. **Why:** every spec run rebuilt the whole app, also when nothing had changed.

For one long-running e2e server across several runs, point the tests at it with `E2E_BASE_URL`.
