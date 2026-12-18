-- The classical boxes 059 left behind go (dpTOg0QI, after oy3ABmLw's post-quantum keys): sealed to
-- X25519 alone, they open for whoever breaks X25519 and holds a copy of the database, and today's
-- apps can't open them anyway. From now on a dump or a backup holds none.
--
-- A share box v2 is base64 of 0x02, the 1120-byte X-Wing ciphertext, a 24-byte nonce and at least
-- 18 bytes of box: it starts with "A" and one of g-v (0x02's bits) and is at least 1552
-- characters long. Anything else is a v1 box (a bare crypto_box), wherever it was made: before 059,
-- or by a server of the release before while instances changed over. A v1 box starts with a random
-- nonce, so one in 256 starts the same way; a share is also v1 when it's older than its recipient's
-- post-quantum key (or they have none), as no v2 box can be (059 takes v2 only to such a key). A
-- group name is never long enough to pass for one.
--
-- Invitations and group names keep their rows and lose only the box (sealed = ''): the row is what
-- says who is invited, and the inviter's app sends each invitation again once its invitee has a
-- post-quantum key (sharing.ts staleInvites, `SpaceInfo.resend`); a group name shows as one that
-- can't be opened until the owner renames the group, as it did since 059 (an invitation that came
-- with a group invitation is sent again as a plain one, as since 059). Key and profile shares
-- go, as in 059 (their senders send them again). A device link holding a v1 box (the master key
-- sealed to a one-time X25519 key: a JSON string, v2's is an object) goes; the server sweeps
-- expired handshakes every hour from this release on (handshakes.ts).
--
-- Safe for the previous release: it hides invitations older than their invitee's KEM key (all of
-- these but a changeover's few) and fails on an empty box as it fails on a v1 one.
update space_shares sh set sealed = ''
  where kind = 'invite' and sealed <> ''
    and (not (sealed ~ '^A[g-v]' and length(sealed) >= 1552) or not exists (
      select 1 from user_keys k where k.user_id = sh.to_user and k.kem_at <= sh.created_at));
delete from space_shares sh
  where kind in ('key', 'profile')
    and (not (sealed ~ '^A[g-v]' and length(sealed) >= 1552) or not exists (
      select 1 from user_keys k where k.user_id = sh.to_user and k.kem_at <= sh.created_at));
update group_members set sealed = ''
  where sealed <> '' and not (sealed ~ '^A[g-v]' and length(sealed) >= 1552);
update group_invites set sealed = ''
  where sealed <> '' and not (sealed ~ '^A[g-v]' and length(sealed) >= 1552);
delete from handshakes where kind = 'link' and jsonb_typeof(data) = 'string';
