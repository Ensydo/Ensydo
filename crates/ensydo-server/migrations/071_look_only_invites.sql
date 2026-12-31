-- "Can look" for people invited by email and for groups (TZUZD20X), as `space_shares.role` (060)
-- has it: null is the usual editor, 'viewer' joins to look. `pending_shares.role`: what the
-- address joins a list with; `space_groups.role`: what a group's people are invited with.
-- Additive: the previous release ignores both columns and invites editors.
alter table pending_shares add column role text check (role in ('editor', 'viewer'));
alter table space_groups add column role text check (role in ('editor', 'viewer'));
