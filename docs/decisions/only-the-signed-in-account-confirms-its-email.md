# Only a confirmed email invites

Anyone can sign up with someone else's address. On a server that proves addresses (see
[Emails count as verified unless the server says otherwise](emails-count-as-verified-unless-the-server-proves-them.md)),
an address is confirmed with a code only the account that has it can use
([Confirming an email is a code, not a link](emails-count-as-verified-unless-the-server-proves-them.md)).
This adds to [Inviting people without an account](inviting-people-without-an-account-and-confirming-emails.md).

- **A pending share to an unconfirmed account's address sends a notice, not a way to confirm**
  ("open Ensydo and confirm your email in Settings"). **Why:** the notice names a person the
  address's owner knows, which makes them likely to act on it even when they never signed up; they
  mustn't confirm the address for a squatter's account.
- **An account whose email isn't confirmed can't invite anyone** (list invitations and pending
  shares answer 403 `email_unconfirmed`; the share sheet says "Confirm your email first").
  Agents, accounts without an email, and adding one's own agent are exempt. **Why:** an invitation
  shows the inviter's address, so a squatted address could be used to impersonate its owner. Agents
  and accounts without an email show no address of their own.
