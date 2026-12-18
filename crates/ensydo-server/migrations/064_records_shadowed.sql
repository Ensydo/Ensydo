-- A record created in a list under an ID that a record in another list (not a personal space)
-- already had, by someone who isn't in that list: kept for whoever is in its own list, but never
-- sent to a member of the other one, whose devices would show it in place of the original
-- (sync.ts push and pull).
alter table records add column shadowed boolean not null default false;
