-- v0.3: reminders sent as Web Push. See docs/architecture.md.

-- Server-generated secrets, e.g. the VAPID key pair for Web Push (created on first use).
create table server_keys (
  name text primary key,
  value text not null,
  created_at timestamptz not null default now()
);

-- One Web Push subscription per device (session); ending the session removes it.
create table push_subscriptions (
  endpoint text primary key,
  session_id uuid not null references sessions (id) on delete cascade,
  user_id uuid not null references users on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_id on push_subscriptions (user_id);

-- Upcoming reminders, computed by the clients: which task and when, never what it says.
create table reminders (
  user_id uuid not null references users on delete cascade,
  space_id uuid not null,
  item_id uuid not null,
  fire_at timestamptz not null,
  sent_at timestamptz,
  primary key (user_id, item_id, fire_at)
);
create index reminders_unsent on reminders (fire_at) where sent_at is null;
