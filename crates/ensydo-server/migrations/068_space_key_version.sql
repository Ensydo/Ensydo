-- The newest version of a list's key its owner said they sent someone (CmUuvtst): a handover with
-- an older one is refused, so the owner's app tells everyone again first. Null: nobody said (apps
-- from before), or the list has a new owner since. Additive; the release before ignores it.
alter table spaces add column key_version bigint;
