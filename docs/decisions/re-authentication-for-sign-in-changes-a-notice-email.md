# Re-authentication for sign-in changes, a notice email, sessions end after a year

With only a session (an unlocked phone for a minute, a leaked Bearer token) someone could add
their own passkey, which outlives a password change, or overwrite the key blob.

- **A fresh sign-in within 10 minutes** (`REAUTH_MS`, `sessions.authed_at`) for adding a passkey
  (`/passkeys/options`, `/passkeys`) and replacing the key blob (`PUT /keys` with `rev` > 0;
  creating it, rev 0, is part of setting up). A sign-in sets it (password, passkey, a reset link),
  so a change right after signing in asks nothing. Sessions handed on (the app from the browser)
  and API-key sessions never count. Re-checking: `POST /auth/password/verify` or
  `POST /session/reauth/passkey` (one of the user's own passkeys). The app shows one "Confirm it's
  you" dialog for all of them (`reauth.svelte.ts`) and runs the change again.
  **Why:** a session alone can't add a way in that outlives it. Sessions from before the column
  (null) keep working and are asked once: no mass logout.
- **An email when a sign-in method is added** (a passkey), with the device's coarse name and how
  the account signs in now. **Not done:** a password change doesn't remove recently added
  passkeys: with the re-check an attacker can't add them, and removing the user's own would
  surprise them; the email is how they notice one they didn't add.
- **Sessions slide** (180 days from the last use) **but end 365 days after they were made**
  (`SESSION_MAX_DAYS`).
