-- Two-step sign-in (TOTP, task nLGOWYoo) for password logins, and one-time codes for email
-- addresses. Additive only.

-- One authenticator per account. `confirmed_at` null: being set up (the code wasn't typed yet),
-- it doesn't ask at login. `last_step`: the newest 30 s step a code was used for, so one code
-- can't be used twice.
create table totp_factors (
  user_id uuid primary key references users (id) on delete cascade,
  secret bytea not null,
  confirmed_at timestamptz,
  last_step bigint not null default 0,
  created_at timestamptz not null default now()
);

-- Single-use backup codes for a lost phone (only their hashes).
create table totp_backup_codes (
  user_id uuid not null references users (id) on delete cascade,
  code_hash bytea not null,
  primary key (user_id, code_hash)
);

-- A password that was right, waiting for the code: the login's second step.
create table totp_challenges (
  token_hash bytea primary key,
  user_id uuid not null references users (id) on delete cascade,
  attempts int not null default 0,
  expires_at timestamptz not null
);
create index totp_challenges_user on totp_challenges (user_id);

-- One-time codes that prove an address (nLGOWYoo): sign-up before the account exists, an email
-- change, a single sign-on account switching to a password. Only the code's hash; a few tries.
create table email_codes (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('signup', 'change', 'adopt')),
  email text not null,
  -- The account asking (change, adopt); null for sign-up
  user_id uuid references users (id) on delete cascade,
  code_hash bytea not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index email_codes_email on email_codes (email, purpose);
