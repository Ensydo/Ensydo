-- Indexes for lookups and ON DELETE cascades that scanned whole tables (code review
-- 2026-10-21): a session's push subscription (logout, hasSubscription), a user's or a space's
-- shares (leaving a list, deleting a user or space), users by email (sharing, CLI). Additive only.
create index if not exists push_subscriptions_session_id on push_subscriptions (session_id);
create index if not exists space_shares_from_user on space_shares (from_user);
create index if not exists space_shares_space_id on space_shares (space_id);
create index if not exists users_lower_email on users (lower(email));
