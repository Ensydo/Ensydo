# The black-box API suite

Tests of the server's HTTP API that only talk to a running server: plain requests against a base
URL, no database, no app object, no server code. The Rust server's own tests
(`crates/ensydo-server/tests`, `src/**`) can reach inside the server and stay the place for that;
this suite says what any server must answer (api.yml runs it against the Rust server's image).

What it knows of the server is what a client knows: the routes, the wire format
(`@ensydo/kernel`), and the mail the server sends, read through Mailpit's API. Accounts are made
through sign-up (with the mailed code), each test client comes from an address of its own
(`X-Forwarded-For`, which the servers believe from a private address), and every address is new
per run, so a run needs no fresh database.

## Running it

CI: `.github/workflows/api.yml`, on pull requests that touch the server, the core or the image,
and every night. It builds the image, starts the stack and runs the suite; the job summary has
the pass share and the routes no test calls yet.

By hand, with Docker:

```sh
docker build -t ensydo:api .
ENSYDO_IMAGE=ensydo:api docker compose -p ensydo-api -f dev/compose.e2e.yaml \
  -f crates/ensydo-server/ts-tests/api/compose.yaml up -d --wait ensydo ensydo-billing ensydo-creem mailpit
API_BASE_URL=http://localhost:8080 API_BILLING_URL=http://localhost:8085 \
  API_CREEM_URL=http://localhost:8087 API_CREEM_SECRET=api-suite-webhook-secret \
  API_MAILPIT_URL=http://localhost:8025 pnpm --filter @ensydo/server-tests test:api
docker compose -p ensydo-api -f dev/compose.e2e.yaml -f crates/ensydo-server/ts-tests/api/compose.yaml down -v
```

Against any other server, set the variables to it:

| Variable                 | What                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `API_BASE_URL`           | The server, at its `APP_URL` (below)                                                    |
| `API_MAILPIT_URL`        | Mailpit's web API, where the server's mail goes                                         |
| `API_BILLING_URL`        | Optional: the same database with `BILLING=sandbox`; without it, those tests are skipped |
| `API_CREEM_URL`          | Optional: with `BILLING=creem`; `API_CREEM_SECRET` is its `CREEM_WEBHOOK_SECRET`        |
| `API_SERVER_MAILPIT_URL` | Mailpit as the server reaches it, for calendars (default `http://mailpit:8025`)         |

The server at `API_BASE_URL` runs as `dev/compose.e2e.yaml` with the suite's `compose.yaml` sets
it up: SMTP to Mailpit, open password sign-up (`PASSWORD_SIGNUP=open`) without verified emails
(`EMAILS_VERIFIED=false`), finding people by email (`USER_DISCOVERY=on`), a high
`AUTH_MAILS_PER_HOUR`, `MAX_FILE_MB=1` and `QUOTA_MB=3`, Mailpit's host in `CALENDAR_ALLOW_HOSTS`,
billing off, and `X-Forwarded-For`
believed from the suite's address (every client sends its own, for the rate limits). The billing
servers share its database.

## Writing tests

- `client.ts`: `Client` (cookies, `json`, MessagePack for `/api/sync/*`, `upload` for bodies the
  server answers early), `loggedIn`, `signUp`, the mail helpers. `spaces.ts`: users with keys,
  records, push and pull, `addMember` (invite and accept, as the apps do), server-sent events.
- A test asserts only what a client sees: statuses, bodies, headers, mail. What needs the
  database or the clock (a session that expired, a row encrypted at rest) goes in the server's
  own tests.
- Every route call is noted; the summary (`reporter.ts`) lists the server's routes (its
  `.route("METHOD /path", …)` calls) no test calls.
