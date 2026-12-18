-- External calendars' event reminders (Rv6Ratd8) in their own slot: each device works them out
-- from the calendars it fetched and uploads them as `events` beside its task reminders (opaque
-- tokens and times, like those). A plain upload (an older app, or a device that hasn't read the
-- calendars yet) replaces only the task rows, so it doesn't drop the events another device sent.
-- Additive: the previous release ignores the column and replaces every row, as before.
alter table reminders add column event boolean not null default false;
