-- More OIDC providers per account, 2026-10-20 (OIDC_PROVIDERS): a user keeps the identity they
-- signed up with in users (oidc_issuer, oidc_sub) and can link others here from Settings while
-- signed in, never by matching emails. Additive only.
create table user_identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  issuer text not null,
  sub text not null,
  -- The provider's email for this identity, for the list in Settings
  email text,
  created_at timestamptz not null default now(),
  unique (issuer, sub)
);
create index user_identities_user_id on user_identities (user_id);
