# Renovate updates the Docker images and the actions

`renovate.json`: Renovate pins and bumps the Docker images (Dockerfiles, `deploy/` and `dev/`
compose files, the workflows' job and service images) and the workflows' actions (pinned to a full
commit SHA) once a week, and merges a bump itself once
the PR's CI run is green. Majors and the Playwright image (it must match
`@playwright/test`) are left alone; npm stays manual, with the `pnpm audit` gate
([CI checks production dependencies for CVEs](ci-checks-production-dependencies-for-cves.md)).

**Why:** unpinned base images that nothing updates let their CVEs go unnoticed; npm PRs would
conflict all the time with a busy main and churn pnpm's lockfile. Pinned actions that nothing
updates miss their security fixes. `platformAutomerge` is on: main's ruleset takes changes only
through the merge queue, so Renovate can't merge itself; GitHub's auto-merge queues the PR once its
checks pass.
