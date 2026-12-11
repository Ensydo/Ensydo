# Sign-up has one password field, with an eye

Sign-up and the password reset ask for the password once, with a show/hide button on every
password and passphrase field, instead of a "Repeat password" field.

**Why:** password managers generate and fill the password anyway, a typo can be checked by showing
it, and it's one field less on a phone. A mistyped password still isn't fatal: the reset by email
plus the recovery key gets the data back.

- Starting to sync from local mode saves the recovery key in the same flow (no detour through
  Settings first).
- Right after setup, a passkey is offered (as after unlocking a new device), as an extra way in.
