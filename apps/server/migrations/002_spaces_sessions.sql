-- v0.1: records belong to spaces, sessions can hold a key for session-bound unlock,
-- key blobs can be updated. See docs/architecture.md.
--
-- Drops all v0.0 data (records and key blobs): while in v0, data loss on format changes is
-- accepted (see docs/decisions.md). Users and sessions stay, so everyone sets up again.

-- Sessions: an ID to list and revoke them by, the device's user agent, when they were last
-- used, and the session-bound local key (encrypted with a key derived from the session token,
-- which the server only stores hashed).
alter table sessions
  add column id uuid not null default gen_random_uuid() unique,
  add column user_agent text,
  add column last_seen_at timestamptz not null default now(),
  add column local_key bytea;

-- Key blobs: rev counts updates, so two devices can't overwrite each other's change.
delete from key_blobs;
alter table key_blobs add column rev integer not null default 1;

-- A space is what records belong to and what gets shared: each user's personal space (its ID
-- is the user ID) and one per list.
create table spaces (
  id uuid primary key,
  kind text not null check (kind in ('personal', 'list')),
  created_at timestamptz not null default now()
);

create table space_members (
  space_id uuid not null references spaces on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (space_id, user_id)
);
create index space_members_user_id on space_members (user_id);

insert into spaces (id, kind) select id, 'personal' from users;
insert into space_members (space_id, user_id, role) select id, id, 'owner' from users;

drop table records;

-- Writes lock the space's row first, so within one space, seq order equals commit order and a
-- per-space pull cursor never skips a record.
create table records (
  space_id uuid not null references spaces on delete cascade,
  id uuid not null,
  key_id text not null,
  seq bigint not null,
  ciphertext bytea not null,
  updated_at timestamptz not null default now(),
  primary key (space_id, id)
);
create index records_space_seq on records (space_id, seq);
