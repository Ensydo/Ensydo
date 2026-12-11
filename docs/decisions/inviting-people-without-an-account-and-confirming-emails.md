# Inviting people without an account

`apps/server/src/pending-shares.ts`, core `completePendingInvites`.

- **A list invitation to an address nobody with a confirmed email and a key uses is kept as a pending share**, and the inviter's device sends the real invitation once they have both (`SpaceInfo.pendingReady` in its pull). **Why:** the list key is sealed for the invitee's public key, which only exists once they've opened the app; the server never holds a list key, so it can't finish the invitation itself.
- **The server answers `POST /api/spaces/:id/pending` the same whether or not an account exists**, and picks the email in the background: a sign-up link (nobody), "confirm your email" (an unconfirmed account), the usual invitation email (no key yet), none (ready: the app's invitation then). **Why:** the button mustn't tell who has an account. Only the inviter's address and the server's name go into these emails, never text the inviter typed. **Why:** so they can't be used to send strangers a message.
- **Limits: 10 new-person invitations per inviter a day, 3 emails per inviter and address an hour; pending shares expire after 14 days.** **Why:** each one may email someone who never asked; 14 days like an admin's invitation link.
- **The sign-up link is a `/join#token=` link, accepted only while password sign-up is open.** Signing up with it confirms that address. **Why:** the join page already fills in the address and hands over to the Android app; a token that worked on an invite-only server would let anyone in.
- **Invite-only servers ask the admins instead** ("Ask the admin to invite …", Settings › Server › Invitations › Asked to invite, one row per address, Invite or Dismiss). Their join invitation confirms the address, and the pending share completes itself. **Why:** only admins let new people in on such a server.
- **Open sign-up without SMTP sends nothing:** the app shows the server's address to pass on.

How addresses count as confirmed (with or without SMTP) is in [Emails count as verified unless the server proves them, with a code](emails-count-as-verified-unless-the-server-proves-them.md).
