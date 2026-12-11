# CI checks production dependencies for CVEs

Every CI run ends with `pnpm audit --prod --audit-level high`, and the web and desktop apps are audited whole (`--filter @ensydo/web --filter @ensydo/desktop`, dev dependencies too): a high or critical advisory turns the push red, and a release waits until it's upgraded or waived (GHSA ID in `auditConfig.ignoreGhsas`, `pnpm-workspace.yaml`, with the reason; see [development](../development.md#dependency-cves)).

**Why:** the server's dependencies are bundled into `dist/main.js` and the distroless image has no package database, so image scanners (Trivy) can't see them. Moderate and low advisories don't fail the run: they would block releases for issues that rarely reach us; `pnpm audit` still lists them. Other packages' dev tools aren't checked because they never ship and some have no fix.
