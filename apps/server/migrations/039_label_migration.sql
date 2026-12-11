-- Crypto labels move from "todo…" to "ensydo…" (task d5xdrCQS, sync protocol 4). Key slots,
-- password hashes and record IDs made with the new labels are told apart from the old ones, and
-- the server records which apps still speak the old protocol, so `cli.js old-labels` can say
-- when every account has moved and the old paths can go. Additive only.

-- Which labels the password hash was made from: 2 = new (ensydo) auth key, null = old. Existing
-- rows stay null; every new row gets 2. (Accounts without a password don't care.)
alter table users add column password_labels smallint;
alter table users alter column password_labels set default 2;

-- The sync protocol of the user's last PUT /api/reminders (null: from before this migration).
alter table users add column reminders_protocol smallint;

-- The sync protocol of the session's last pull (null: none since this migration).
alter table sessions add column sync_protocol smallint;
