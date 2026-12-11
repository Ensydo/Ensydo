# Several server instances

The server can run as several instances behind a load balancer (a container that scales horizontally, not serverless).

- **The change feed goes across processes through Postgres `LISTEN/NOTIFY`,** not Redis or a broker. Each process listens on one connection (`ensydo_changes`); a push notifies its own streams directly and NOTIFYs the user IDs (in chunks of 100, under the 8000-byte limit) plus the sending session's ID. Wakes go out only from the process that saw the change.
  **Why:** Postgres is there already; a missed NOTIFY during a reconnect costs nothing, as apps pull when their stream reconnects and every 30 s.
- **Migrations stay at startup by default; `ENSYDO_MIGRATE_ON_START=false` plus `cli.js migrate` for several instances.**
  **Why:** a single instance deploys as before, while a rolling deploy of several instances runs the migration once, before any new instance starts.
- **One `handshakes` table for the short-lived state of multi-request flows** (WebAuthn challenges, device links, agent pairing codes), by `kind`, instead of a table each or sticky sessions. **Why:** same shape (an ID, an owner, a little data, an expiry); sticky sessions would tie a deployment to one kind of load balancer.
- **Limits that guard logins and emails count in Postgres (`rate_limits`), the frequent coarse ones stay per process** (telemetry, client errors, calendar fetches). **Why:** with N instances a per-process login throttle allows N times the guesses; the frequent ones would cost a write per request and only need to stop runaway clients.
- **Attachments in any S3-compatible bucket, signed with `aws4fetch` (pinned), no AWS SDK.** Uploads are still counted and limited on local disk first, then sent with their length (`UNSIGNED-PAYLOAD`, streamed); 5xx and 429 are tried 3 times with a fresh body. CI runs the store checks against RustFS.
  **Why:** R2, AWS and MinIO-likes all speak path-style S3; four operations (put, get, copy, delete) don't justify the SDK, and a signer of our own lacked session tokens and RFC 3986 path encoding and had no known-answer test.
