-- What the server took of each session's last push into a space that named itself (Zyx6h8Tk): an
-- app that never got the answer asks for it with its next pull. One row a session and space,
-- written over by its next such push there. `slot` is a hash made from the session's token, which
-- only the app has, and the space; `push` one made from the token, the space and the push's name.
-- So neither a dump nor the tables beside it say that two rows, one in a personal space and one in
-- a shared list, came from the same app: not who wrote what in a list (as with files since 036).
-- They do say which records of a space one app wrote together last. `month`: for deleting what nobody asked for, no finer, as records
-- have no write times. Additive; the release before ignores it.
create table last_pushes (
  slot bytea primary key,
  push bytea not null,
  record_ids uuid[] not null,
  seqs bigint[] not null,
  month date not null default date_trunc('month', current_date)::date
);
