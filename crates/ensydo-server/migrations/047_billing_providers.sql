-- Payment providers (ZhqzuGDK Creem, FnsvgkW0 Google Play; docs/decisions/2026-11-17-billing-accounts.md).
-- Additive only: the previous release reads none of it.

-- What the provider sent, for looking into a dispute later; emptied after 90 days (the re-check job).
alter table billing_events add column payload jsonb;

-- A raced second subscription (`duplicate`) its provider still has to refund: set when it's
-- stored, cleared once the provider refunded and stopped it. The re-check job tries again.
alter table subscriptions add column refund_due boolean not null default false;
create index subscriptions_refund_due on subscriptions (id) where refund_due;

-- The provider's earlier IDs of a subscription (Play: the purchase tokens an upgrade or a
-- resubscribe replaced): a late report for one of them is about this row, never a new one.
alter table subscriptions add column previous_ids text[] not null default '{}';

-- Voided (a refund or a chargeback at the provider): ended for good, whatever it reports later.
alter table subscriptions add column voided_at timestamptz;
