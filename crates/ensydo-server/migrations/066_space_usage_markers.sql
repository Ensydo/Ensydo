-- What each space holds of deleted records (OBmcD1aZ): space_usage (065) counts them too, so the
-- record quota (sync.rs RecordQuota) can bound how many an account keeps. Additive: the previous
-- release reads and writes neither the column nor the function by name, and its writes to records
-- are counted by the trigger as before.

-- No write to records until this commits, so the count below misses none.
lock table records in share row exclusive mode;

alter table space_usage add column markers bigint not null default 0;

create or replace function space_usage_count() returns trigger language plpgsql as $$
begin
  -- A rewrite in place: one change by the difference (none when nothing counted changed).
  if tg_op = 'UPDATE' and old.space_id = new.space_id then
    if (old.ciphertext is null) = (new.ciphertext is null)
       and coalesce(octet_length(old.ciphertext), 0) = coalesce(octet_length(new.ciphertext), 0)
    then
      return null;
    end if;
    insert into space_usage as u (space_id, records, bytes, markers)
    values (new.space_id,
      (new.ciphertext is not null)::int - (old.ciphertext is not null)::int,
      coalesce(octet_length(new.ciphertext), 0) - coalesce(octet_length(old.ciphertext), 0),
      (new.ciphertext is null)::int - (old.ciphertext is null)::int)
    on conflict (space_id) do update
      set records = u.records + excluded.records, bytes = u.bytes + excluded.bytes,
          markers = u.markers + excluded.markers;
    return null;
  end if;
  -- Out of the old space. Only an update of the row: a space being deleted has taken its row
  -- with it (cascade), and its records' deletes have nothing left to count down.
  if tg_op <> 'INSERT' then
    update space_usage
      set records = records - (old.ciphertext is not null)::int,
          bytes = bytes - coalesce(octet_length(old.ciphertext), 0),
          markers = markers - (old.ciphertext is null)::int
      where space_id = old.space_id;
  end if;
  if tg_op <> 'DELETE' then
    insert into space_usage as u (space_id, records, bytes, markers)
    values (new.space_id, (new.ciphertext is not null)::int,
      coalesce(octet_length(new.ciphertext), 0), (new.ciphertext is null)::int)
    on conflict (space_id) do update
      set records = u.records + excluded.records, bytes = u.bytes + excluded.bytes,
          markers = u.markers + excluded.markers;
  end if;
  return null;
end $$;

insert into space_usage as u (space_id, markers)
select space_id, count(*) from records where ciphertext is null group by space_id
on conflict (space_id) do update set markers = excluded.markers;
