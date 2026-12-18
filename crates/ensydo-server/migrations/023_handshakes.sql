-- Short-lived state of handshakes that span several requests, in the database instead of one
-- server process's memory, so each request may reach another instance (task ZoUh2c3Z):
--   passkey: a WebAuthn ceremony's challenge, by flow ID (5 minutes; user_id for registration)
--   link:    adding a device, by link ID (10 minutes; data: the sealed master key, once posted)
--   pairing: an agent's pairing code, by the SHA-256 of its `auth` (10 minutes; agent_id, and
--            data: the agent's master key sealed under the code's key)
-- Nothing in here opens without what only the clients hold. Rows go when used or expired.
create table handshakes (
  kind text not null,
  id text not null,
  user_id uuid references users (id) on delete cascade,
  agent_id uuid references users (id) on delete cascade,
  data jsonb,
  expires_at timestamptz not null,
  primary key (kind, id)
);
create index handshakes_user on handshakes (user_id);
create index handshakes_agent on handshakes (agent_id);
