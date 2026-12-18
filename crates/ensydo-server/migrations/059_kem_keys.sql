-- Post-quantum key sharing (task oy3ABmLw, decided 2026-12-03): each user registers a second
-- public key, an X-Wing (ML-KEM-768 + X25519) one derived from the master key, and list and
-- profile keys go to other users in share box v2, sealed to both (docs/crypto.md). `kem_at`: when
-- it was registered; shares older than it are v1 boxes, which new apps can't open.
-- Shares sealed as v1 go, as with the identity reset (037): new key versions and profiles (`key`,
-- `profile`), which their senders' apps send again (everyoneHolds, profiles). Invitations stay,
-- so nobody loses one: hidden from the invitee until the inviter's app sends each again, once the
-- invitee has a KEM key (`SpaceInfo.resend`, core resendInvites). Accepted lists keep working:
-- their keys live in each member's own key records. Additive for the previous release, which
-- ignores the columns.
alter table user_keys add column kem_public_key text, add column kem_at timestamptz;
delete from space_shares where kind in ('key', 'profile');
