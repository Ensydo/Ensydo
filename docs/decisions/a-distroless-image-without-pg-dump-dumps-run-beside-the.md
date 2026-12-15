# A distroless image without pg_dump; dumps run beside the server

> **Superseded in part** by [Self-hosters dump the database themselves](2026-12-12-self-hosters-dump-the-database-themselves.md): the backup image and its dumps before every start.
> **Superseded in part** by [The app image runs the Rust server](2026-12-15-the-app-image-runs-the-rust-server.md): no Node in the image; commands and the health check are `/ensydo-server …`.

- **The image is distroless:** `gcr.io/distroless/static-debian13:nonroot` with Node, its musl libraries and the server copied in from `node:24-alpine`. No shell, no package manager, no npm (the CVEs a Trivy scan found in the `node:alpine` image were all in its npm), no `wget` (the health check is `node -e fetch(...)`). Runs as nonroot (65532), not node (1000). Commands still work through `node`: `docker exec -i <container> node dist/cli.js …`.
  **Why:** less to attack and to patch; uid 1000 is usually the first user on the host.
- **The base images are pinned by digest,** and Renovate keeps them current ([Renovate updates the Docker images only](renovate-updates-the-docker-images-only.md)).
- **No pg_dump in the image, and no backup code in the server.** Dumps run in the separate `backup` image (the Dockerfile's `backup` target: `postgres:18-alpine` with `deploy/backup.sh`) beside the server: one when it starts, which the server waits for (`depends_on: service_healthy`), so a new version migrates only after a dump, then one every day. Details and restores in `deploy/README.md`.
  **Why:** the server needs no child processes and the backup tool follows the database's image. Dumping before every start instead of only before migrations costs a few seconds per deploy and needs no knowledge of migrations outside the server.
- **Stacks run the server hardened:** `read_only`, a tmpfs `/tmp`, `cap_drop: ALL`, `no-new-privileges` (`compose.example.yaml`).
