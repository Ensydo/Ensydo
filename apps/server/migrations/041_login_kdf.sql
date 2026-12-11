-- Password accounts get their own Argon2id parameters for the login keys (VlX9EYBc step 2): the
-- client derives authKey and wrapKey from the password with them, asked for before login
-- (POST /api/auth/password/params). Null: 3 passes and 64 MiB (core LOGIN_KDF), what every
-- account had before. New accounts and accounts that move at their next login store theirs
-- (core DEFAULT_KDF: 256 MiB, or a device's fallback). Additive only.
alter table users add column login_kdf jsonb;
