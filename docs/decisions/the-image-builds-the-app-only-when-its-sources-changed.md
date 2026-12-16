# The image builds the app only when its sources changed

- **The Dockerfile's build stage copies only the build's sources** (`dev/build-sources.sh`: the
  app's packages without their tests, the lockfile, patches, the package.json files the install
  reads), not `COPY . .`. `packages/release` `build-sources.test.ts` holds its COPY lines and the
  list to each other. **Why:** with the whole repo copied, a change to the docs, a spec or another
  app was a new layer, and the app was built again.
- **The build's VERSION is the newest commit that changed those sources**, not the pushed commit
  (CI's `image`, `dev/build-sources.sh` run on its own); the image's own commit is the build arg
  `COMMIT`, which `/api/version` reports (`ENSYDO_VERSION`). Settings shows the build's commit, as
  `dev/build-cached.sh` does locally. **Why:** with the commit sha in `RUN pnpm build`, no push
  ever took the build from the registry cache, though about a quarter of commits change none of
  the build's sources.
- **Tailwind doesn't see the e2e specs** in the image. **Why:** it scans every file in the build
  for class names, so a spec's text (`fade-out`, `-mx-0`, …) put rules into the app's CSS and a
  spec-only commit changed the build.
- **CI's `site` job runs only when the push changed what the site reads** (the files
  `apps/site/Dockerfile` copies, `ci.yml`). It gates nothing. A push without its earlier commit (a
  new branch, a forced push) runs it.
- **Release artifacts (APK, CLI, extension, Flatpak, Windows) are built every release.** **Why:**
  they carry the release's version (the APK's version code, the extension's signed version, the
  download page's), so reusing one means a release without that file, which is a product decision,
  not a build setting.
