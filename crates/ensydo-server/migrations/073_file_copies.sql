-- One stored file can stand for several records of a list: a task moved there on two devices comes
-- there under two IDs, with the same file ID. `item_id` alone knew the last one that asked.
-- `also_for`: the other records it was copied for, until they're deleted for good or haven't come
-- for 30 days; the file stays while any of them is there. `waiting`: its record hasn't come yet
-- after a day (a device offline since); it's kept a while longer and doesn't count toward the quota
-- meanwhile (files.rs).
-- Additive; the release before ignores both.
alter table files
  add column also_for uuid[] not null default '{}',
  add column waiting boolean not null default false;
