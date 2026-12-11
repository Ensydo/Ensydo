# Renovate updates the Docker images only

`renovate.json`: Renovate pins and bumps the Docker images (Dockerfiles, `deploy/` and `dev/`
compose files, the workflows' job and service images) once a week, and merges a bump itself once
the PR's CI run is green (`ci.yaml` runs `check` on pull requests; `image` and the
commit-message step only on pushes). Majors, the Playwright image (it must match
`@playwright/test`) and the actions are left alone; npm stays manual, with the `pnpm audit` gate
([CI checks production dependencies for CVEs](ci-checks-production-dependencies-for-cves.md)).

**Why:** unpinned base images that nothing updates let their CVEs go unnoticed; npm PRs would
conflict all the time with a busy main and churn pnpm's lockfile. `platformAutomerge` is off
because the forge's "merge when checks succeed" merges at once on a branch without required
checks.
