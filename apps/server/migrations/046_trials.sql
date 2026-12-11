-- The free trial of Ensydo Sync (tkyAb8oM, T0GEFYhj; trial.ts). Additive only: the previous
-- release reads none of it.

-- One trial per address: a hash of each (normalised) address a trial was started with, kept when
-- its account is deleted, so deleting and signing up again gives no second one.
create table trial_emails (
  email_hash text primary key,
  started_at timestamptz not null default now()
);
create index trial_emails_started_at on trial_emails (started_at);

-- What happened to a trial, each step once: its mails (`welcome`, `ending` three days before the
-- end, `ended` on the last day, `deleting` the day before the server copy goes), deleting the copy
-- (`deleted`), or a plan chosen (`chosen`: nothing more to do for it).
create table trial_steps (
  grant_id uuid not null references grants on delete cascade,
  step text not null check (step in ('welcome', 'ending', 'ended', 'deleting', 'deleted', 'chosen')),
  done_at timestamptz not null default now(),
  primary key (grant_id, step)
);

-- A list whose records were deleted from the server (a trial that ended without a plan): one past
-- the space's seq then. A device whose cursor in it is below this knew the deleted copy: it
-- starts over and pushes what it has (sync.ts pull, `restart`).
alter table spaces add column reset_seq bigint;
