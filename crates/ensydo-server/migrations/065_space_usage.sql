-- What each space holds: its records with content and their bytes (Sv7ZqwDn). The record quota
-- (sync.rs RecordQuota) sums these over the spaces an owner owns instead of counting the owner's
-- records inside the push. A trigger keeps them in the transaction that writes the record, so
-- every path (push, purge, trash purge, list deletion) counts; the jobs' reconcile
-- (jobs.rs reconcile_usage) recounts them now and then. Additive: the previous release neither
-- reads nor writes the table, and its writes to records are counted by the trigger.
create table space_usage (
  space_id uuid primary key references spaces on delete cascade,
  records bigint not null default 0,
  bytes bigint not null default 0
);

create function space_usage_count() returns trigger language plpgsql as $$
begin
  -- A rewrite in place: one change by the difference (none when nothing counted changed).
  if tg_op = 'UPDATE' and old.space_id = new.space_id then
    if (old.ciphertext is null) = (new.ciphertext is null)
       and coalesce(octet_length(old.ciphertext), 0) = coalesce(octet_length(new.ciphertext), 0)
    then
      return null;
    end if;
    insert into space_usage as u (space_id, records, bytes)
    values (new.space_id,
      (new.ciphertext is not null)::int - (old.ciphertext is not null)::int,
      coalesce(octet_length(new.ciphertext), 0) - coalesce(octet_length(old.ciphertext), 0))
    on conflict (space_id) do update
      set records = u.records + excluded.records, bytes = u.bytes + excluded.bytes;
    return null;
  end if;
  -- Out of the old space. Only an update of the row: a space being deleted has taken its row
  -- with it (cascade), and its records' deletes have nothing left to count down.
  if tg_op <> 'INSERT' and old.ciphertext is not null then
    update space_usage
      set records = records - 1, bytes = bytes - octet_length(old.ciphertext)
      where space_id = old.space_id;
  end if;
  if tg_op <> 'DELETE' and new.ciphertext is not null then
    insert into space_usage as u (space_id, records, bytes)
    values (new.space_id, 1, octet_length(new.ciphertext))
    on conflict (space_id) do update
      set records = u.records + 1, bytes = u.bytes + excluded.bytes;
  end if;
  return null;
end $$;

-- First the trigger: it locks records against writes until this commits, so the count below
-- misses none that happen meanwhile.
create trigger space_usage_count after insert or delete or update of ciphertext, space_id
  on records for each row execute function space_usage_count();

insert into space_usage (space_id, records, bytes)
select space_id, count(*), coalesce(sum(octet_length(ciphertext)), 0)
from records where ciphertext is not null
group by space_id;
