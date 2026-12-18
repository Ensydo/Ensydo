-- Password reset by email: one-time links, stored as the SHA-256 of their token (the link holds
-- the token itself). A link expires after an hour and ends with its use or the next password
-- change. See docs/architecture.md.
create table password_resets (
  token_hash bytea primary key,
  user_id uuid not null references users (id) on delete cascade,
  expires_at timestamptz not null
);
create index password_resets_user on password_resets (user_id);
