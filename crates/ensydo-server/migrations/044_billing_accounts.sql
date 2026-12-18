-- Who pays is a billing account, never a user (task OnEeAetn,
-- docs/decisions/2026-11-17-billing-accounts.md): a person's own, or later a team's (a family).
-- The payment provider keeps the account's ID for the life of a subscription, so adding teams
-- later touches no live subscription. Additive: `plans` stays (copied below) until a later
-- migration drops it after a dump.
create table billing_accounts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('person', 'team')),
  -- kind person: whose it is (never an agent). Null for a moment while the person starts over.
  person_id uuid unique references users on delete set null,
  -- kind team: what its members see
  name text,
  created_at timestamptz not null default now(),
  check (kind = 'person' or person_id is null)
);

-- A team's members, and who uses one of its seats (nothing makes teams yet). One seat per person.
create table billing_members (
  account_id uuid not null references billing_accounts on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member')),
  seat boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (account_id, user_id)
);
create unique index billing_members_one_seat on billing_members (user_id) where seat;

-- A subscription at a payment provider, as the provider last said it is. Ended ones stay as
-- history; an account has at most one live one, whatever the provider (paying twice is impossible).
create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references billing_accounts on delete cascade,
  provider text not null,
  external_id text not null,
  customer_id text,
  -- Our price (config): `month` or `year` for now
  price_id text not null,
  -- `trialing`: paid during the free trial, billed from its end
  status text not null check (status in ('trialing', 'active', 'past_due', 'paused', 'canceled')),
  -- Paid through
  period_end timestamptz,
  -- Cancelled: ends at period_end (cancelling always waits for the period's end)
  cancel_at_period_end boolean not null default false,
  -- Since when payments fail (the 14 days of grace count from here)
  past_due_since timestamptz,
  -- The provider's time of this state: an older one never overwrites it
  provider_updated_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, external_id)
);
create index subscriptions_account_id on subscriptions (account_id);
create unique index subscriptions_one_live on subscriptions (account_id)
  where status in ('trialing', 'active', 'past_due', 'paused');

-- Free sync: `free` from an admin (family, friends, existing accounts, invitations with a free
-- plan), `trial` the 14 days of a new account (kept after they end: one trial per person).
create table grants (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references billing_accounts on delete cascade,
  kind text not null default 'free' check (kind in ('free', 'trial')),
  tier text not null default 'sync',
  -- Null: for good
  until timestamptz,
  given_by uuid references users on delete set null,
  created_at timestamptz not null default now()
);
create index grants_account_id on grants (account_id);
create index grants_given_by on grants (given_by);

alter table billing_events
  add column subscription_id uuid references subscriptions on delete set null,
  add column occurred_at timestamptz;
create index billing_events_subscription_id on billing_events (subscription_id);

-- Today's plans: an account for each person with one, a grant for a free plan, a subscription for
-- a paid one (`paused` was how a cancelled one ended).
insert into billing_accounts (kind, person_id)
select 'person', p.user_id from plans p
on conflict (person_id) do nothing;

insert into grants (account_id, until, given_by, created_at)
select a.id, p.until, p.given_by, p.updated_at
from plans p join billing_accounts a on a.person_id = p.user_id
where p.plan = 'free';

insert into subscriptions (account_id, provider, external_id, customer_id, price_id, status,
  period_end, past_due_since, provider_updated_at, created_at, updated_at)
select a.id, coalesce(p.provider, 'sandbox'),
  coalesce(p.subscription_id, 'migrated-' || p.user_id::text), p.customer_id, p.plan,
  case p.status when 'paused' then 'canceled' else p.status end,
  p.until, case when p.status = 'past_due' then p.since end, p.updated_at, p.updated_at,
  p.updated_at
from plans p join billing_accounts a on a.person_id = p.user_id
where p.plan <> 'free';
