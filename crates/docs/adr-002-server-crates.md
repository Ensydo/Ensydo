# ADR 002: the Rust server's crates

Status: **accepted** for the foundation (task Mw0CsPOL); the rows marked _later_ are the plan
for the route groups that follow and get settled in their pull requests.

## Context

`crates/ensydo-server` ports `apps/server` (Hono on Node, Postgres through postgres.js). It
serves the same API over the same schema: `apps/server/migrations` are compiled in and run as
they are, with the same `schema_migrations` table and checksums, so the switch needs no data
migration. The black-box API suite (`apps/server/test/api`) is the bar.

The server isn't the core: it may do IO, so it may use the runtime and network crates
`deny.toml` keeps out of the core (they're allowed only under `ensydo-server`, through its
`wrappers`). The other guardrails hold: no `unsafe`, no panics, one version of each crate,
AGPL-compatible licenses, no OpenSSL or libsodium bindings, data crypto from RustCrypto (as in the core), and `ring` only as rustls's provider for TLS.

## Decisions

| Need                    | Crate                                                                 | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP                    | `axum` 0.8 on `hyper` 1, `tower-http` (CORS, limits)                  | The tokio ecosystem's standard stack; middleware as tower layers maps onto Hono's `.use()` chain; extractors give typed bodies. Default features off (HTTP/1 only, as @hono/node-server).                                                                                                                                                                                                                                                                                                   |
| Runtime                 | `tokio`                                                               | What axum and the Postgres client run on.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Postgres                | `tokio-postgres` + `deadpool-postgres`                                | Plain SQL with parameters, like postgres.js: the TS queries port line by line. `batch_execute` runs a migration file as postgres.js' `unsafe()` does; the connection's message stream carries LISTEN/NOTIFY for the change feed. No database at build time (sqlx's checked queries need one, or committed query data). sqlx would pull in a second `sha2` generation besides.                                                                                                               |
| The data key            | RustCrypto `hkdf`, `hmac`, `aes-gcm`                                  | data-key.ts' HKDF-SHA-256, HMAC-SHA-256 and AES-256-GCM, on the kernel's `sha2` 0.11; tests check them against Node's `crypto` byte for byte.                                                                                                                                                                                                                                                                                                                                               |
| Session tokens, hashes  | `sha2`, `base64ct`, `getrandom`                                       | Already in the workspace; the OS's randomness through one module (`random.rs`).                                                                                                                                                                                                                                                                                                                                                                                                             |
| URLs                    | `url`                                                                 | WHATWG URLs, as `new URL()` parses APP_URL and the other settings.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Logs, spans             | `tracing`, `tracing-subscriber`                                       | Structured logs; spans named as the TS server's.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Login passwords         | `argon2` (workspace)                                                  | auth.ts' argon2id hashes are PHC strings that verify across both servers.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Mail                    | `lettre` (SMTP, tokio)                                                | The one maintained async SMTP client; nodemailer's job. Without TLS for now (see the TLS row): plain SMTP only, and the mails' text and HTML are byte for byte the TS server's (`fixtures/mails.json`). Its `quoted_printable` dependency is 0BSD, which `deny.toml` allows.                                                                                                                                                                                                                |
| TLS (_later_)           | `rustls`                                                              | SMTP over TLS, Postgres TLS (DATABASE_CA), outbound HTTP. With the `ring` provider: the ban on `ring` is for the core and the shells (pure-Rust builds for wasm32 and Android, one crypto family that matches libsodium), not for the server's TLS, so `ring`'s `wrappers` in `deny.toml` gain the rustls path when TLS comes in. No OpenSSL; `aws-lc-rs` only on a concrete need; not `rustls-rustcrypto` (experimental). Until then the server refuses TLS settings with a clear message. |
| WebAuthn (_later_)      | `coset` + RustCrypto `p256`, `ed25519-dalek`, `rsa`                   | `webauthn-rs` needs OpenSSL. simplewebauthn's checks (COSE keys, the counter, the origin) are ported against its fixtures.                                                                                                                                                                                                                                                                                                                                                                  |
| S3 (_later_)            | `rusty-s3`                                                            | Signs requests only (SigV4 on RustCrypto); the HTTP client is ours. The AWS SDK is far heavier and on `aws-lc-rs`.                                                                                                                                                                                                                                                                                                                                                                          |
| Web push (_later_)      | open                                                                  | RFC 8291 needs P-256 ECDH and AES-128-GCM; the `web-push` crate needs OpenSSL. Either a crate on RustCrypto or the route group's own careful port with RFC vectors.                                                                                                                                                                                                                                                                                                                         |
| OpenTelemetry (_later_) | `opentelemetry`, `opentelemetry-otlp` (HTTP), `tracing-opentelemetry` | The same OTLP endpoints and span names as `telemetry.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Consequences

- `deny.toml` allows `tokio`, `hyper` and `mio` under the server's crates only; two duplicates are
  skipped with their reasons (`fallible-iterator` 0.2: the Postgres client's, never in a build with
  the native store's 0.3; `wasi` 0.11: mio's on WASI only).
- Shared with the core: `ensydo-types` (the KDF parameters a login carries) and `ensydo-kernel`
  (`acceptable_login_kdf`, the same check the clients make), not copies.
- A route group that needs a crate from the _later_ rows adds it in its pull request, with the
  reason there and a line here.

## Known differences from the TS server

Accepted for now; each is fixed when a route that meets it is ported:

- A schema error's 400 body is `{"success":false,"issues":[{"kind":"schema","message":…}]}`,
  not valibot's full issue list. No client reads `issues`.
- A cross-origin cookie write that is also over 64 KiB gets 403 (origin check first), TS 413.
- `ENSYDO_DATA_KEY` in base64 with non-zero trailing bits (which Node accepts) is refused.
  Generated keys never have them.
- Cookie values aren't `decodeURIComponent`-ed: session tokens are base64url.
- A feedback screenshot in base64 with non-zero trailing bits (which Node decodes) is a 400.
  Browsers never write one.
- The feedback inbox's admin-only routes (`reply`, `status`) refuse a non-admin at the policy
  gate (403 `not_admin`, also with feedback off; an admin's API-key session 403 `api_key`), where
  TS answers 404 with feedback off and 403 `not_allowed` otherwise.
- A lone UTF-16 surrogate in a JSON body (`\ud83d` without its pair, which `JSON.parse` takes)
  is read as U+FFFD, what Node's UTF-8 makes of it when it seals or logs the text. Stored device
  info keeps it in TS and answers it back; Rust answers U+FFFD.
- JSON that `JSON.parse` reads but serde_json doesn't is a 400 `Malformed JSON`: numbers past
  `f64` (`1e400`, Infinity in TS) and nesting deeper than 128.
- A chunked body (no content-length) over 64 KiB sent signed out to a route with the default limit
  is a 401; TS reads the stream first and answers 413.
- The feedback backfill (`backfillFeedback`, sealing rows from before 054) isn't ported: the
  Rust routes read only the sealed columns.
- The limits TS keeps in memory (feedback, usage, client errors) count per Rust process too, apart
  from the TS server's.
- `ENSYDO_DATABASE_CA` and an `sslmode` that asks for TLS aren't served yet: the server refuses to
  start rather than connect without TLS.
- Not ported yet, and refused rather than let through: invitations and pending shares' sign-up
  links (`invalid_invite`), the setup link (with `SETUP_TOKEN` set, sign-up answers
  `signup_disabled`), and two-step sign-in (an account with it on gets 501 `not_ported` at
  login). With `BILLING` on the server doesn't start (`/api/me`'s quota needs the plans).
- Removing an agent tells the members of its lists' other devices through Postgres NOTIFY only
  (as events.ts tells the other server processes); the wake pushes to sleeping phones that the
  TS server's change feed sends aren't ported yet.
- A new agent or API key doesn't email its owner yet: auth.ts `signInAdded` comes with the rest
  of auth, and the agents' and API keys' routes call it once it's there.
- `PUT /api/agents/:id/feedback` is gated as the policy table says (`admin`) before its path and
  body are read: a person who isn't an admin gets 403 `not_admin` whatever they send, where TS
  first answers a malformed id (404) or body (400).
- Base64 in bodies (valibot's `v.base64()`) is checked with the ASCII alphabet: valibot's
  case-insensitive Unicode regex also takes `ſ` (U+017F) and `K` (U+212A) as letters, which no
  client sends; Rust answers 400 to them.
