-- Verified emails: only those find a user for sharing, so nobody can claim someone else's address
-- (open sign-up) and receive the invitations meant for them. Addresses known before this count as
-- verified. OIDC logins take the provider's email_verified claim, password accounts confirm by a
-- one-time link (stored as the SHA-256 of its token, like password_resets).
alter table users add column email_verified boolean not null default false;
update users set email_verified = true where email is not null;

create table email_verifications (
  token_hash bytea primary key,
  user_id uuid not null references users (id) on delete cascade,
  expires_at timestamptz not null
);
create index email_verifications_user on email_verifications (user_id);
