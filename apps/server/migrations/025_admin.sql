-- Admins and invitations (task knnWLrdq, docs/decisions.md 2026-10-24). An admin invites people
-- (SIGNUP=invite lets only them create password accounts), sees the accounts' metadata and can
-- block one. Agents are never admins.
alter table users add column role text not null default 'user'
  check (role in ('user', 'admin'));
alter table users add constraint users_agent_not_admin check (owner_id is null or role = 'user');
-- Blocked: no sessions, no logins (nor for the person's agents)
alter table users add column blocked_at timestamptz;

-- The first person account is the admin: on a new instance the first one signs up later (auth.ts),
-- on one that runs already it's the oldest.
update users set role = 'admin'
where id = (select id from users where owner_id is null order by created_at, id limit 1);

create table invitations (
  id uuid primary key default gen_random_uuid(),
  -- SHA-256 of the link's token; the token itself is only in the link
  token_hash bytea not null unique,
  -- Where it was sent; the account may use another address
  email text not null,
  invited_by uuid references users on delete set null,
  -- The inviter's name as their app showed it (the server can't read profiles), for the join page
  inviter_name text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_by uuid references users on delete set null,
  used_at timestamptz
);
create index invitations_created_at on invitations (created_at);
