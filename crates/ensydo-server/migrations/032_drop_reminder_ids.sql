-- Drop the list and task IDs of old builds' reminders (task jYtSILhM, decided 2026-11-01).
-- Since 0.509.0 clients upload opaque tokens (027); the server neither takes nor reads the IDs any
-- more, and prod had no row with them (checked 2026-11-01: 0 of 34). The columns are all null,
-- so dropping them loses nothing, and no dump is needed. It refuses to run while any row still
-- holds an ID, so that stays true. Safe to run again: every step checks first.
do $$
begin
  -- Nested, so the check isn't planned once the columns are gone.
  if exists (
    select 1 from information_schema.columns
    where table_schema = current_schema() and table_name = 'reminders' and column_name = 'item_id'
  ) then
    if exists (select 1 from reminders where item_id is not null or space_id is not null) then
      raise exception 'reminders still holds task IDs from old builds; not dropping them';
    end if;
  end if;
end $$;

alter table reminders drop constraint if exists reminders_token_or_item;
drop index if exists reminders_item;
alter table reminders drop column if exists space_id;
alter table reminders drop column if exists item_id;
alter table reminders alter column token set not null;
drop index if exists reminders_token;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'reminders'::regclass and conname = 'reminders_pkey'
  ) then
    alter table reminders add constraint reminders_pkey primary key (user_id, token, fire_at);
  end if;
end $$;
