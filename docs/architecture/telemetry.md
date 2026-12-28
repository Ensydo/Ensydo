# Telemetry

Part of [the architecture](../architecture.md).

Off unless `OTEL_EXPORTER_OTLP_ENDPOINT` or a per-signal `OTEL_EXPORTER_OTLP_{TRACES,LOGS,METRICS}_ENDPOINT` is set (`crates/ensydo-server/src/otel.rs`; the per-signal ones are full URLs, as the OTel spec has them, for backends with a host per signal; a signal with neither isn't sent, also not a client's). Point them at any OTLP/HTTP collector or backend; `OTEL_EXPORTER_OTLP_HEADERS` carries its token, `OTEL_SERVICE_NAME` names the server (default `ensydo`). Then the server
sends over OTLP/HTTP: a span per API request (`@hono/otel`, with `user.id`), the console as logs
(within the request's trace), HTTP and host metrics. Clients load the OpenTelemetry web SDK only
when `GET /api/me` says `telemetry: { available, on }` (`apps/web/src/lib/telemetry.ts`, lazy
`telemetry-otel.ts`), never in the browser extension (neither telemetry nor error reports: its
store listings declare no diagnostics): document load and fetch spans (their `traceparent` continues on the server),
web vitals as histograms, service `ensydo-web`. They post OTLP/JSON to `POST /api/telemetry/v1/{traces,metrics}`,
which needs a login and forwards the body to that signal's endpoint with the server's headers, so the collector's
token never reaches a client. Any account can turn telemetry on, so the server only forwards what
the web app sends: every resource must say `service.name = ensydo-web` (else 400), loses other
`service.*` attributes and gets the sender's `user.id`, within 60 requests and 2 MB per user per
minute (`telemetry.rs` `client_otlp`). Errors keep going through `/api/client-errors` into the server's log
(`client error:` / `client warn:`): uncaught errors, unhandled rejections, `reportError` calls and
everything written with `console.warn`/`console.error`, each distinct message once per page load. Problems
that throw nothing go the same way through `reportProblem` (`client warn:`, with the stack of the
call and a state of counts, flags and short state names only): a new task that may be lost
(`add lost: …`, lib/add-trail.ts, with the add flow's last steps: + pressed, dragged, let go, the
card opened, the save started and settled) and a local edit not done after 8 s
(`edit stuck`).
They go only from users who turned on Send diagnostics (lib/report.ts `ensydo:error-reports`, set by
lib/telemetry.ts with the telemetry itself; the service worker hands its errors to an open page),
and the server drops everyone else's, older clients' too (the app
sends nothing by default; [why](../decisions/error-reports-only-with-send-diagnostics-on.md)). They are anonymous (not tagged with the user, and in no trace: the app's fetch spans leave them out, lib/telemetry-scrub.ts `UNTRACED_URLS`, and the server logs them outside the request's trace) and redacted on
both sides (`@ensydo/kernel/redact`: no URL queries, emails, IDs, list, filter and task codes or tag
names in paths, tokens or long quoted values; console arguments other than strings and errors
become their type). Development diagnostics
(`reportDev`, level `info`, `client info:`) are sent only from devices with Settings → Developer
unlocked and its Send diagnostics on (default on there). They are tagged with the user, so the
server logs them only for a signed-in user who wants telemetry: the console also lands in
`docker logs`, which an opt-out can't reach. (The copy that goes out as a log has the user's ID
blanked like every other UUID, see below.)

The choice is per user (`users.telemetry`, null until they choose, then `ENSYDO_TELEMETRY_DEFAULT`),
switched in Settings → General (`PUT /api/me/telemetry`). Off: the client stops, the endpoint
answers 403, and the server drops the spans and logs of that user's requests (tracked per request,
since several requests can share one client trace). URLs lose their
query on both sides (one-time login codes, the share target's text) and their IDs (below).

**Never task details**: no titles, descriptions, comments, tag or list names, file names, search text,
calendar names or URLs, other members' emails, in spans, logs, metrics or diagnostics. Counts,
timings and versions are fine, IDs only as below. Enforced by core's `telemetryPath`/`telemetryUrl`: no
queries, `/tag/<name>` as `/tag/-`, other sites (calendar feeds, images in descriptions) as their
origin only, in the web app's span processor (`telemetry-scrub.ts`) and the server's; the server
also redacts exceptions and takes emails out of its log lines. Canary tests type a marker into
what a task can hold and check it never reaches the exporter (`telemetry-scrub.test.ts`; the
server's redaction: `crates/ensydo-server/tests/otel.rs`): a new attribute or log line must keep
them green.

**No person–list pairs** (so a leaked log shows nothing about who is in which list, or
was): spans and the web app's metrics carry `user.id`, so their paths carry no IDs. Core's
`telemetryPath` replaces list, filter and task codes (`/l/<code>`, `/f/<code>`, `/t/<code>`, 8 or
22 characters), UUIDs and other ID-like segments (16+ letters, digits, `-`, `_` with a digit or a
capital: device links, passkeys) with `:id`, so routes still group (`/l/:id/t/:id`,
`/api/spaces/:id/members`); our own words stay (`/today`, `/settings/sharing`, `/dev/…`). It runs
in the web app's span processor and on its metrics' `url.path`, in the server's span processor on
`url.full`, `url.path`, `http.url`, `http.target` and `http.route` (core's `URL_ATTRIBUTES`;
`@hono/otel`'s span names and `http.route` are route patterns already), and once more on the
server over clients' OTLP before it forwards it (`client_otlp`: older app builds still send
codes). The server's log lines go out with UUIDs and paths' codes as `<id>` (core's `redactIds`: a
Postgres error's details can name a list and a user together); `docker logs` keep them. Layout
shift targets (the largest source's, and every source's in `ensydo.shift.moved`) send record IDs
in test IDs as `id` (`habit-list-id`). The user's own ID, counts, timings and versions are fine.

## Crash reports you agree to, and Always send

With Send diagnostics off, an error can still become one report: the app asks first and shows what's
in it (`lib/asked-report.svelte.ts`, `AskedReportBody.svelte`), or sends it at once when the synced
**Always send crash reports** (`alwaysReports`, `ensydo:always-reports`, off by default; Settings →
Privacy & security) is on, with the same limits as asking (each kind once a session). Both post to
`POST /api/problem-reports` without a session or cookie (`credentials: 'omit'`), so a report is never
tied to anyone and works without an account; the server logs it like a client error (in the
server's logs). Never from the browser extension.

The native Android app asks the same after a crash (`features/report.rs`, `screens` only; Kotlin
`feedback/CrashReport.kt`): the crash card at the next start offers Send report (or it's sent at
once with Always send crash reports), once for each crash, never in local mode. Its uncaught
exception handler notes the error's class, stack lines and time, and its message only for the
runtime's own errors about our code (`MESSAGE_SAFE`: a null, an index, a cast; never one that wraps
another), as a JVM message often holds content without quotes
(`feedback/Crashes.kt`); a native crash or "not responding" from Android's exit records has only its
place and time. The core builds the report (the web's `buildReport`: the message redacted, quoted and
braced values taken out) and posts it to the session's server without the session. Android has no
automatic error reports, so it asks with Send diagnostics on too.

The same report tells of an update from the Capacitor app whose data didn't move, or only in part or at a later
try (`report::Moved`, Kotlin `movein/MoveTrace.kt`): how it ended, the kind of failure and the step as one word of
ours each (`token`: letters, digits and dashes), how many tries failed, how many entries there were and stayed
behind, both apps' versions and Android's, and the time. No name, address, key, path or error message. It goes only when the
person taps Send, also with Always send crash reports on. On the move's own page the core isn't running yet, so
the shell sends it, without the session: to the account's server, or to app.ensydo.com for a profile without an
account or when the account couldn't be read; the sheet names the server first. Offline it says so, and Send stays. Inside the
app it's the crash card, never in local mode.

The iOS app asks the same way (`Crashes.swift`, kit `Crash.swift`). At the next start iOS hands it what it knows of
the crash (MetricKit), without a debugger or a crash reporter of ours. Of that only the kind (`EXC_BREAKPOINT
SIGTRAP`), the app's version, the time and up to 30 places (binary and offset) are kept until it was told of. iOS's own
message (`terminationReason`) isn't read: it can hold what was written. How long the app had been open isn't known
there, so it says 0.

## Usage statistics (opt-in)

Anonymous, per device, Tuta's model (pYYOGHqD). Off unless the
server has `ENSYDO_USAGE_STATS` (`config.usageStats`; `/api/me` says `usageStats`). The app asks once
per device, after its first day (`ensydo:usage-since`; `usage-stats.svelte.ts`, one offer a start
through offers.ts); Settings → Privacy & security has the switch. A yes makes a random device ID
(`ensydo:usage-device`), a no or a logout forgets it and the unsent days. Features call
`noteUsage(event)` (`lib/usage-note.ts`, tiny; the rest loads only after a yes) with one of core's
`USAGE_EVENTS`; after a sync the app sends the unsent days to `POST /api/usage` at most hourly:
`{ device, platform, days: [{ day, events }] }`, strictly validated, at most 8 days back
(`routes/usage.rs`). The server reads no session for it, keeps no IP address or user agent and no
span of it (`honourOptOut`), stores rows `(day, device, event, platform)` in `usage_events` and
deletes them after 30 days (`usage.ts`, an hourly sweep). The device ID never meets the account.

The native apps do the same in the core (`crates/ensydo-core/src/features/usage.rs`,
`screens` feature only): its choice, ID, unsent days and first day in the store's meta
(`usageStats`, cleared with the store at a logout), `/api/me`'s `usageStats` asked once a start,
and the report sent with `ServerOp::Fetch`'s `anonymous` flag, which the shell sends without the
session's token. The same body, with `platform: "android"` or `"ios"`. Nothing it read is written back across
a wait for the server: a report's answer is applied to the meta as it is then, only while it holds
the same choice and ID and the store wasn't cleared, so a no or a logout meanwhile stays. So far it notes only `active`.

Send feedback in the native Android app goes through the core too (`features/feedback.rs`,
`screens` only): the web's new thread, field by field, with a screenshot when one was
added (picked from the phone and blacked out in the app; it waits in the meta on its own,
`feedbackShot:<id>`, until its message went) and no client errors (it keeps no log of them), to the server that takes
feedback (the app's default server) whatever server or local mode it uses. Signed in there, the
session goes along; otherwise `ServerOp::Fetch`'s `server` sends it to that server without the
session (Android's `Http.send` takes it as that request's base and never adds the token to it). The reply key is in the store's meta (`feedbackKey`, cleared at a logout).

## Funnel and the daily stats report

Nothing new is collected for it: once a day each server instance logs one line
`stats report: {…}` (`funnel.ts`): sign-ups per week and `?ref` campaign (`users.signup_ref`) →
trials → a second device → paid, weekly active accounts, how many of those who signed up 4–8 weeks
ago are still active, and (with usage statistics on) the last week's usage counts per day, event and
platform. Counts only; no per-person view exists. It's read in the server's logs.

The privacy policy (`apps/site/src/views/Privacy.astro`, EN and DE), the in-app privacy note
(`privacy_*` messages) and the Play data-safety answers (`apps/android/store/data-safety.md`) say the
same: change them together.
