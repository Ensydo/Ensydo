-- Passkeys for todo's own domain (WebAuthn), 2026-10-20, docs/architecture.md "Passkeys": each
-- one signs in, and if its authenticator has the PRF extension, also unlocks: `wrapped_key` is
-- the master key, encrypted on the client with a key from the passkey's PRF output, which the
-- server never sees. Additive only.
create table passkeys (
  -- The credential ID, base64url
  id text primary key,
  user_id uuid not null references users on delete cascade,
  public_key bytea not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  -- Which kind of authenticator (e.g. Google Password Manager), for the list in Settings
  aaguid uuid,
  backed_up boolean not null default false,
  -- { nonce, ciphertext }, base64; null: this passkey only signs in
  wrapped_key jsonb,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index passkeys_user_id on passkeys (user_id);
