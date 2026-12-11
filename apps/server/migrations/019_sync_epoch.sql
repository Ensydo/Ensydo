-- The sync epoch (C8WutsuX): a random ID that changes when the database goes back in time (a
-- restored dump). Clients get it with every pull; a new one makes them pull everything again and
-- push what the server lost. One row, created by the server on first use; the server's dumps leave
-- it out, so a restored dump starts a new epoch. Additive only.
create table sync_epoch (
  one boolean primary key default true check (one),
  epoch uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
