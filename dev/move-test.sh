#!/bin/sh
# Moving a server to another host (deploy/export-all.sh, chrschorn/ensydo-infra `move`), checked
# end to end on throwaway containers: a PostgreSQL 18 database migrated by the app image, with an
# account, a session, a sync epoch and attachments; its export by the backup image; restored the
# way the move restores it, into PostgreSQL 17 (Scaleway's newest) as a role that isn't a
# superuser; then the app starts on it. Every row and every attachment must arrive. CI runs it
# after the self-hosting smoke test (.gitea/workflows/ci.yaml, job `selfhost`); by hand:
#
#   dev/move-test.sh <forge>/<owner>/ensydo:sha-<commit> <forge>/<owner>/ensydo-backup:sha-<commit>
#
# The backup image must have this checkout's deploy/export-all.sh (`docker build --target backup`).
#
# No bind mounts, so it also runs where Docker is a sibling daemon.
set -eu

app_image=${1:?usage: dev/move-test.sh <ensydo image> <ensydo-backup image>}
backup_image=${2:?usage: dev/move-test.sh <ensydo image> <ensydo-backup image>}
dir=$(mktemp -d)
# Named like the smoke test's stack, so dev/sweep-stacks.sh clears what a killed job leaves
# (containers labelled as that project, their anonymous volumes, the network).
name=ensydo-selfhost-$(basename "$dir" | tr -cd 'a-z0-9')-move
net=${name}_default
cleanup() {
  status=$?
  docker rm -f -v "$name-src" "$name-dst" "$name-app" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  rm -rf "$dir"
  [ "$status" = 0 ] || echo "--- move test FAILED"
  exit "$status"
}
trap cleanup EXIT INT TERM

docker network create --internal "$net" >/dev/null
# The source as on the old host (18, its attachments an anonymous volume at /files); the target
# as on Scaleway (17, an admin who makes the database and a plain role that owns what it restores).
docker run -d --name "$name-src" --network "$net" --network-alias src \
  --label "com.docker.compose.project=$name" -v /files \
  -e POSTGRES_USER=ensydo -e POSTGRES_PASSWORD=ensydo -e POSTGRES_DB=ensydo \
  --tmpfs /var/lib/postgresql postgres:18-alpine >/dev/null
docker run -d --name "$name-dst" --network "$net" --network-alias dst \
  --label "com.docker.compose.project=$name" \
  -e POSTGRES_USER=admin -e POSTGRES_PASSWORD=admin -e POSTGRES_DB=postgres \
  --tmpfs /var/lib/postgresql/data postgres:17-alpine >/dev/null
for db in src dst; do
  for _ in $(seq 60); do
    docker exec "$name-$db" pg_isready -q -h 127.0.0.1 2>/dev/null && break
    sleep 1
  done
done
docker exec "$name-dst" psql -X -q -U admin -d postgres -v ON_ERROR_STOP=1 \
  -c "create role ensydo login password 'ensydo'" -c 'create database ensydo' \
  -c 'grant all on database ensydo to ensydo'
docker exec "$name-dst" psql -X -q -U admin -d ensydo -v ON_ERROR_STOP=1 -c 'grant all on schema public to ensydo'
psql() { docker exec -i "$name-$1" psql -X -q -At -v ON_ERROR_STOP=1 -U ensydo -d ensydo; }

echo "--- the source: migrated by the app, with an account, a session and attachments"
docker run --rm --network "$net" -e DATABASE_URL=postgres://ensydo:ensydo@src:5432/ensydo \
  "$app_image" node dist/cli.js migrate >/dev/null
A=00000000-0000-4000-8000-00000000000a
L=00000000-0000-4000-8000-0000000001a0
psql src <<SQL
insert into users (id, email_enc, email_hmac, password_hash, role) values
  ('$A', '\x01aa', '\x01bb', 'hash-a', 'admin');
insert into spaces (id, kind) values ('$A', 'personal'), ('$L', 'list');
insert into space_members (space_id, user_id, role) values ('$A', '$A', 'owner'), ('$L', '$A', 'owner');
insert into records (space_id, id, key_id, seq, ciphertext)
  select '$L', gen_random_uuid(), '$L:1', n, convert_to(md5(n::text), 'utf8') from generate_series(1, 5) n;
update spaces set seq = 5 where id = '$L';
insert into key_blobs (user_id, blob) values ('$A', '{"passphrase": "sealed-a"}');
insert into sessions (token_hash, user_id, expires_at) values ('\x01', '$A', now() + interval '1 day');
insert into files (space_id, id, item_id, size) values
  ('$L', '00000000-0000-4000-8000-00000000f1a0', gen_random_uuid(), 2),
  ('$L', '00000000-0000-4000-8000-00000000f1a1', gen_random_uuid(), 2);
-- As the server makes it on first use: devices must find the same one after the move.
insert into sync_epoch default values;
SQL
epoch=$(echo "select string_agg(t::text, ',') from sync_epoch t" | psql src)
[ -n "$epoch" ] || { echo "the app made no sync epoch"; exit 1; }
docker exec "$name-src" sh -c "
  mkdir -p /files/$L && echo a >/files/$L/00000000-0000-4000-8000-00000000f1a0 &&
  echo b >/files/$L/00000000-0000-4000-8000-00000000f1a1 && echo c >/files/$L/upload.1.2.partial"

# As the backup service runs in the deployment's stack: read-only, /tmp in memory, 256 MB.
export_all() {
  docker run --rm --network "$net" --read-only --tmpfs /tmp -m 256m -e PGHOST=src -e PGUSER=ensydo \
    -e PGPASSWORD=ensydo -e PGDATABASE="$1" --volumes-from "$name-src:ro" --entrypoint ensydo-export-all \
    "$backup_image"
}

echo "--- a failing export says so: no ok, and not exit 0"
if export_all nope >"$dir/failed.tar" 2>/dev/null; then echo "an export from a missing database exited 0"; exit 1; fi
if tar -tf "$dir/failed.tar" 2>/dev/null | grep -qx ok; then echo "a failed export ends with ok"; exit 1; fi
echo "failed export: ok"

echo "--- the export"
export_all ensydo >"$dir/export.tar"
mkdir "$dir/x"
tar -xf "$dir/export.tar" -C "$dir/x"
test -f "$dir/x/ok"
(cd "$dir/x" && find files -type f | sort) >"$dir/files"
printf '%s\n' "files/$L/00000000-0000-4000-8000-00000000f1a0" "files/$L/00000000-0000-4000-8000-00000000f1a1" >"$dir/want"
diff "$dir/want" "$dir/files"
[ "$(cat "$dir/x/files/$L/00000000-0000-4000-8000-00000000f1a1")" = b ]
grep -qx 'records 5' "$dir/x/counts"
grep -qx 'sessions 1' "$dir/x/counts"
echo "export: ok"

echo "--- restored into PostgreSQL 17 as the move does (psql 18, one transaction, a plain role)"
gzip -dc "$dir/x/dump.sql.gz" | docker run --rm -i --network "$net" -e PGPASSWORD=ensydo \
  --entrypoint psql "$backup_image" -X -q -h dst -U ensydo -d ensydo -v ON_ERROR_STOP=1 \
  --single-transaction >/dev/null
# Every table's rows, as the export counted them.
echo "select format('select %L || '' '' || count(*) from public.%I', tablename, tablename)
  from pg_tables where schemaname = 'public' order by tablename \gexec" | psql dst >"$dir/counts"
diff "$dir/x/counts" "$dir/counts"
[ "$(echo "select string_agg(t::text, ',') from sync_epoch t" | psql dst)" = "$epoch" ] ||
  { echo "the sync epoch changed: devices would start over"; exit 1; }
echo "rows and sync epoch: ok"

echo "--- the app on it"
docker run -d --name "$name-app" --network "$net" -e DATABASE_URL=postgres://ensydo:ensydo@dst:5432/ensydo \
  -e ENSYDO_APP_URL=http://localhost -e ENSYDO_FILES_DIR=/tmp/files \
  -e ENSYDO_DATA_KEY="$(head -c 32 /dev/urandom | base64)" "$app_image" >/dev/null
for _ in $(seq 60); do
  health=$(docker exec "$name-dst" wget -qO- "http://$name-app:8080/api/health" 2>/dev/null || true)
  echo "$health" | grep -q '"db":true' && break
  sleep 1
done
echo "$health" | grep -q '"db":true' || { echo "the app didn't come up on the restored database: $health"; docker logs "$name-app" 2>&1 | tail -20; exit 1; }
echo "--- move test passed"
