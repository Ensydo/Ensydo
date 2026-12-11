# Ensydo

An end-to-end encrypted task manager you can host yourself. Think TickTick, except the server can't read your tasks.

Lists, sections, subtasks, due dates and repeats, reminders, habits and routines, notes, attachments, shared lists, calendars, on the web, Android (and Wear OS), Windows and Linux, with a browser extension and a CLI. Everything is encrypted on your devices before it syncs; the app works offline and without any server at all, and sync is an add-on.

- Website, user guide and self-hosting docs: [ensydo.com](https://ensydo.com) (source in [apps/site](apps/site))
- Hosted sync: [app.ensydo.com](https://app.ensydo.com)
- [Cryptography](docs/crypto.md): what's encrypted, with which keys, and what the server sees ([in detail](docs/crypto-details.md))
- [Architecture](docs/architecture.md) and [decisions](docs/decisions.md): how it's built and why

## Self-hosting quick start

You need Docker and a domain with HTTPS in front (any reverse proxy).

```sh
git clone <this repository> ensydo && cd ensydo
cp .env.example .env    # set POSTGRES_PASSWORD, ENSYDO_DATA_KEY and ENSYDO_APP_URL
docker compose -f compose.example.yaml up -d --build
```

Then open `ENSYDO_APP_URL` and create the first account: it becomes the server's admin. The full guide (settings, reverse proxy, users, upgrading) is on [ensydo.com/docs](https://ensydo.com/docs/); the details are below.

## Deployment

One Docker image serves the API under `/api` and the web app for everything else; a second one (`ensydo-backup`, the Dockerfile's `backup` target) dumps the database. It needs Postgres, and it should sit behind a reverse proxy with HTTPS. Over plain `http://` (a LAN address, say) Ensydo works too, set `ENSYDO_APP_URL` to the `http://` address, but the browser then turns off what needs a secure context: installing the app and the offline cache (the service worker), push notifications and passkeys. `localhost` counts as secure. Logins are email and password, and passkeys.

```sh
cp .env.example .env    # then fill it in
docker compose -f compose.example.yaml up -d --build
```

The self-hosting guide (quick start, settings, reverse proxy, sign-in) is part of the website, under `/docs/` in [apps/site](apps/site) (`pnpm --filter @ensydo/site dev`).

`compose.example.yaml` runs the app, Postgres and the backups: a dump each time the stack starts (before the app does, so before it migrates the database to a new version) and one a day, in the `backups` volume. Back up the `files` volume (attachments) too. Restoring: [deploy/README.md](deploy/README.md#restoring-a-backup).

### Environment variables

The app's own variables start with `ENSYDO_`. The usual ones (`DATABASE_URL`, `PORT`, `TZ`, `OTEL_*`) keep their names.

| Variable                                                                                 | Required  | Meaning                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                           | yes       | Postgres connection URL, e.g. `postgres://ensydo:secret@db:5432/ensydo` (the compose file builds it from `POSTGRES_PASSWORD`)                                                                                                     |
| `ENSYDO_APP_URL`                                                                         | yes       | Public URL of the app, e.g. `https://ensydo.example.com`. Cookies are `Secure` when it's HTTPS                                                                                                                                    |
| `ENSYDO_PASSWORD_SIGNUP`                                                                 | no        | Who can create a password account: `open` (anyone who reaches the server, the default) or `invite` (who an admin invited)                                                                                                         |
| `ENSYDO_SETUP_TOKEN`                                                                     | no        | One-time token for the first admin: while there's no admin, only `<ENSYDO_APP_URL>/join#token=<token>` creates an account, and that one is the admin. Remove it afterwards                                                        |
| `ENSYDO_FILES_DIR`                                                                       | no        | Attachments (encrypted on the devices) in this directory, `/data/files` in the compose file. Unset: no attachments                                                                                                                |
| `ENSYDO_MAX_FILE_MB`, `ENSYDO_QUOTA_MB`                                                  | no        | Largest attachment (default `25`) and attachments per user (default `1024`), in MB                                                                                                                                                |
| `ENSYDO_FILES_S3_ENDPOINT`, `_BUCKET`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_REGION` | no        | Attachments in an S3-compatible bucket (R2, AWS, MinIO; region default `auto`) instead; `ENSYDO_FILES_DIR` then only holds uploads in progress. Needed for several instances                                                      |
| `ENSYDO_SMTP_HOST`                                                                       | no        | SMTP server for reminder, password reset and invitation emails, e.g. `mail.example.com`. Unset: no emails (users can't turn them on)                                                                                              |
| `ENSYDO_SMTP_SECURITY`                                                                   | no        | `starttls` (default), `tls` (TLS from the start, often port 465) or `off`                                                                                                                                                         |
| `ENSYDO_SMTP_PORT`                                                                       | no        | Default by `ENSYDO_SMTP_SECURITY`: `587`, `465` or `25`                                                                                                                                                                           |
| `ENSYDO_SMTP_USERNAME`                                                                   | no        | Login at the SMTP server, if it needs one                                                                                                                                                                                         |
| `ENSYDO_SMTP_PASSWORD`                                                                   | no        | Its password                                                                                                                                                                                                                      |
| `ENSYDO_SMTP_FROM`                                                                       | with SMTP | Sender address, e.g. `ensydo@example.com`                                                                                                                                                                                         |
| `ENSYDO_SMTP_FROM_NAME`                                                                  | no        | Sender name, default `ensydo`                                                                                                                                                                                                     |
| `ENSYDO_SMTP_URL`                                                                        | no        | Instead of host, port and login: one URL, e.g. `smtps://user:pass@mail.example.com`                                                                                                                                               |
| `ENSYDO_VAPID_SUBJECT`                                                                   | no        | The contact in Web Push signatures (`mailto:` or `https:`), default the app's origin; set it when `ENSYDO_APP_URL` is `http://`                                                                                                   |
| `ENSYDO_TRUSTED_PROXIES`                                                                 | no        | The reverse proxies (addresses or networks, e.g. `10.0.0.2, 172.16.0.0/12`) whose `X-Forwarded-For` tells the client's address (for rate limits). Default: private addresses                                                      |
| `ENSYDO_PROXY_ONLY`                                                                      | no        | `true`: only the trusted proxies (and the container itself) may connect; everyone else gets 403. Needs `ENSYDO_TRUSTED_PROXIES`                                                                                                   |
| `ENSYDO_MIGRATE_ON_START`                                                                | no        | Default `true`. Several instances: `false`, and run `node dist/cli.js migrate` as a deploy step (after a dump) before the new version starts                                                                                      |
| `ENSYDO_CALENDAR_ALLOW_HOSTS`                                                            | no        | Host names external calendars may be fetched from although they're on a private network (comma-separated, e.g. a Nextcloud on the LAN)                                                                                            |
| `ENSYDO_FCM_SERVICE_ACCOUNT`                                                             | no        | The Firebase service account key (JSON) the Play build of the Android app was built for: wakes it at once through FCM. Unset: UnifiedPush only                                                                                    |
| `ENSYDO_FCM_SERVICE_ACCOUNT_FILE`                                                        | no        | Instead of `ENSYDO_FCM_SERVICE_ACCOUNT`: a file with the key                                                                                                                                                                      |
| `ENSYDO_ANDROID_CERT_SHA256`                                                             | no        | Fingerprints (`AB:CD:…`, comma-separated) of the certificates your own Android build is signed with, for app links and its passkeys. Default: the official release key                                                            |
| `ENSYDO_ANDROID_APP_LINK_LOGIN`                                                          | no        | The Android app's login comes back through a verified App Link (`/api/auth/app-callback`) instead of the `com.ensydo.app://` scheme. Only works for hosts in the app's manifest. Default: on for `app.ensydo.com`                 |
| `ENSYDO_ANDROID_PLAY`                                                                    | no        | “Get the app” opens Ensydo's Google Play listing instead of this server's APK page, and an invitation opened on Android goes through the install. Default: on for `app.ensydo.com`                                                |
| `ENSYDO_ANDROID_RELEASES`                                                                | no        | The Gitea/Forgejo repo (web URL) with the Android app's releases, which the server hands on to phones (`/android`, `/api/app/…`), so the repo needn't be public. `off`: none. Default: `https://gitea.schorn.me/chrschorn/ensydo` |
| `ENSYDO_ANDROID_RELEASES_TOKEN`                                                          | no        | An API token for a private releases repo                                                                                                                                                                                          |
| `ENSYDO_PASSKEY_ORIGINS`                                                                 | no        | More origins passkeys may be used from (comma-separated)                                                                                                                                                                          |
| `ENSYDO_LOG_FORMAT`                                                                      | no        | `logfmt` (default): each log line is `level=info msg="…"`, so Grafana, Loki and `grep level=error` see the level. `text`: the plain lines                                                                                         |
| `ENSYDO_TELEMETRY_DEFAULT`                                                               | no        | Telemetry for users who haven't chosen in Settings, `true` or `false` (default). The privacy page says which                                                                                                                      |
| `ENSYDO_OPERATOR_NAME`, `ENSYDO_OPERATOR_EMAIL`                                          | no        | Who runs the instance and where privacy questions go, shown in the privacy note (the login screen, Settings › Privacy & security). Unset: it names nobody                                                                         |
| `ENSYDO_BILLING`                                                                         | no        | Paid sync: `off` (default: everything syncs, no plans) or `sandbox` (a placeholder checkout, for test instances only). With it on, an account's lists sync only while its plan does                                               |
| `ENSYDO_BILLING_PRICES`                                                                  | no        | What the app shows with billing on, default `month:4:EUR,year:40:EUR`                                                                                                                                                             |
| `ENSYDO_SUPPORT`, `ENSYDO_SUPPORT_URL`                                                   | no        | Without billing: Support Ensydo in the sidebar and in Settings › About (`on` by default; `off` hides it for everyone) and where it goes                                                                                           |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                                                            | no        | OpenTelemetry collector (OTLP/HTTP), e.g. `http://otel:4318`. Unset: no telemetry at all. See "Telemetry" below                                                                                                                   |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `…_LOGS_ENDPOINT`, `…_METRICS_ENDPOINT`            | no        | A full URL for one signal, used as it is (Scaleway Cockpit has one per signal); default: the base + `/v1/<signal>`                                                                                                                |
| `OTEL_EXPORTER_OTLP_HEADERS`                                                             | no        | Headers for the collector, e.g. `authorization=<token>`                                                                                                                                                                           |
| `OTEL_SERVICE_NAME`                                                                      | no        | Service name of the server's telemetry, default `ensydo` (clients send as `ensydo-web`)                                                                                                                                           |
| `PORT`, `HOST`                                                                           | no        | Listen port and address, `8080` and `0.0.0.0` in the image                                                                                                                                                                        |
| `TZ`                                                                                     | no        | Time zone, e.g. `Europe/Berlin`: of the daily backup and the logs                                                                                                                                                                 |
| `ENSYDO_BACKUP_HOUR`, `ENSYDO_BACKUP_KEEP`                                               | no        | For the `backup` service: the hour of the daily dump (default `2`) and how many daily dumps to keep (default `30`)                                                                                                                |

The server refuses to start and names the missing variables if a required one is unset.

### Telemetry

With `OTEL_EXPORTER_OTLP_ENDPOINT` (or a per-signal `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT`) set, the server sends its logs (the console), traces of API
requests and HTTP and host metrics to an OpenTelemetry collector, and the clients send traces of
page loads and API calls (continued on the server) and web vitals through `/api/telemetry`, which
forwards them with the server's headers. Every user can turn it off in Settings → General; it's on
for those who haven't chosen only with `ENSYDO_TELEMETRY_DEFAULT=true`. Nothing of the content: the
server can't read it, and URLs go without their query.

### Password accounts

A forgotten password is reset by the admin; the same command creates an account when sign-up is off. The password also encrypts the user's data, so after a reset they unlock once with their recovery key.
It ends all of that user's sessions. The passphrase that unlocks the data is not affected (and
can't be reset by the admin: that needs the user's recovery key).

```sh
docker compose -f compose.example.yaml exec -T app node dist/cli.js set-password someone@example.com <<< 'new password'
```

Only users with a confirmed email can be found to share lists with. By default every address counts as confirmed as it is typed. With `ENSYDO_EMAILS_VERIFIED=false` (needs SMTP), people prove theirs with a 6-digit code mailed to them: at sign-up, on an email change, and from Settings for accounts that still have to. Use that if strangers can reach your server: otherwise anyone can sign up with someone else's address first and receive the lists shared with it. Such a server also stops finding people by email (`ENSYDO_USER_DISCOVERY`, `auto` by default): the share dialog suggests only people you've shared with, and anyone else gets an invitation they accept first, so sharing doesn't tell who has an account.

The first account on a new server is its admin. Before anyone else can reach it, or on a host without a shell (a PaaS), set `ENSYDO_SETUP_TOKEN` (`openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`): until there's an admin, only `<ENSYDO_APP_URL>/join#token=<token>` creates an account, and that one is the admin; then remove it. Admins find **Settings › Server**: they invite people (the link is emailed, and shown once to copy; it works once, for 14 days, with any email address), see every account's email, sign-in methods, last activity and storage (never any content: it's encrypted on the devices), make other admins and block accounts. The same without signing in:

```sh
docker compose -f compose.example.yaml exec app node dist/cli.js invite someone@example.com
docker compose -f compose.example.yaml exec app node dist/cli.js set-role someone@example.com admin
docker compose -f compose.example.yaml exec app node dist/cli.js block someone@example.com   # unblock undoes it
```

## Contributing

Bug reports and ideas are welcome as issues; pull requests aren't accepted yet. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to build and test, and [SECURITY.md](SECURITY.md) for reporting a vulnerability privately.

## License and trademark

The code is under the [GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only). If you run a modified version as a service, you have to offer its users the source of your version.

"Ensydo" and the Ensydo logo are trademarks of Christoph Schorn and are not covered by the code's license: forks and modified builds need their own name and icon. See [TRADEMARKS.md](TRADEMARKS.md).

Contact: support@ensydo.com
