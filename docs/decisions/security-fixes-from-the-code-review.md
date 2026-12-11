# Security fixes from the code review

- **Only verified emails find someone to share with.** With open sign-up anyone could otherwise register another person's address first and receive the invitations meant for them. Whether a typed address counts as verified, or has to be proven with a mailed code, is the server's setting ([Confirming an email is a code, not a link](emails-count-as-verified-unless-the-server-proves-them.md)).
  **Why:** the security code only helps when people compare it; the lookup itself should not hand out squatted addresses.
- **Login throttling per client address and email,** plus looser limits per address and per email, instead of per email only.
  **Why:** per email alone let anyone lock a user out with ten wrong passwords, and didn't slow down trying one password across many emails.
- **A Content-Security-Policy on the web app** (only our scripts, by origin and hash; no framing), plus `nosniff`, `no-referrer`, `X-Frame-Options`. The Android app has one of its own ([The Android app gets a Content-Security-Policy](the-android-app-gets-a-content-security-policy.md)).
  **Why:** an injected script in an end-to-end encrypted app reads the decrypted data and keys.
