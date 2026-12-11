-- An account confirms its own address with a code too (QTz8rUC7), instead of a link: single
-- sign-on accounts whose provider doesn't vouch for the address, and accounts from before codes.
-- Additive: one more purpose. email_verifications (the links) isn't read or written any more:
-- a later migration drops it with its leftover token hashes.
alter table email_codes drop constraint email_codes_purpose_check;
alter table email_codes add constraint email_codes_purpose_check
  check (purpose in ('signup', 'change', 'adopt', 'confirm'));
