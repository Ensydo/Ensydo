-- The data key, step 3 (XpGwjpXA, decision 2026-11-29-data-key-step-3): drops the plain columns
-- from before the data key, whose values 049 sealed and keyed and which 052's release no longer
-- names (users.email and oidc_sub, invitations.email, pending_shares.email, email_codes.email,
-- feedback_threads.email, totp_factors.secret), and the table of linked single sign-on logins,
-- unused since single sign-on went (2026-11-26, jcboXspv). Released only after a dump (40wiMasA)
-- and never together with 052: a rollback from this release must reach 052's, which names none of
-- them, never 049's, which still writes them. Prod's daily backups keep the plain values 30 days.
--
-- Safe for the release before (052's code, during a deploy and after a rollback): it reads and
-- writes only the sealed and keyed columns, its backfill skips the plain columns that are gone,
-- and it finds accounts by email_hmac. This release stops writing oidc_issuer and oidc_sub_hmac
-- (052's code writes them for the release before it, nothing reads them now); the one after drops
-- them.

-- Nothing may be lost: refuses while a value is only plain (a server that skipped 049's and 052's
-- releases, or a row their start couldn't seal: its log says "stays unsealed"). Such a server
-- starts 052's release once with ENSYDO_DATA_KEY first, which seals them.
do $$
begin
  if exists (select 1 from users where (email is not null and email_enc is null)
        or (oidc_sub is not null and oidc_sub_hmac is null))
    or exists (select 1 from invitations
      where email is not null and (email_enc is null or email_hmac is null))
    or exists (select 1 from pending_shares
      where email is not null and (email_enc is null or email_hmac is null))
    or exists (select 1 from email_codes where email is not null and email_hmac is null)
    or exists (select 1 from feedback_threads where email is not null and email_enc is null)
    or exists (select 1 from totp_factors where secret is not null and secret_enc is null)
  then
    raise exception 'Some addresses or two-step secrets are not sealed with the data key yet: start Ensydo 0.677 once with ENSYDO_DATA_KEY set (it seals them at start), then this release.';
  end if;
  -- Linked logins of single sign-on accounts: none on app.ensydo.com (no such account left there on
  -- 2026-11-24), and nobody can sign in with one since single sign-on went. A server with some keeps
  -- them until its admin deletes them.
  if exists (select 1 from user_identities) then
    raise exception 'user_identities still holds linked single sign-on logins, which nobody can use since single sign-on was removed: delete them (delete from user_identities) after a backup, then start this release again.';
  end if;
end $$;

alter table users drop column email, drop column oidc_sub;
-- No longer written (the release after drops them with their unique index).
alter table users alter column oidc_issuer drop not null;
drop table user_identities;
alter table invitations drop column email;
alter table pending_shares drop column email;
alter table email_codes drop column email;
alter table feedback_threads drop column email;
alter table totp_factors drop column secret;
-- The address of the confirmation links from before codes (040; unused since 2026-11-19, 045, and
-- never sealed): nothing reads the table, its rows expired long ago.
alter table email_verifications drop column email;
