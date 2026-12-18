-- Attachments (2026-10-14, docs/architecture.md "Attachments"): encrypted files in FILES_DIR,
-- one row per file. The server knows a file's list, the item it belongs to (a record ID, already
-- visible) and its size, nothing about its content. A file whose item is gone (purged, or never
-- pushed) is deleted by a cleanup job. Additive.
create table files (
  space_id uuid not null references spaces on delete cascade,
  id uuid not null,
  item_id uuid not null,
  -- Counted against this user's quota
  created_by uuid references users on delete set null,
  size bigint not null,
  created_at timestamptz not null default now(),
  primary key (space_id, id)
);
create index files_created_by on files (created_by);
