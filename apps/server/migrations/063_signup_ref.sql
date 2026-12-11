-- Where a sign-up came from (Aq2zw1u5): the campaign name in the link that opened the app
-- (ensydo.com's buttons carry ?ref=<campaign>), kept by the app until the account was made. Only
-- that name: no address, no referrer. For counts of sign-ups per campaign (funnel.ts).
alter table users add column signup_ref text;
