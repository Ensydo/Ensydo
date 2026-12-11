-- Records by ID across spaces (task QNFUy4yO, docs/decisions.md 2026-10-30). Additive: an index,
-- no row changes. A push that creates a record in a list looks up the same ID in other lists.
create index records_id on records (id);
