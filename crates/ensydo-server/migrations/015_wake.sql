-- Instant sync on Android: the server wakes a sleeping app when its data changed, and the app
-- runs its background sync. One wake subscription per device (session): a UnifiedPush endpoint
-- (Web Push, with the device's keys) or an FCM registration token. See docs/architecture.md.
create table wake_subscriptions (
  session_id uuid primary key references sessions (id) on delete cascade,
  user_id uuid not null references users on delete cascade,
  transport text not null check (transport in ('unifiedpush', 'fcm')),
  -- The UnifiedPush endpoint URL, or the FCM token: a capability, never logged.
  endpoint text not null,
  p256dh text,
  auth text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (transport = 'fcm' or (p256dh is not null and auth is not null))
);
create index wake_subscriptions_user_id on wake_subscriptions (user_id);
