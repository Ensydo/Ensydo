#!/bin/sh
# Starts the dev Postgres container (ensydo-pg on 127.0.0.1:55432) if it isn't running.
# The `ensydo` database holds the data of the deployed dev instance (deploy/): it lives in
# the named volume ensydo-pg-data and the container restarts with the Docker daemon. Never drop it.
# `pnpm dev` uses ensydo_dev; tests use ensydo_test/ensydo_e2e.
set -e
if ! docker ps --format '{{.Names}}' | grep -qx ensydo-pg; then
  if docker ps -a --format '{{.Names}}' | grep -qx ensydo-pg; then
    docker start ensydo-pg >/dev/null
  else
    docker run -d --name ensydo-pg --restart unless-stopped \
      -e POSTGRES_USER=ensydo -e POSTGRES_PASSWORD=ensydo -e POSTGRES_DB=ensydo \
      -v ensydo-pg-data:/var/lib/postgresql -p 127.0.0.1:55432:5432 postgres:18-alpine >/dev/null
  fi
fi
until docker exec ensydo-pg pg_isready -U ensydo -h 127.0.0.1 -q; do sleep 0.5; done
# The deployed app reaches the database over the `ensydo` network.
docker network inspect ensydo >/dev/null 2>&1 || docker network create ensydo >/dev/null
docker inspect -f '{{json .NetworkSettings.Networks}}' ensydo-pg | grep -q '"ensydo"' ||
  docker network connect ensydo ensydo-pg
docker exec ensydo-pg psql -U ensydo -tAc "select 1 from pg_database where datname = 'ensydo_dev'" | grep -q 1 ||
  docker exec ensydo-pg createdb -U ensydo ensydo_dev
