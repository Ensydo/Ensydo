-- An invitation by email waits for the invitee's yes on servers without user discovery
-- (ENSYDO_USER_DISCOVERY off; yHxA385P): accepted_at once they accepted it (only then does the
-- inviter learn their account and send the list's keys), declined_at once they said no (the row
-- stays until it expires, so the inviter can't tell a no from nobody), accepted_by the account
-- that said yes (another account with the same confirmed address, a password and a sign-on one,
-- learns nothing). Additive: older servers ignore them.
alter table pending_shares add column accepted_at timestamptz;
alter table pending_shares add column accepted_by uuid references users (id) on delete set null;
alter table pending_shares add column declined_at timestamptz;
