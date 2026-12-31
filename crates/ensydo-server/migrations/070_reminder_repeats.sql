-- A reminder that asks again until its task is done (BgjFBfdv): each time it asks is a row of its own,
-- `again` on all but the first. The server pushes them all and emails only the first: an inbox
-- filling up every ten minutes helps nobody. All it learns is that a time repeats an earlier one, not
-- of which. Additive: the previous release ignores the column and emails the repeats too.
alter table reminders add column again boolean not null default false;
