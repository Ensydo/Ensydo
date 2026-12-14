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

| Need                    | Crate                                                                 | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP                    | `axum` 0.8 on `hyper` 1, `tower-http` (CORS, limits)                  | The tokio ecosystem's standard stack; middleware as tower layers maps onto Hono's `.use()` chain; extractors give typed bodies. Default features off (HTTP/1 only, as @hono/node-server).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Runtime                 | `tokio`                                                               | What axum and the Postgres client run on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Postgres                | `tokio-postgres` + `deadpool-postgres`                                | Plain SQL with parameters, like postgres.js: the TS queries port line by line. `batch_execute` runs a migration file as postgres.js' `unsafe()` does; the connection's message stream carries LISTEN/NOTIFY for the change feed. No database at build time (sqlx's checked queries need one, or committed query data). sqlx would pull in a second `sha2` generation besides.                                                                                                                                                                                                                                                                                                                                                                                                               |
| The data key            | RustCrypto `hkdf`, `hmac`, `aes-gcm`                                  | data-key.ts' HKDF-SHA-256, HMAC-SHA-256 and AES-256-GCM, on the kernel's `sha2` 0.11; tests check them against Node's `crypto` byte for byte.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Session tokens, hashes  | `sha2`, `base64ct`, `getrandom`                                       | Already in the workspace; the OS's randomness through one module (`random.rs`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| URLs                    | `url`                                                                 | WHATWG URLs, as `new URL()` parses APP_URL and the other settings.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Logs, spans             | `tracing`, `tracing-subscriber`                                       | Structured logs; spans named as the TS server's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Login passwords         | `argon2` (workspace)                                                  | auth.ts' argon2id hashes are PHC strings that verify across both servers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Mail                    | `lettre` (SMTP, tokio)                                                | The one maintained async SMTP client; nodemailer's job. Without TLS for now (see the TLS row): plain SMTP only, and the mails' text and HTML are byte for byte the TS server's (`fixtures/mails.json`). Its `quoted_printable` dependency is 0BSD, which `deny.toml` allows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| TLS                     | `rustls` with `ring`                                                  | Outbound HTTPS now (`outbound.rs`); SMTP over TLS and Postgres TLS (DATABASE_CA) later. With the `ring` provider: the ban on `ring` is for the core and the shells (pure-Rust builds for wasm32 and Android, one crypto family that matches libsodium), not for the server's TLS, so `ring`'s `wrappers` in `deny.toml` are rustls and rustls-webpki, and those (with tokio-rustls, hyper-rustls and hyper-util) are banned in turn outside the server. rustls 0.23 marks its `ring` provider deprecated in favour of a post-quantum default on `aws-lc-rs`; that's a C library with a larger build, so `ring` stays until a concrete need. No OpenSSL; not `rustls-rustcrypto` (experimental). Until SMTP and Postgres get it, the server refuses those TLS settings with a clear message. |
| Outbound HTTP           | `hyper-util`'s client, `hyper-rustls`, `rustls-native-certs`          | outbound.ts' job: calendars, link titles, releases, telemetry, S3 and Web Push. On the hyper the server already runs, so no second HTTP stack (`reqwest` brings its own defaults and features). The CA certificates are the system's (the image's Debian bundle): `webpki-roots` is CDLA-Permissive-2.0, which `deny.toml` doesn't allow. User-given URLs go through a resolver that refuses private addresses, as `outbound.ts` does.                                                                                                                                                                                                                                                                                                                                                      |
| Fetched pages           | `zlib-rs`, `brotli-decompressor`, `encoding_rs`, `fancy-regex`        | Calendars and link titles (calendar.rs, link_title.rs) decompress as Node's zlib streams do (gzip, deflate, br), counting the limit in decompressed bytes, and a page decodes in its charset as `TextDecoder` reads it (the WHATWG encodings). All pure Rust; zlib-rs and fancy-regex are the kernel's already.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| WebAuthn                | `ciborium` + RustCrypto `p256`, `ed25519-dalek`, `rsa`                | `webauthn-rs` needs OpenSSL. The server only reads three COSE key types (EdDSA, ES256, RS256), so plain CBOR (`ciborium`) is enough; `coset` would add types for nothing. simplewebauthn's checks (the client data, the authenticator data, the counter, the origin) are ported in `webauthn.rs`, with an RS256 vector the library verified.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| S3                      | `rusty-s3`                                                            | Signs requests only (SigV4 on RustCrypto); the HTTP client is ours. The AWS SDK is far heavier and on `aws-lc-rs`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Web push                | RustCrypto `p256` (`ecdh`, `ecdsa`), `hkdf`, `aes-gcm`                | The VAPID key pair as web-push writes it, and sending: RFC 8291's `aes128gcm` payload encryption (P-256 ECDH, HKDF, AES-128-GCM; push/ece.rs, tested on the RFC's example) and the ES256 VAPID JWT, on the outbound client. Our own port on RustCrypto rather than the `web-push` crate, which needs OpenSSL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Google service account  | RustCrypto `rsa` (`encoding`, `pkcs1v15`, `getrandom`)                | The service account's OAuth token (`google_auth.rs`, google-auth-library's JWT sign-in): RS256 (RSASSA-PKCS1-v1_5, SHA-256) over the JWT, from the key's PEM (PKCS#8, or PKCS#1 as Node reads too). For FCM wakes, later Play billing. `rsa` 0.10 has the fix for RUSTSEC-2023-0071. Checked against Node's `crypto` (the same signature for the same JWT).                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| OpenTelemetry (_later_) | `opentelemetry`, `opentelemetry-otlp` (HTTP), `tracing-opentelemetry` | The same OTLP endpoints and span names as `telemetry.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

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

- Passkey registration: an attestation statement in a format other than `none` (`packed`, `tpm`,
  ...) is accepted without checking its certificates, where simplewebauthn verifies them. The
  options ask for `none` and neither server keeps the attestation. An ES256 key must be on P-256
  (the library would also take P-384 and P-521 with alg -7), with a strict DER signature (its
  ASN.1 reader also takes non-minimal integers), and ML-DSA-44 keys (which the library takes on
  a Node with post-quantum support) are refused. The options ask for none of these.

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
- `DELETE /api/admin/users/:id` answers 501 `not_ported` until deleting an account is ported.
- Admin changes to a free plan don't tell the person's devices at once (the live feed isn't
  ported yet): they see the plan at their next `/api/me`.
- A free plan's `until` that valibot passes but JavaScript's `Date` can't read (`T…+01` without
  minutes, a space before the offset after `T`) is a 400; TS answered 500. The rest is read as `Date`
  reads it (days past the month's end, offsets to 23:59), but not its fallback parser's quirks:
  `0000-01-01 00:00:00Z`, with a space, is year 0 here and 2000 in TS.
- The limits TS keeps in memory (feedback, usage, client errors) count per Rust process too, apart
  from the TS server's.
- `ENSYDO_DATABASE_CA` and an `sslmode` that asks for TLS aren't served yet: the server refuses to
  start rather than connect without TLS.
- Not ported yet, and refused rather than let through: a password reset that starts over with
  stored data (it deletes the account's data, accounts.ts `deleteAccount`) answers 501
  `not_ported` before the link is used up, until account deletion is ported (3bfigZmu). With
  `BILLING` on the server doesn't start (`/api/me`'s quota needs the plans).
- Deleting an account can't cancel a subscription (the billing providers aren't ported): one
  that is still live outside the sandbox, or owes a refund, refuses with 409
  `billing_unreachable`, as the TS server does when its provider can't be reached.
- A JSON body that is an array gets 400. valibot's `v.object` takes an array as an object
  without its keys, so TS reads `[]` as `{}` (on `POST /api/me/delete` that's 401
  `invalid_credentials`). No client sends one.
- Changes wake sleeping phones (`onChange`, `changes::notify` and the sync push). The change's
  author (`by`, high urgency for anyone else) is the pusher, or the user of the session that made
  it; the two TS calls that name an author without a session (sharing a list, inviting to a group)
  wake at normal urgency until they call `changes::notify_by`.
- A setup token still set once an admin exists isn't warned about at startup.
- `PUT /api/agents/:id/feedback` is gated as the policy table says (`admin`) before its path and
  body are read: a person who isn't an admin gets 403 `not_admin` whatever they send, where TS
  first answers a malformed id (404) or body (400).
- Push sends reminders (Web Push and email) and wakes phones over UnifiedPush and FCM
  (`crate::push`; FCM as wake.ts `fcmSender`, with an access token from `google_auth`, a port of
  google-auth-library's service-account sign-in). A service account key that can't be read doesn't
  stop the server (TS only fails at the first send): a warning at startup, and FCM devices are
  skipped and keep their subscription. The token request has its own 10 s limit (TS has none) on
  top of the 15 s of the FCM request itself.
- A calendar fetch or link title whose client hangs up stops at once and frees its place among
  the user's four at a time; TS finishes the fetch first. Their connections are pooled per host
  (each checked for a private address when it connects), where TS opens a fresh one per request.
- Without readable CA certificates every calendar fetch and link title is `unreachable`, plain
  http included; TS still fetches http.
  The release routes answer 502 `unavailable` then (with `ANDROID_RELEASES` set).
- A path parameter that doesn't percent-decode (`%FF`) is a plain-text 400 from axum's `Path`,
  where Hono goes on with it as it came. The release routes read theirs as Hono does
  (`routes::params::hono_param`), and so does the telemetry forward; the other routes don't yet.
- The telemetry forward doesn't follow a collector's redirect (502), where fetch does; without
  readable CA certificates it answers 502 too. It sends none of fetch's default headers
  (`user-agent: node`, `accept`, ...), and the configured ones in name order. A client's OTLP
  that `JSON.parse` reads but serde_json doesn't (nesting deeper than 128, a number past the
  double range such as `1e400`) is a 400 `bad_request`; a lone surrogate escape goes on as
  U+FFFD, where TS keeps it. An unknown signal with a declared length over 512 KiB is a 413
  (the length is checked before the handler), where TS answers 404.
- Base64 in bodies (valibot's `v.base64()`) is checked with the ASCII alphabet: valibot's
  case-insensitive Unicode regex also takes `ſ` (U+017F) and `K` (U+212A) as letters, which no
  client sends; Rust answers 400 to them.
- A sync body (`/api/sync/pull`, `push`, `forget`) over its limit and not sent as MessagePack gets
  413 (the gate's body limit first), TS 415. The sync rate limits are per process, as in TS.
- Without billing, no account is on the attachments trial's smaller quota (`TRIAL_FILES_MB`).
- S3 requests are signed in the query (rusty-s3's presigned URLs, valid 5 minutes to start), not
  in an `Authorization` header as aws4fetch signs them; S3, R2 and MinIO take both.
