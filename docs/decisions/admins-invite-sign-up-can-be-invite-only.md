# Admins invite; sign-up can be invite-only

For a public test instance or a closed one: nobody creates an account on their own, an admin invites them.

- **`ENSYDO_PASSWORD_SIGNUP=open|invite`, default `open`.** **Why:** self-hosters on a closed network shouldn't have to invite their family by hand.
- **The link lets them in; the email only fills in the form.** One use, 14 days, any address.
  **Why:** people's preferred address often differs from where the invitation went.
- **Only admins invite** new people to the server. The first person account is the admin; `cli.js set-role` fixes it. (Inviting someone to a list on an invite-only server asks the admins: [Inviting people without an account](inviting-people-without-an-account-and-confirming-emails.md).)
- **Settings › Server** (a group: Invitations, People) shows what the server knows anyway (sign-in methods, last active, storage, devices, agents), never content, with **Block** and **Delete** ([Deleting an account](deleting-an-account.md)).
