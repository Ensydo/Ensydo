# Password login

Single sign-on is gone ([No single sign-on](no-single-sign-on.md)): people sign in with email and password (and passkeys).

- **Email + password login, always on;** sign-up is open or invite-only (`ENSYDO_PASSWORD_SIGNUP`). Scope: login, sign-up, change password in Settings.
  **Why:** it works on any instance, without an identity provider.
- **One password for login and unlock, Bitwarden-style:** the client derives a login key and the key that wraps the master key from the password (Argon2id); the server never sees the password.
  **Why:** fewer moving parts than OPAQUE, and one secret to remember instead of a password and a passphrase.
- **The server hashes the login key with argon2id** (the `argon2` package; established libraries only, no crypto code of our own) and checks it like any login.
- **Changing the password ends the user's other sessions.**
  **Why:** whoever knew the old password shouldn't stay logged in. Those devices have to unlock again, which is acceptable for a rare action.
- **A forgotten password is reset with a one-time link by email** (instances with SMTP; otherwise the admin runs `cli.js set-password`). The link holds the token in its fragment, works for an hour, and the request looks the same whether the account exists or not. Then the recovery key (or a passkey that unlocks) opens the data once; see [A password reset asks for the recovery key first](a-password-reset-asks-for-the-recovery-key-first-or-starts.md).
  **Why:** the server can't re-wrap the master key, so the email only proves who you are; it can't give back the data.
