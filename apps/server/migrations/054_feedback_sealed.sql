-- In-app feedback sealed with the data key (36Kzcpu8, the user's wish of 2026-11-18): what people
-- write, the error a banner attached, the screenshot and the device info, and the team's reply
-- drafts are kept sealed (AES-256-GCM under ENSYDO_DATA_KEY, data-key.ts), so a dump or a backup
-- alone doesn't show them. Routing and status stay plain (status, mode, locale, dates, fixed_in,
-- user_id, screenshot_type).
--
-- Expand step: this release writes and reads only the sealed columns; the plain ones stay, with
-- the values of rows from before (a rollback to the previous release still shows those), and the
-- start seals what they hold (data-key-backfill.ts). A later release drops them. Additive: new
-- columns, and `body` may be null now (new messages keep their text only in `body_enc`).
alter table feedback_messages
  add column body_enc bytea,
  add column error_enc bytea,
  add column screenshot_enc bytea,
  alter column body drop not null;
alter table feedback_threads
  add column device_enc bytea,
  add column draft_enc bytea;
