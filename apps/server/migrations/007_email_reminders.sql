-- Reminder emails (opt-in per user, only when the instance has SMTP). They never contain task
-- content: the server has none. `locale` is the language the user's app had when they turned
-- them on ('en' or 'de').
alter table users add column email_reminders boolean not null default false;
alter table users add column locale text not null default 'en';
