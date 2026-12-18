-- Rate limits and failed-login counts that all server instances share (task ZoUh2c3Z): a count
-- per key in a fixed window that starts with its first hit. The key is the SHA-256 of the
-- limit's name and its key (an email, an address, a user ID), so neither is stored as such.
-- Rows older than a day are deleted now and then.
create table rate_limits (
  key bytea primary key,
  count integer not null,
  since timestamptz not null
);
