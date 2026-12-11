-- Account API keys (task 2uQpvp2b, docs/decisions.md 2026-11-01): a key that logs in as its
-- person, for scripts. The server keeps only the SHA-256 of the key's `auth`, the person's master
-- key sealed under the key's other half (it can't open it) and the key's name sealed with the
-- master key. Sessions made from a key go with it. Additive only.
create table api_keys (
  id uuid primary key,
  user_id uuid not null references users on delete cascade,
  auth_hash text not null unique,
  sealed jsonb not null,
  name jsonb not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index api_keys_user on api_keys (user_id);
alter table sessions add column api_key_id uuid references api_keys on delete cascade;
create index sessions_api_key on sessions (api_key_id) where api_key_id is not null;
