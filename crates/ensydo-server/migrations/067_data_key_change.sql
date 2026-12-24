-- Changing the data key (AB0C5wFm). Additive; the release before ignores all of it.
--
-- data_key_check keeps a row per key the database has had. The key in use has `retired_check` null.
-- A key that was changed for another one has its check value there and an empty `check_value`, so
-- a server started with it (the release before too) refuses instead of writing rows under it.
alter table data_key_check
  add column retired_check bytea,
  add column retired_at timestamptz;

-- The lookup subkeys of the keys used before, oldest first, sealed with the key in use: values
-- that can't be computed again (two-step backup codes, the trial's address hashes) were hashed
-- once more at each change, and checking one needs the subkeys it went through. A key that was
-- used twice has two rows.
create table data_key_lookups (
  seq integer primary key,
  key_id smallint not null,
  lookup_enc bytea not null
);
