-- Pending shares (tasks ByFAQnn3, qsRHlgMM): a list invitation for an email address that has no
-- account with a confirmed email and a key yet. The inviter's device seals the list key once the
-- invitee has both (the server never could: docs/architecture.md, "Pending shares"). `via`:
-- `email` emailed the invitee a sign-up link (open sign-up), `admin` asked the instance's admins
-- to invite them (invite-only). Additive: a new table only.
create table pending_shares (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces on delete cascade,
  from_user uuid not null references users on delete cascade,
  -- Lower-cased
  email text not null,
  via text not null check (via in ('email', 'admin')),
  -- SHA-256 of the sign-up link's token (`email` only; null once used up)
  token_hash bytea unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create unique index pending_shares_one on pending_shares (space_id, email);
create index pending_shares_email on pending_shares (email);
create index pending_shares_from on pending_shares (from_user);
