-- Plans for hosted sync (task fWuDW7Ah, docs/decisions.md 2026-11-01): what lets an account's
-- lists sync on a server with billing on (BILLING). A server without billing ignores them.
-- `free` plans are given by an admin (family, friends); the others come from the payment
-- provider's webhooks. Additive only.
create table plans (
  user_id uuid primary key references users on delete cascade,
  plan text not null check (plan in ('month', 'year', 'free')),
  status text not null check (status in ('active', 'past_due', 'paused')),
  -- Paid through (month, year) or free until; null: a free plan for good
  until timestamptz,
  -- Since when payments fail (past_due) or sync is paused
  since timestamptz,
  provider text,
  customer_id text,
  subscription_id text,
  -- The admin who gave a free plan
  given_by uuid references users on delete set null,
  updated_at timestamptz not null default now()
);

-- Webhook events already applied: providers send them more than once.
create table billing_events (
  provider text not null,
  event_id text not null,
  user_id uuid references users on delete set null,
  kind text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

-- An invitation that comes with a free plan
alter table invitations add column free_plan boolean not null default false;
