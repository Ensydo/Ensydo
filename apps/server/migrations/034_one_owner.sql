-- A list that isn't deleted has exactly one owner (task WTKlWsvI, 02#1 of the 2026-11-02 review):
-- one without an owner can't be deleted, have members removed or its key rotated, and its records
-- count against no quota and ignore the billing pause. Checked when a transaction that changed a
-- membership commits, so a hand-over (two updates) or a new list (the space, then its owner)
-- passes, and a change that leaves a list without an owner, or with two, fails instead.
-- Additive: no data changes (prod had none without one, 2026-11-03), and a restored dump loads
-- its rows before its triggers.
create function check_list_owner(list uuid) returns void language plpgsql as $$
declare
  owners int;
begin
  select count(*) into owners from space_members where space_id = list and role = 'owner';
  if owners <> 1 and exists (
    select 1 from spaces where id = list and kind = 'list' and deleted_at is null
  ) then
    raise exception 'list % would have % owners', list, owners
      using errcode = 'check_violation', hint = 'A list that isn''t deleted has exactly one owner.';
  end if;
end $$;

create function space_members_one_owner() returns trigger language plpgsql as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform check_list_owner(old.space_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform check_list_owner(new.space_id);
  end if;
  return null;
end $$;

create constraint trigger one_owner after insert or update or delete on space_members
  deferrable initially deferred for each row execute function space_members_one_owner();
