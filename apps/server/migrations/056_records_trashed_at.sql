-- When a record went into the trash, by the server's clock (5iguuKMi): set by the first push that
-- marks it trashed (PushRecord.trashed), kept by later ones, cleared by a push without the mark (a
-- restore, or an app from before). The trash purge (trash.ts) deletes what has been there past
-- the app's 30 days plus a margin. Only trashed rows are in the index, so the purge's lookup reads
-- just those. Additive: the previous release ignores the column.
alter table records add column trashed_at timestamptz;
create index records_trashed_at on records (trashed_at) where trashed_at is not null;
