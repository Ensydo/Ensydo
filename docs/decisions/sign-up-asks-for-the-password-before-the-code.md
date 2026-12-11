# Sign-up asks for the password before the code

Changes the order of [Account security: email codes and two-step sign-in](account-security-email-codes-two-step-sign-in.md); the code still proves the address before the account exists.

- **Open sign-up is email and password on one screen, then the code mailed to the address, which creates the account, then the recovery key.** The app keeps the password in memory while the code is out and sends it with the code in the sign-up (`POST /api/auth/password/signup {code}`); the code isn't checked on its own first. **Why:** one screen fewer, and the order most apps use. A form with the address and a new password is the one password managers recognise for offering to generate and save a password.
- **Back from the code keeps the address and the password**, so a mistyped address costs no retyping. A wrong or expired code stays on the code screen, to type again. A taken address or a closed sign-up goes back to the first screen with its message; anything else (offline, too many tries) stays on the code screen with the code, since it's still good and asking again would mail a new one. A server that doesn't prove addresses makes the account right on Continue.
- **The server keeps `/api/auth/signup/code/check`** for older apps, though this one doesn't call it. **Why:** old Android builds still sign up through it.
