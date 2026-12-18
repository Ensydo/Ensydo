-- No same-push fingerprints (task HS7FANsw): all records of one push had the same updated_at (the
-- transaction's now()) and consecutive seqs from one sequence, which linked a person's personal
-- records to the lists they wrote to in the same push. updated_at was written and never read: it
-- goes. seq is counted per space from now on, by a counter on the space's row (every push locks
-- those rows already, so per space seq order still equals commit order). Each counter starts at
-- its space's highest seq, so the cursors clients hold keep working. Existing seqs stay. Drops a
-- column of server timestamps, nothing a client wrote; dump first all the same (deploy rule).
alter table spaces add column if not exists seq bigint not null default 0;

update spaces s set seq = greatest(s.seq, r.top)
from (select space_id, max(seq) as top from records group by space_id) r
where r.space_id = s.id;

alter table records drop column if exists updated_at;
drop sequence if exists record_seq;
