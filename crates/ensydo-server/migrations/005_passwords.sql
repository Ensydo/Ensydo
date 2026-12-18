-- Username/password login (email as the username), next to OIDC. A password user is a users row
-- with oidc_issuer 'password' and oidc_sub = the lower-cased email, so (issuer, sub) keeps
-- emails unique among password users. See docs/architecture.md.
alter table users add column password_hash text;
