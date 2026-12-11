# No single sign-on

OIDC login ("single sign-on", any provider) is removed entirely. People sign in with email and
password, and add passkeys; the browser hand-off to the apps, API keys and agents stay. How it
worked, with the commit to restore it from: [removed/oidc.md](../removed/oidc.md).

- **Why:** with end-to-end encryption, single sign-on only signs in to the server: people still
  need a separate passphrase to unlock their data, so it's two steps where email and password is
  one. Ente, Proton and others don't offer it either. It was a lot of auth surface: several
  providers, linking, leaving single sign-on, provider re-checks, provider pictures, the mock
  provider in development and the tests. If self-hosters ask for it, it can come back.
- **`ENSYDO_PASSWORD_LOGIN` is gone:** it only existed so that one of the two ways could be
  turned off; password login is always on. `ENSYDO_COOKIE_SECRET` is gone with the login
  cookie it signed. The server ignores old `ENSYDO_OIDC_*` settings and says so at startup.
- **The leftover tables and columns go by expand and contract:** `user_identities` and
  `users.oidc_sub` were dropped with [the data key](the-data-key.md)'s plain columns;
  `users.oidc_picture`, `sessions.oidc_profile`, `users.oidc_issuer` and `oidc_sub_hmac` are no
  longer read or written (an email change only clears `oidc_sub_hmac`) and are dropped by a later migration, once a release without code that
  names them is live. **Why:** the previous release must keep working during a deploy and after a
  rollback.
