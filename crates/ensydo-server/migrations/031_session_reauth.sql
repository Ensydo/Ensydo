-- Re-authentication for sign-in changes (task syR96ftc, docs/decisions.md 2026-11-01): when the
-- session last proved its user (a password, passkey or OIDC sign-in, or a re-check). Adding a
-- passkey, linking a login and replacing the key blob need it within the last 10 minutes.
-- Existing sessions keep working with null (they're asked once before such a change). Additive.
alter table sessions add column authed_at timestamptz;
