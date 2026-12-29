-- Lists that get one new key from their owner's app (FzAguOUx): those made before this server
-- applied 061. The mark goes to the owner with each pull, and the owner's app clears it once
-- nothing in the list is left under an older key.
--   1: made before 037, when apps didn't write into a list who is in it: a new key in any case.
--   2: made since: only if the list says that someone else was ever in it.
-- Null: nothing to do, as for every list made from now on. A server that applies 061 and this one
-- in the same start marks its lists too (061's time is later than theirs). Additive; the release
-- before ignores it.
alter table spaces add column old_key smallint;
update spaces s set old_key = case when s.created_at < i.applied_at then 1 else 2 end
  from schema_migrations i, schema_migrations b
  where i.version = 37 and b.version = 61 and s.kind = 'list' and s.created_at < b.applied_at;
