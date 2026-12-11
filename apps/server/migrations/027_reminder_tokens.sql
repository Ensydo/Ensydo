-- Opaque reminder tokens (task RCL0hBnU, docs/decisions.md 2026-10-28). Additive: no row changes.
--
-- Clients now name each reminder by a token, a keyed hash of the task's ID and the fire time
-- that only their devices can work out, so the server learns when, never which task or list.
-- Rows from older builds keep their list and task IDs; they go when that device uploads its
-- schedule with tokens (each upload replaces all of a user's rows).
alter table reminders add column token text;
alter table reminders drop constraint reminders_pkey;
alter table reminders alter column space_id drop not null;
alter table reminders alter column item_id drop not null;
alter table reminders add constraint reminders_token_or_item
  check ((token is null) <> (item_id is null));
create unique index reminders_token on reminders (user_id, token, fire_at) where token is not null;
create unique index reminders_item on reminders (user_id, item_id, fire_at) where item_id is not null;
