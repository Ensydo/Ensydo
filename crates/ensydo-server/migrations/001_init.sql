create table users (
  id uuid primary key default gen_random_uuid(),
  oidc_issuer text not null,
  oidc_sub text not null,
  email text,
  created_at timestamptz not null default now(),
  unique (oidc_issuer, oidc_sub)
);

create table sessions (
  token_hash bytea primary key,
  user_id uuid not null references users on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user_id on sessions (user_id);

create table key_blobs (
  user_id uuid primary key references users on delete cascade,
  blob jsonb not null,
  updated_at timestamptz not null default now()
);

-- One sequence for all records. Writes lock the user's row first, so within one user,
-- seq order equals commit order and a pull cursor never skips a record.
create sequence record_seq;

create table records (
  user_id uuid not null references users on delete cascade,
  id uuid not null,
  key_id text not null,
  seq bigint not null,
  ciphertext bytea not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index records_user_seq on records (user_id, seq);
