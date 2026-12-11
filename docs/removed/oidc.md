# Single sign-on (OIDC), as it was before its removal

Ensydo had OpenID Connect login ("single sign-on") from its first version until it was taken out
([why](../decisions/no-single-sign-on.md)). This page keeps how it worked, so it can come
back if self-hosters ask for it.

**Getting the code back:** it was removed in one commit, `git log --grep "remove single sign-on"`
(subject "refactor(auth)!: remove single sign-on"). Every file below is in its parent:
`git show <commit>^:<path>`, or `git diff <commit> <commit>^` for the whole removal. The empty
tables and columns were dropped by later migrations (see [The database](#the-database)).

## How it worked

- **Login flow** (`apps/server/src/routes/auth.ts`, `startLogin` and `GET /api/auth/callback`;
  `apps/server/src/auth.ts` `oidcClient`): the authorization code flow with PKCE, run by the
  server with [`openid-client`](https://github.com/panva/openid-client) (v6). `GET` or `POST
/api/auth/login?provider=<id>` discovered the provider lazily (the server started while the IdP
  was down), put the PKCE verifier, the state and what the login was for into a signed 10-minute
  cookie `ensydo_login` (path `/api/auth`, signed with `ENSYDO_COOKIE_SECRET` or a per-process
  random secret), and redirected with scope `openid email profile`. The callback traded the code,
  read the email, `email_verified`, name and picture from the ID token or, if it lacked them, the
  userinfo endpoint, upserted the user by `(issuer, sub)` and started a session (cookie on the web;
  for the apps a one-time code in the redirect, traded at `POST /api/auth/app-token` with the
  secret whose hash came as `app=`; the same mechanism the browser hand-off still uses).
- **Users:** an OIDC account was a `users` row with `oidc_issuer` = the issuer URL and `oidc_sub`
  = the provider's `sub`. Password users (`'password'`, the email) and agents (`'agent'`) used
  those two columns as their login key too; today accounts are found by `email_hmac` and agents by
  `owner_id`.
- **Several providers:**
  `ENSYDO_OIDC_*` was provider `oidc`, `ENSYDO_OIDC_2_*`, `_3_`, … were `oidc-2`, …, in that order
  on the login screen; all shared the callback, and the login cookie said which one. `GET
/api/auth/methods` listed them (`oidc`, `oidcName`, `providers: [{ id, name, inviteOnly,
private }]`).
- **Sign-up policy:** per provider `ENSYDO_OIDC_SIGNUP` = `open` (default: anyone with an account
  there) or `invite` (a first login created an account only with an admin's invitation token in the
  login state, used up in the account's transaction; `?login_error=invite_only` /
  `invalid_invite`). `ENSYDO_OIDC_PRIVATE=true` showed the provider only on the login screen, never
  on sign-up or invitation screens. The setup token (`ENSYDO_SETUP_TOKEN`) worked through OIDC too.
  The join page started an OIDC login with a form POST to `/api/auth/login` carrying `invite`, so
  the token never landed in a URL.
- **Linking and unlinking** (Settings › Sign-in, `LinkedAccounts.svelte`): a signed-in user could
  link more identities (a POST to `/api/auth/login` with `link=1`, only within 10 minutes of a
  sign-in, with `prompt=select_account`), stored in `user_identities` and mailed as a sign-in
  change (`signInAdded`). Never by matching emails. An identity of another account couldn't be
  linked. `GET /api/identities` listed them (the account's own first, `id: null`), `DELETE
/api/identities/:id` removed a linked one. Linking was web only.
- **Leaving single sign-on** (`AdoptPassword.svelte`, `POST /api/auth/password/adopt`,
  `apps/server/src/email-change.ts` `adoptPassword`): Unlink on the account's own provider turned
  it into a password account: the current passphrase, a code mailed with purpose `adopt` (or a
  recent sign-in without SMTP), then the login slot replaced the passphrase slot and the row became
  `('password', email)`.
- **Unlocking:** OIDC gives the client no secret, so these accounts chose a separate
  **passphrase** at setup (a passphrase slot in the key blob, Argon2id, next to the recovery slot)
  and typed it once per device on the unlock screen (or used a passkey, another device or the
  recovery key). Password accounts unlock with the password's login slot instead; that stays.
- **Re-authentication** ("Confirm it's you", [decision](../decisions/re-authentication-for-sign-in-changes-a-notice-email.md)):
  besides password and passkey, a POST to `/api/auth/login` with `reauth=1` asked the provider to
  sign in again (`prompt=login`, `max_age=0`); the ID token's `auth_time` had to be within 2
  minutes (`freshProviderAuth`, `PROVIDER_REAUTH_MS`), else `?link_error=reauth_stale`.
- **Email verification:** the provider's `email_verified` claim counted, unless it was explicitly
  false and `ENSYDO_EMAILS_VERIFIED=false` (then the account confirmed its address with a code,
  purpose `confirm`, which stays for old unconfirmed accounts).
- **Profile name and picture:** at each login the server took the name and fetched the picture
  (`oidcProfileFrom`, `fetchPicture`: 1 MiB, 5 s, 5 redirects, only public addresses except the
  providers' own hosts) and kept them with the session (`sessions.oidc_profile`) and the picture
  URL (`users.oidc_picture`) until the client had put them into the encrypted profile
  (`profiles.svelte.ts`, record fields `nameFromOidc`, `avatarFromOidc`, `avatarHash`; these fields
  stay in the record schema because stored profiles have them) and said so (`DELETE
/api/me/oidc-profile`); `GET /api/me/oidc-picture` re-fetched it so the app could follow a changed
  picture. `/api/me` said `oidcProfile`, `oidcPicture`.
- **Admin:** Settings › Server's account list showed the provider names as sign-in methods
  (`listAccounts` with `user_identities`).
- **Android, desktop, extension:** they started the same login in the system browser with
  `app=<challenge>&app_state=…` (`apps/web/src/lib/native/login.ts`) and got the code back through
  the App Link `/api/auth/app-callback`, the `com.ensydo.app://auth` scheme, the desktop's loopback
  port or `/api/auth/app-done` (all still used by "Continue with the browser"). Invitations
  couldn't go through SSO in the app (they'd be in a URL): its button opened the browser's join
  page.

## Configuration

| Variable                    | Meaning                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `ENSYDO_OIDC_ISSUER`        | Issuer URL, e.g. `https://id.example.com`                                          |
| `ENSYDO_OIDC_CLIENT_ID`     | The client registered at the provider                                              |
| `ENSYDO_OIDC_CLIENT_SECRET` | Only for a confidential client (public clients use PKCE alone)                     |
| `ENSYDO_OIDC_NAME`          | Name on the button ("Continue with <name>"); unset: "Log in with single sign-on"   |
| `ENSYDO_OIDC_SIGNUP`        | `open` (default) or `invite`                                                       |
| `ENSYDO_OIDC_PRIVATE`       | `true`: login screen only                                                          |
| `ENSYDO_OIDC_<n>_…`         | The same for provider n ≥ 2                                                        |
| `ENSYDO_PASSWORD_LOGIN`     | Password login on/off (default on; at least one of OIDC and password had to be on) |
| `ENSYDO_COOKIE_SECRET`      | Signed the login cookie; the same on every instance                                |

**Provider setup** (from the README): at the provider, add a client (e.g. `ensydo`) with the
callback URL `https://<your Ensydo host>/api/auth/callback`, mark it a **public client**, copy its
ID into `ENSYDO_OIDC_CLIENT_ID` and set `ENSYDO_OIDC_ISSUER` to the provider's URL. Any provider
with the authorization code flow and PKCE worked (Pocket ID, Authelia, Authentik, Keycloak,
Kanidm, Zitadel, Google); the site's self-hosting guide had a page for it
(`apps/site/src/content/docs/docs/self-hosting/sign-in.mdx`).

## The database

- `users.oidc_issuer`, `users.oidc_sub` (migration 001; later also the login key of password and
  agent rows). Migration 053 drops `oidc_sub` (its keyed copy `oidc_sub_hmac` came with 049);
  `oidc_issuer` is no longer written.
- `users.oidc_picture` (010) and `sessions.oidc_profile` (009): unused since the removal.
- The table `user_identities` (017: `user_id`, `issuer`, `sub`, `email`, unique `(issuer, sub)`):
  dropped by migration 053, which refuses to run while it still holds rows.

## Development and tests

- `apps/server/dev/mock-oidc.ts`: a mock provider (`oidc-provider` with dev interactions): any
  login name, email `<name>@example.test`, names starting with `unverified` got
  `email_verified: false`, `pic…` a picture; a header made it answer like a lazy provider that
  ignores `prompt=login`. `pnpm dev` ran it on 9401 behind Vite's `/mock-oidc` proxy ("log in with
  any name"), the e2e server on 9400, `dev/compose.e2e.yaml` as the `mock` service.
- E2E: `setUp` and `anotherDevice` (`apps/web/e2e/helpers.ts`) signed in through the mock's login
  form (`ssoLogin`); `ssoWay` found the button. Specs on SSO: `adopt-password.spec.ts`, parts of
  `identity-reset`, `reauth`, `signin`, `settings`, `sharing`, `app-handoff`.
- Server tests: `config.test.ts` (provider parsing), `oidc-picture.test.ts`, `auth.test.ts`,
  `password.test.ts` (adopt), `security.test.ts`, `admin.test.ts`, `setup-token.test.ts`,
  `email-change.test.ts`, `reauth.test.ts`.

## Files involved

Server: `src/routes/auth.ts`, `src/auth.ts`, `src/config.ts`, `src/env.ts`, `src/env-reference.ts`,
`src/email-change.ts`, `src/routes/me.ts`, `src/routes/context.ts`, `src/invitations.ts`,
`src/routes/admin.ts`, `src/routes/passkeys.ts`, `src/routes/api-keys.ts`, `src/routes/agents.ts`,
`src/app.ts`, `dev/mock-oidc.ts`, `dev/e2e-server.ts`, `.env.development`, `package.json`
(`openid-client`, `oidc-provider`, `dev:oidc`). Core: `src/protocol.ts` (`AuthMethods`, `Me`,
`OidcProfile`, `IdentityInfo`). Web: `LoginScreen.svelte`, `auth/MoreWays.svelte`,
`LinkedAccounts.svelte`, `AdoptPassword.svelte`, `ReauthDialog.svelte`, `ProfileSettings.svelte`,
`ServerInvitations.svelte`, `PassphraseScreen.svelte`, `lib/api.ts`, `lib/reauth.svelte.ts`,
`lib/native/login.ts`, `lib/app/profiles.svelte.ts`, `lib/app/records.ts`,
`lib/app/account.svelte.ts`, `routes/dev/account`, the `login_sso*`, `linked_*` and
`adopt_password_*` messages. Elsewhere: `README.md`, `.env.example`, `dev/compose.e2e.yaml`,
`deploy/scaleway`, `docs/architecture/auth.md`, the site's sign-in page.
