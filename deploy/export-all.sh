#!/bin/sh
# The whole server, for moving it to another host (app.ensydo.com to Scaleway, chrschorn/ensydo-infra
# `move`): in the backup image as `ensydo-export-all` (Dockerfile, target `backup`), run there by a
# forced SSH command, so it writes a tar to stdout:
#
#   dump.sql.gz  the database: pg_dump --no-owner --no-privileges, plain SQL (restores into an
#                older PostgreSQL with a newer psql, e.g. 18 into Scaleway's 17), everything,
#                sessions and sync epoch too, so devices carry on as they are
#   counts       rows per table, from the same snapshot as the dump, to check the restore
#   files/       the attachments (<space>/<file>, from /files, without uploads in progress)
#   ok           last: the export is complete
#
# Complete only when the command exits 0 and `ok` came last: tar carries on past a file it can't
# read and fails only at the end, after `ok`. Stop the server first for a final copy: what it
# writes during the export may be missing.
# The database: PGHOST, PGUSER, PGPASSWORD and PGDATABASE (as for ensydo-backup).
set -eu -o pipefail
# Reads only, whatever the role may do.
export PGOPTIONS='-c default_transaction_read_only=on'
files=${ENSYDO_BACKUP_FILES:-/files}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# One snapshot for the dump and the counts: exported by a session that stays open meanwhile.
mkfifo "$tmp/in"
psql -X -q -At -v ON_ERROR_STOP=1 <"$tmp/in" >"$tmp/snapshot" &
holder=$!
exec 3>"$tmp/in"
echo 'begin isolation level repeatable read read only; select pg_export_snapshot();' >&3
for _ in $(seq 100); do [ -s "$tmp/snapshot" ] && break; sleep 0.1; done
snapshot=$(head -n 1 "$tmp/snapshot")
[ -n "$snapshot" ] || { echo "export-all: no snapshot" >&2; exit 1; }

pg_dump --snapshot="$snapshot" --no-owner --no-privileges | gzip >"$tmp/dump.sql.gz"
# Exact counts (not the statistics), one line per table: <table> <rows>.
psql -X -q -At -v ON_ERROR_STOP=1 >"$tmp/counts" <<SQL
begin isolation level repeatable read read only;
set transaction snapshot '$snapshot';
select format('select %L || '' '' || count(*) from public.%I', tablename, tablename)
  from pg_tables where schemaname = 'public' order by tablename \gexec
commit;
SQL
echo 'commit;' >&3
exec 3>&-
wait "$holder"

: >"$tmp/ok"
# The attachments as files/… (a link, followed by -h), without uploads in progress; ok last.
ln -s "$files" "$tmp/files"
tar -c -h -f - --exclude='*.partial' -C "$tmp" dump.sql.gz counts files ok
