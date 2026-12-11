-- One-time codes that hand a new session to the Android app or the browser extension (login
-- redirect, then POST /api/auth/app-token), in the database instead of one server process's
-- memory, so the exchange may reach another instance (task ZoUh2c3Z). Stored as the SHA-256 of
-- the code; the session token is sealed with a key derived from the code, so a dump alone
-- reveals neither. A code lives 2 minutes and is used once.
create table app_codes (
  code_hash bytea primary key,
  token_sealed bytea not null,
  challenge text not null,
  expires_at timestamptz not null
);
