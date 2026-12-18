-- Inviting someone without an account (or without a confirmed email and a key yet) to a group
-- (gpdH6hma): a pending share for the group instead of a list, so the sign-up link, the share
-- request (servers without user discovery) and the admins' join requests work as for lists. Once
-- the invitee is ready, the group owner's device sends the group invitation, which takes its
-- place. Additive: the previous release reads pending shares by list (a group's has none) and
-- ignores these, except waking the owner's devices and listing the address in Admin › Invitations.
alter table pending_shares alter column space_id drop not null;
alter table pending_shares add column group_id uuid references groups on delete cascade;
alter table pending_shares add constraint pending_shares_list_or_group
  check (num_nonnulls(space_id, group_id) = 1);
create unique index pending_shares_group_one on pending_shares (group_id, email_hmac);
