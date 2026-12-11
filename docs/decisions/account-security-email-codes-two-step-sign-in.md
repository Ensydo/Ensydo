# Email codes and two-step sign-in

- **Addresses are proven with a 6-digit code, not a link:** at sign-up (before the account exists)
  and on an email change (to the new address); see also
  [Confirming an email is a code, not a link](emails-count-as-verified-unless-the-server-proves-them.md).
  15 minutes, 5 tries, 5 code mails per address and per account an hour, stored as a hash of
  purpose, address and code. A server that doesn't prove addresses asks for none
  ([Emails count as verified unless the server says otherwise](emails-count-as-verified-unless-the-server-proves-them.md)).
  **Why:** a code is typed in the same tab, so nothing is half-done (no "moving to … / cancel the
  move" state), and sign-up never creates accounts with an unconfirmed address.
- **An email change needs the password first, then the code;** the old address gets a notice only
  if it was confirmed.
  **Why:** the address is how the account is found again (password reset); an unconfirmed old
  address may be someone else's.
- **Two-step sign-in (TOTP, RFC 6238) for password accounts, asked only after the password**, with
  10 one-time backup codes. **A password reset by email asks for it too.** Turning it on or off is
  mailed.
  **Why:** passkeys are two steps already; a reset that skipped it would let the mailbox alone in.
