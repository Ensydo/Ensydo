-- Shared lists (v0.6, docs/architecture.md "Sharing"). Each user's public key (X25519, derived
-- on the client from the master key) for receiving list keys, and list keys on their way to
-- another user: invitations, and new key versions after a member was removed. The server only
-- sees who shares which space with whom; the keys are encrypted for the recipient.
create table user_keys (
  user_id uuid primary key references users on delete cascade,
  public_key text not null,
  created_at timestamptz not null default now()
);

create table space_shares (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces on delete cascade,
  from_user uuid not null references users on delete cascade,
  to_user uuid not null references users on delete cascade,
  kind text not null check (kind in ('invite', 'key')),
  sealed text not null,
  created_at timestamptz not null default now()
);
create index space_shares_to_user on space_shares (to_user);
create unique index space_shares_one_invite on space_shares (space_id, to_user) where kind = 'invite';
