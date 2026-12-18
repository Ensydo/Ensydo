-- A confirmation link confirms the address it was sent to, not whatever the account's email is
-- when it's opened: an OIDC account whose provider lets people set any address could otherwise
-- ask for a link, switch to someone else's address and confirm that (audit 04-03). Rows from
-- before this have no address and are refused (they expire within 7 days). Additive only.
alter table email_verifications add column email text;
