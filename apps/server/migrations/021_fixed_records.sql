-- Records the server never overwrites (ujk5lmTL, docs/decisions.md 2026-10-22): key records,
-- pushed with create_only. A later write over a fixed row is a conflict, whatever its base_seq;
-- purging still works. Additive only: existing rows aren't fixed.
alter table records add column fixed boolean not null default false;
