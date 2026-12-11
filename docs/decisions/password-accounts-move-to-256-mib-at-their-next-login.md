# Password accounts move to 256 MiB at their next login

- **Password accounts get their own Argon2id parameters, handed out before login** (`POST /api/auth/password/params {email}` → `{ kdf, labels }`, `users.login_kdf`; null is 64 MiB × 3). New accounts, password changes and resets get `DEFAULT_KDF` (256 MiB × 3, or a device's fallback). An account from before moves at its next password login (or unlock) from a new app: the app derives the keys again and sends the new `authKey` and the login slot wrapped again in one request (`/api/auth/password/strengthen`).
  **Why:** whoever gets the database guesses passwords offline at one Argon2id run per guess (the `authKey` hash and the login slot); 64 MiB was 4× cheaper than passphrase slots. The client derives before the server knows who it is, so the server has to say the parameters first.
- **No grace period:** the old hash goes at once. An app from before (an open tab, an Android bundle not yet updated, an old CLI) gets "wrong password" for a moved account until it updates.
  **Why:** keeping the 64 MiB hash would keep the cheaper guess in the database for that time, and a grace for logins alone wouldn't have let old apps open the moved login slot anyway.
- **An unknown email gets the new default.** That tells an older account (64 MiB until it moves) from a new or unknown email; sign-up's `email_taken` tells as much where sign-up is open.
  **Why:** Bitwarden does the same, and the alternative leaks the other way round until most accounts moved.
- **The answer also says the hash's labels**, so a moved account derives once (Ensydo's labels) instead of twice (todo's too).
  **Why:** two runs at 256 MiB would double the login time on a phone.
- **The client never derives with less than 64 MiB × 3 work from a server** (`acceptableLoginKdf`), and a server without the route (404) means 64 MiB for everyone, as before.
  **Why:** a server mustn't be able to make the client hash the password more cheaply than before; self-hosted servers on an older version keep working with new apps.
