-- Profiles (2026-10-14, docs/architecture.md "Profiles"): each user's name and picture live
-- encrypted in a space of their own (kind 'profile'), whose key goes to the people they share
-- lists with (space_shares kind 'profile'; accepting makes them a viewer). Additive only.
alter table spaces drop constraint spaces_kind_check;
alter table spaces add constraint spaces_kind_check check (kind in ('personal', 'list', 'profile'));
alter table space_shares drop constraint space_shares_kind_check;
alter table space_shares add constraint space_shares_kind_check
  check (kind in ('invite', 'key', 'profile'));
create unique index space_shares_one_profile on space_shares (space_id, to_user)
  where kind = 'profile';
-- The name and picture from the OIDC provider at the last login, handed to that session's client
-- once (it encrypts them into the profile), then cleared.
alter table sessions add column oidc_profile jsonb;
