-- The identity reset (task M51bVT2d, decided 2026-11-14): identity keys are derived with the
-- label `ensyiden` now, not `todoiden`, so every public key the server holds is one nobody uses
-- any more. They're forgotten, and each app registers its new key on its next start (protocol 3:
-- builds from before can't register or sync). Shares sealed to the old keys can't be opened: new
-- key versions and profiles (`key`, `profile`) go; their senders' apps send them again
-- (everyoneHolds, profiles). Invitations stay, so nobody loses one: the inviter's app sends each
-- again once both have a new key (`SpaceInfo.resend`, core resendInvites). Pending shares stay.
-- Nothing else changes: list keys live in each member's own key records, and records, key
-- blobs and spaces aren't touched. Only re-derivable rows go.
delete from user_keys;
delete from space_shares where kind in ('key', 'profile');
