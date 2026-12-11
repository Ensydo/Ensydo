#!/bin/sh
# Database dumps for Ensydo: the entrypoint of the backup image (Dockerfile, target `backup`; the
# server's image has no pg_dump). pg_dump's custom format without the sync epoch's data, so a
# restored dump starts a new epoch by itself (deploy/README.md, "Restoring a backup").
#
#   ensydo-backup        Dumps once when it starts (ensydo-YYYYMMDD-HHMMSS-before-start.dump, the
#                      newest 10 kept), tried for ENSYDO_BACKUP_START_TRIES (default 30) times 10 s
#                      apart (the database or the network may not be up yet), and exits if that
#                      keeps failing. The container is healthy from
#                      then on, and the server waits for that (depends_on: service_healthy), so a
#                      new version never migrates without a dump from just before. Then a dump a
#                      day from ENSYDO_BACKUP_HOUR (default 2) in TZ on (ensydo-YYYYMMDD-HHMMSS.dump,
#                      the newest ENSYDO_BACKUP_KEEP, default 30, kept); unhealthy while that fails.
#   ensydo-backup now    One dump by hand (ensydo-…-manual.dump), e.g. before a risky change.
#
# The database: DATABASE_URL (as the server's), or PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
# The dumps go to /backups.
#
# Telemetry: with OTEL_EXPORTER_OTLP_LOGS_ENDPOINT (a full URL) or OTEL_EXPORTER_OTLP_ENDPOINT (a base
# that gets /v1/logs) set (as the server's, with OTEL_EXPORTER_OTLP_HEADERS), every outcome also goes there as one OTLP log record (service OTEL_SERVICE_NAME, default
# ensydo-backup): `backup written`, `backup failed`, `attachments copied`, `attachments backup failed`, with the kind
# (start, daily, manual), duration, size and file count only. Sending never fails a backup.
#
# Attachments: when the server's FILES_DIR is mounted at /files (read-only is enough), each dump
# gets a copy of it right after, as the directory of the same name with .files instead of .dump.
# Files the previous copy already has (same size and time) are hard links to it, so a copy costs
# only what was added since. Taken after the dump, it has every file the dump knows (and maybe a
# few newer ones). Copies go with their dump when it's pruned. A failed copy fails the daily
# backup (tried again in 5 minutes); the one at the start only logs it.
set -eu
# The app's prefix for its own variables (ENV_PREFIX in packages/core).
prefix=ENSYDO_
setting() { printenv "$prefix$1" || echo "$2"; }
hour=$(setting BACKUP_HOUR 2)
keep=$(setting BACKUP_KEEP 30)
start_tries=$(setting BACKUP_START_TRIES 30)
# Paths: settings only for the tests (packages/release/src/backup-sh.test.ts).
dir=$(setting BACKUP_DIR /backups)
files=$(setting BACKUP_FILES /files)
ok=$(setting BACKUP_OK /tmp/backup-ok)

# Sends one log record to the OTLP collector, if there is one: report <severity> <message>
# [<key> <value>]... (values: numbers or plain words; never names or contents). Busybox wget.
report() {
  endpoint=${OTEL_EXPORTER_OTLP_LOGS_ENDPOINT:-}
  if [ -z "$endpoint" ] && [ -n "${OTEL_EXPORTER_OTLP_ENDPOINT:-}" ]; then
    endpoint="${OTEL_EXPORTER_OTLP_ENDPOINT%/}/v1/logs"
  fi
  [ -n "$endpoint" ] || return 0
  severity=$1 message=$2
  shift 2
  case "$severity" in ERROR) number=17 ;; *) number=9 ;; esac
  attrs=''
  while [ $# -ge 2 ]; do
    case "$2" in
      *[!0-9]* | '') value="{\"stringValue\":\"$2\"}" ;;
      *) value="{\"intValue\":\"$2\"}" ;;
    esac
    attrs="$attrs${attrs:+,}{\"key\":\"$1\",\"value\":$value}"
    shift 2
  done
  service=${OTEL_SERVICE_NAME:-ensydo-backup}
  body="{\"resourceLogs\":[{\"resource\":{\"attributes\":[{\"key\":\"service.name\",\"value\":{\"stringValue\":\"$service\"}}]},\"scopeLogs\":[{\"scope\":{\"name\":\"ensydo-backup\"},\"logRecords\":[{\"timeUnixNano\":\"$(date +%s)000000000\",\"severityNumber\":$number,\"severityText\":\"$severity\",\"body\":{\"stringValue\":\"$message\"},\"attributes\":[$attrs]}]}]}]}"
  # OTEL_EXPORTER_OTLP_HEADERS: key=value pairs, comma-separated.
  set -- --header 'Content-Type: application/json'
  old_ifs=$IFS
  IFS=,
  for pair in ${OTEL_EXPORTER_OTLP_HEADERS:-}; do
    [ -n "$pair" ] && set -- "$@" --header "${pair%%=*}: ${pair#*=}"
  done
  IFS=$old_ifs
  wget -q -T 10 -O /dev/null "$@" --post-data "$body" "$endpoint" ||
    echo "$(date +%FT%T%z) telemetry not sent" >&2
}

# The kind of backup a file name suffix stands for (telemetry).
kind() {
  case "$1" in
    -before-start) echo start ;;
    -manual) echo manual ;;
    *) echo daily ;;
  esac
}

# Dumps into a new file whose name ends in $1; written as .partial, renamed when complete.
dump() {
  file="$dir/ensydo-$(date +%Y%m%d-%H%M%S)$1.dump"
  started=$(date +%s)
  if pg_dump --format=custom --no-owner --exclude-table-data=sync_epoch \
    --file="$file.partial" ${DATABASE_URL:+"--dbname=$DATABASE_URL"}; then
    mv "$file.partial" "$file"
    echo "$(date +%FT%T%z) wrote $file"
    report INFO 'backup written' backup.kind "$(kind "$1")" \
      backup.duration_s $(($(date +%s) - started)) backup.bytes "$(wc -c < "$file" | tr -d ' ')"
  else
    rm -f "$file.partial"
    echo "$(date +%FT%T%z) backup failed" >&2
    report ERROR 'backup failed' backup.kind "$(kind "$1")" \
      backup.duration_s $(($(date +%s) - started))
    return 1
  fi
}

# A dump (as `dump`) and the attachments next to it; if the copy fails, the dump goes too, so the
# next try makes both.
backup() {
  dump "$1" || return 1
  copy_files "${file%.dump}.files" || { rm -f "$file"; return 1; }
}

# Copies /files to the directory $1 (through $1.partial), hard-linking what the newest earlier
# copy has. Nothing to do without /files (no attachments, or they're in S3).
copy_files() {
  [ -d "$files" ] || return 0
  rm -rf "$1.partial"
  last=$(ls -d "$dir"/ensydo-*.files 2>/dev/null | sort | tail -n 1)
  # Uploads still being written (*.partial) are left out. 24: files deleted while copying.
  status=0
  rsync --recursive --links --times --exclude='*.partial' ${last:+"--link-dest=$last"} \
    "$files/" "$1.partial/" || status=$?
  if [ "$status" -eq 0 ] || [ "$status" -eq 24 ]; then
    mv "$1.partial" "$1"
    count=$(find "$1" -type f | wc -l | tr -d ' ')
    echo "$(date +%FT%T%z) wrote $1 ($count files)"
    report INFO 'attachments copied' backup.files "$count"
  else
    rm -rf "$1.partial"
    echo "$(date +%FT%T%z) attachments backup failed" >&2
    report ERROR 'attachments backup failed' backup.rsync_status "$status"
    return 1
  fi
}

# Deletes all but the newest $2 dumps whose names match the extended regex $1, with their copies
# of the attachments.
prune() {
  ls "$dir" | grep -E "$1" | sort -r | tail -n +$(($2 + 1)) | while read -r name; do
    rm -rf "$dir/$name" "$dir/${name%.dump}.files"
  done
}

case "${1:-}" in
  now)
    backup -manual
    ;;
  '')
    rm -f "$ok"
    # Right after a (re)start the database's host may not answer yet ("Host is unreachable" while
    # the network is attached): exiting at once failed the server's start with it.
    try=1
    until dump -before-start; do
      [ "$try" -lt "$start_tries" ] || exit 1
      try=$((try + 1))
      sleep 10
    done
    # Migrations don't touch attachments: a failed copy doesn't hold the server back.
    copy_files "${file%.dump}.files" || echo 'the server starts anyway' >&2
    touch "$ok"
    # Also the server's own `-before-<migration>` dumps that older backups still have.
    prune '^ensydo-[0-9]{8}-[0-9]{6}-before-.+\.dump$' 10
    while :; do
      # Today's daily dump is missing (only those have no suffix after the time).
      if [ "$(date +%H)" -ge "$hour" ] && ! ls "$dir/ensydo-$(date +%Y%m%d)"-??????.dump >/dev/null 2>&1; then
        if backup ''; then
          touch "$ok"
          prune '^ensydo-[0-9]{8}-[0-9]{6}\.dump$' "$keep"
        else
          rm -f "$ok"
        fi
      fi
      sleep 300
    done
    ;;
  *)
    echo 'usage: ensydo-backup [now]' >&2
    exit 2
    ;;
esac
