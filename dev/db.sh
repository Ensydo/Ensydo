#!/bin/sh
# Starts the dev Postgres container (ensydo-pg on 127.0.0.1:55432) if it isn't running.
# Its data lives in the named volume ensydo-pg-data and the container restarts with the Docker
# daemon. `pnpm dev` uses ensydo_dev; tests use ensydo_test/ensydo_e2e.
set -e
if ! docker ps --format '{{.Names}}' | grep -qx ensydo-pg; then
  if docker ps -a --format '{{.Names}}' | grep -qx ensydo-pg; then
    docker start ensydo-pg >/dev/null
  else
    docker run -d --name ensydo-pg --restart unless-stopped \
      -e POSTGRES_USER=ensydo -e POSTGRES_PASSWORD=ensydo -e POSTGRES_DB=ensydo \
      -v ensydo-pg-data:/var/lib/postgresql -p 127.0.0.1:55432:5432 ghcr.io/ensydo/mirror/docker.io/library/postgres:18-alpine@sha256:77f585114c32fbca283dc835b0596f4e52b51b4c6662d7810b2f4084f60a1873 >/dev/null
  fi
fi
until docker exec ensydo-pg pg_isready -U ensydo -h 127.0.0.1 -q; do sleep 0.5; done
docker exec ensydo-pg psql -U ensydo -tAc "select 1 from pg_database where datname = 'ensydo_dev'" | grep -q 1 ||
  docker exec ensydo-pg createdb -U ensydo ensydo_dev
