-- The data key (NtgnrkXe, decision 2026-11-25-data-key): emails, login IDs and two-step secrets
-- sealed with ENSYDO_DATA_KEY (AES-256-GCM, `*_enc`) and found by a keyed hash (HMAC-SHA-256,
-- `*_hmac`), so a dump alone doesn't say who the users are. Every value starts with its key's ID.
--
-- Additive (expand and contract): the plain columns stay and are still written, so the previous
-- release keeps working next to this one and after a rollback. The server fills the new columns
-- of existing rows at start (it needs the key: data-key-backfill.ts); this release's code reads
-- only them. A later release stops writing the plain columns and drops them, after a dump.

-- The key's check value: an HMAC of a constant made with the key, never the key. A start with
-- another key finds a different one here and refuses.
create table data_key_check (
  key_id smallint primary key,
  check_value bytea not null,
  created_at timestamptz not null default now()
);

alter table users add column email_enc bytea;
alter table users add column email_hmac bytea;
alter table users add column oidc_sub_hmac bytea;
create unique index users_issuer_sub_hmac on users (oidc_issuer, oidc_sub_hmac);
create index users_email_hmac on users (email_hmac);

alter table user_identities add column email_enc bytea;
alter table user_identities add column sub_hmac bytea;
create unique index user_identities_issuer_sub_hmac on user_identities (issuer, sub_hmac);

alter table invitations add column email_enc bytea;
alter table invitations add column email_hmac bytea;
create index invitations_email_hmac on invitations (email_hmac);

alter table pending_shares add column email_enc bytea;
alter table pending_shares add column email_hmac bytea;
create unique index pending_shares_one_hmac on pending_shares (space_id, email_hmac);
create index pending_shares_email_hmac on pending_shares (email_hmac);

-- Codes are only looked up by address, never read back: no sealed copy.
alter table email_codes add column email_hmac bytea;
create index email_codes_email_hmac on email_codes (email_hmac, purpose);

alter table feedback_threads add column email_enc bytea;

alter table totp_factors add column secret_enc bytea;

-- trial_emails.email_hash gets the address's HMAC (hex) for new trials; rows from before keep
-- the unkeyed SHA-256, which the server still recognises (a later release turns them into HMACs,
-- so the previous release still sees them after a rollback). rate_limits.key becomes an HMAC the
-- same way: rows live a day.

-- The previous release changes only the plain columns (an email change, a login switched to a
-- password, a new two-step secret, an OIDC login with a new address). Then the sealed and keyed
-- values are stale: they're cleared, so the server seals them again (its sweep, every start).
-- This release's code writes both together (a fresh IV each time), so it never trips these.
create function data_key_users_stale() returns trigger language plpgsql as $$
begin
  if new.email is distinct from old.email and new.email_enc is not distinct from old.email_enc then
    new.email_enc := null;
    new.email_hmac := null;
  end if;
  if (new.oidc_sub is distinct from old.oidc_sub or new.oidc_issuer is distinct from old.oidc_issuer)
    and new.oidc_sub_hmac is not distinct from old.oidc_sub_hmac then
    new.oidc_sub_hmac := null;
  end if;
  return new;
end $$;
create trigger data_key_stale before update on users
  for each row execute function data_key_users_stale();

create function data_key_identities_stale() returns trigger language plpgsql as $$
begin
  if new.email is distinct from old.email and new.email_enc is not distinct from old.email_enc then
    new.email_enc := null;
  end if;
  if new.sub is distinct from old.sub and new.sub_hmac is not distinct from old.sub_hmac then
    new.sub_hmac := null;
  end if;
  return new;
end $$;
create trigger data_key_stale before update on user_identities
  for each row execute function data_key_identities_stale();

create function data_key_email_stale() returns trigger language plpgsql as $$
begin
  if new.email is distinct from old.email and new.email_enc is not distinct from old.email_enc then
    new.email_enc := null;
    new.email_hmac := null;
  end if;
  return new;
end $$;
create trigger data_key_stale before update on invitations
  for each row execute function data_key_email_stale();
create trigger data_key_stale before update on pending_shares
  for each row execute function data_key_email_stale();

create function data_key_totp_stale() returns trigger language plpgsql as $$
begin
  if new.secret is distinct from old.secret and new.secret_enc is not distinct from old.secret_enc then
    new.secret_enc := null;
  end if;
  return new;
end $$;
create trigger data_key_stale before update on totp_factors
  for each row execute function data_key_totp_stale();
