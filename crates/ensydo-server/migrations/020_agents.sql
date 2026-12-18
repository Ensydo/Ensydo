-- Agents (2026-10-22, docs/decisions.md): a user owned by a person, with no login of its own
-- (oidc_issuer 'agent'), paired with a one-time code. Deleting the person deletes their agents.
-- Additive only.
alter table users add column owner_id uuid references users on delete cascade;
create index users_owner_id on users (owner_id) where owner_id is not null;
