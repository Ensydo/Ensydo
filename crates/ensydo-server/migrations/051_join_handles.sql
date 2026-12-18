-- One-time handles for an invitation, carried through Google Play's install referrer to the newly
-- installed Android app (vRcXnnYn, join-handles.ts): Play's URL and logs see the referrer, so it
-- holds a handle instead of the invitation's token. Stored as the SHA-256 of the handle; the
-- token is sealed with a key derived from the handle (like 022's app_codes), so a dump alone
-- reveals neither. A handle lives as long as an invitation link (14 days) and is used once.
-- Additive: a new table.
create table join_handles (
  handle_hash bytea primary key,
  token_sealed bytea not null,
  expires_at timestamptz not null
);
