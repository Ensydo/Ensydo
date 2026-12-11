-- Deleting an account (task eZ25CUm9, docs/decisions.md 2026-10-24). Additive only.
--
-- Who left a list by deleting their account, so the other members' apps show their comments and
-- history as "Deleted user" (only their user ID, which the members knew already).
create table deleted_members (
  space_id uuid not null references spaces on delete cascade,
  user_id uuid not null,
  deleted_at timestamptz not null default now(),
  primary key (space_id, user_id)
);

-- A list whose key a former member still holds (they deleted their account): its owner's app
-- makes a new key version on its next sync, then clears this.
alter table spaces add column rekey_at timestamptz;
