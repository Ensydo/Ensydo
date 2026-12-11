-- v0.2: purging records and deleting lists for good (trash expiry, moving tasks between lists),
-- and new list fields (payload schema 3). See docs/architecture.md.
--
-- Drops all records (key blobs and sessions stay): while in v0, data loss on format changes is
-- accepted. Clients create a new Inbox.
delete from records;

-- A purged record keeps a tombstone (no key, no ciphertext) with a new seq, so other devices
-- learn about it on their next pull.
alter table records
  alter column key_id drop not null,
  alter column ciphertext drop not null,
  add constraint records_tombstone check ((key_id is null) = (ciphertext is null));

-- A deleted list space keeps its row, so a device that still has edits for it can't create it
-- again by pushing them. Its records and members are deleted.
alter table spaces add column deleted_at timestamptz;
