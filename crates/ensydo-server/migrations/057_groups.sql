-- Groups (gpdH6hma; docs/decisions/groups-are-people-to-share-with.md): a named set of people with
-- one owner, to share areas and lists with. No group key: sharing with a group invites each of
-- its people as usual. The server never sees a group's name: each member's row holds it sealed
-- for them (crypto_box) by whoever sealed it (`sealed_by`, the owner at the time; null once that
-- account is gone: the name can't be opened until the owner renames). Additive: the previous
-- release ignores the new tables; it would show list invitations carried by a group invitation as
-- plain ones, and accepting one there makes a direct member.
create table groups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users on delete cascade,
  created_at timestamptz not null default now()
);
create index groups_owner_id on groups (owner_id);

create table group_members (
  group_id uuid not null references groups on delete cascade,
  user_id uuid not null references users on delete cascade,
  sealed text not null,
  sealed_by uuid references users on delete set null,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_id on group_members (user_id);

-- An invitation to a group, from its owner: the name sealed for the invitee, and (space_shares
-- with group_invite_id) the invitations to everything already shared with the group, which the
-- one Accept joins too.
create table group_invites (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references groups on delete cascade,
  from_user uuid not null references users on delete cascade,
  to_user uuid not null references users on delete cascade,
  sealed text not null,
  created_at timestamptz not null default now(),
  unique (group_id, to_user)
);
create index group_invites_to_user on group_invites (to_user);

-- "This area or list is shared with everyone in this group": its people get invited as they join.
create table space_groups (
  space_id uuid not null references spaces on delete cascade,
  group_id uuid not null references groups on delete cascade,
  added_by uuid references users on delete set null,
  created_at timestamptz not null default now(),
  primary key (space_id, group_id)
);
create index space_groups_group_id on space_groups (group_id);

-- Why someone is in a list: added directly (`direct`), and/or through each group it's shared with
-- (space_member_groups). They go when neither is left. Everyone in a list before groups was
-- added directly.
alter table space_members add column direct boolean not null default true;
create table space_member_groups (
  space_id uuid not null,
  user_id uuid not null,
  group_id uuid not null references groups on delete cascade,
  primary key (space_id, user_id, group_id),
  foreign key (space_id, user_id) references space_members on delete cascade
);
create index space_member_groups_group_id on space_member_groups (group_id);

-- Someone who left (or was taken out of, or declined) a list they had through a group: the
-- group's people aren't asked to invite them to it again.
create table space_group_optouts (
  space_id uuid not null references spaces on delete cascade,
  user_id uuid not null references users on delete cascade,
  group_id uuid not null references groups on delete cascade,
  primary key (space_id, user_id, group_id)
);

-- An invitation sent because of a group (joins with that reason), and one bundled with a group
-- invitation (accepted with it).
alter table space_shares add column group_id uuid references groups on delete set null;
alter table space_shares
  add column group_invite_id uuid references group_invites on delete cascade;

-- A group that ends (its owner ends it or deletes their account): what was shared through it
-- stays shared with the same people, as direct shares; invitations bundled with its open group
-- invitations go, and their lists get a new key (an invitation carries the key).
create function groups_end() returns trigger language plpgsql as $$
begin
  update space_members m set direct = true
    from space_member_groups r
    where r.group_id = old.id and r.space_id = m.space_id and r.user_id = m.user_id;
  update spaces set rekey_at = now()
    where kind = 'list' and id in (
      select sh.space_id from space_shares sh join group_invites gi on gi.id = sh.group_invite_id
      where gi.group_id = old.id);
  return old;
end $$;
create trigger groups_end before delete on groups for each row execute function groups_end();
