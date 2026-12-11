-- The data key, step 2 (NWWMJxDP): this release stops writing the plain columns 049 kept for the
-- release before it (users.email and oidc_sub, invitations.email, pending_shares.email,
-- email_codes.email, feedback_threads.email, totp_factors.secret). Its code doesn't name them at
-- all (only the backfill of rows from before 049, while they exist), so the next release can drop
-- them, after a dump, and a rollback from it to this one still works. Rows from before keep their
-- plain values until then; new rows have none.
--
-- Safe for the release before (049's code, during a deploy and after a rollback): it reads only
-- the sealed and keyed columns and still writes the plain ones, which stay; it looks password
-- accounts up by oidc_issuer and oidc_sub_hmac, which this release keeps writing. This release
-- finds them by email_hmac instead, so a later one can stop writing those two as well.

alter table users alter column oidc_sub drop not null;
alter table invitations alter column email drop not null;
alter table pending_shares alter column email drop not null;
alter table email_codes alter column email drop not null;
alter table totp_factors alter column secret drop not null;

-- One account per address, by its lookup value: what unique (oidc_issuer, oidc_sub_hmac) held for
-- password accounts (their login ID is their address, lower-cased like the lookup's). Agents have
-- no address (null, which repeats). A server may still have a single sign-on account (removed
-- without a migration, 0b967fc92) with a password account's address, or two: the password account
-- (else the oldest) keeps the lookup, the others lose only it (their sealed address stays), as
-- nobody can sign in to them. Not built concurrently: migrations run in a transaction, and users
-- is small (a moment's write lock).
with ranked as (
  select id, row_number() over (
    partition by email_hmac order by (oidc_issuer = 'password') desc, created_at, id) as n
  from users where email_hmac is not null
)
update users set email_hmac = null from ranked where users.id = ranked.id and ranked.n > 1;
create unique index users_email_hmac_one on users (email_hmac);
drop index users_email_hmac;

-- 049's triggers cleared sealed values the release before 049 made stale by changing only a plain
-- column. The release before this one writes both together, and this one no plain values.
drop trigger data_key_stale on users;
drop trigger data_key_stale on user_identities;
drop trigger data_key_stale on invitations;
drop trigger data_key_stale on pending_shares;
drop trigger data_key_stale on totp_factors;
drop function data_key_users_stale();
drop function data_key_identities_stale();
drop function data_key_email_stale();
drop function data_key_totp_stale();
