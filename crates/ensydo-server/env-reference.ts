/**
 * The environment variables self-hosters set, for the docs site (apps/docs, "Environment
 * variables"), which renders this list as its reference table. Descriptions are Markdown.
 * The server's config tests fail when a setting (`APP_SETTINGS` in `src/config/env.rs`) is
 * missing here, so a new variable can't ship undocumented (or, for settings only Ensydo's own
 * servers use, listed in HOSTED_SETTINGS at the end). No imports: the docs build reads this file as it is.
 */
export interface EnvVar {
  /** The variable as set, e.g. `ENSYDO_APP_URL`; several that belong together share an entry */
  names: string[];
  /** `yes`, `no`, or when it's needed (`with SMTP`) */
  required: string;
  /** What applies when it's unset; leave out when there's none */
  default?: string;
  description: string;
}

export interface EnvGroup {
  title: string;
  vars: EnvVar[];
}

/**
 * APP_SETTINGS the image sets itself; not for self-hosters.
 * @public Read as text by the Rust server's config tests.
 */
export const INTERNAL_SETTINGS = ['STATIC_DIR', 'VERSION', 'BUILD'] as const;

export const ENV_REFERENCE: EnvGroup[] = [
  {
    title: 'Basics',
    vars: [
      {
        names: ['DATABASE_URL'],
        required: 'yes',
        description:
          'Postgres connection URL, e.g. `postgres://ensydo:secret@db:5432/ensydo`. The example compose file builds it from `POSTGRES_PASSWORD`.',
      },
      {
        names: ['ENSYDO_DATABASE_CA'],
        required: 'no',
        description:
          'The database server’s TLS certificate or its CA (PEM), for a database reached over a network: connections are then checked against it, the host name too with `sslmode=verify-full` in `DATABASE_URL`. Without it `sslmode=require` encrypts but accepts any certificate.',
      },
      {
        names: ['ENSYDO_DATA_KEY'],
        required: 'yes',
        description:
          'The key the server seals people’s email addresses, login IDs and two-step secrets with, so a database dump or backup on its own doesn’t say who your users are. 32 random bytes in base64: make one with `openssl rand -base64 32`. **Keep it in a password manager, and a second copy offline: lose it and nobody can sign in any more**; it is not in your backups. The server refuses to start without it, and with a different key than the one the database was started with. To change it, set `ENSYDO_DATA_KEY_OLD` too.',
      },
      {
        names: ['ENSYDO_DATA_KEY_OLD'],
        required: 'no',
        description:
          'Only while you [change the data key](/docs/self-hosting/data-key/): the key the database has now, with the new one in `ENSYDO_DATA_KEY`. The next start moves everything to the new key before it answers requests. Remove it once the log says it isn’t needed.',
      },
      {
        names: ['ENSYDO_APP_URL'],
        required: 'yes',
        description:
          'The address people open, e.g. `https://ensydo.example.com`. Login callbacks, links in emails and passkeys are derived from it; cookies are `Secure` when it is HTTPS. The server answers 404 on any other host name (besides localhost, `ENSYDO_PASSKEY_ORIGINS` and `/api/health`), so a platform’s raw address no longer serves the app: your reverse proxy must pass the original `Host` on.',
      },
      {
        names: ['TZ'],
        required: 'no',
        default: 'UTC',
        description: 'Time zone of the logs, e.g. `Europe/Berlin`.',
      },
      {
        names: ['PORT', 'HOST'],
        required: 'no',
        default: '`8080`, `0.0.0.0` (in the image)',
        description: 'Address and port the server listens on inside the container.',
      },
      {
        names: ['ENSYDO_OPERATOR_NAME', 'ENSYDO_OPERATOR_EMAIL'],
        required: 'no',
        description:
          'Who runs this server and where privacy questions go. Shown in the privacy note (the login screen, Settings › Privacy & security). Unset: the note names nobody.',
      },
    ],
  },
  {
    title: 'Sign-in',
    vars: [
      {
        names: ['ENSYDO_PASSWORD_SIGNUP'],
        required: 'no',
        default: '`open`',
        description:
          'Who can create an account: `open` (anyone who reaches the server) or `invite` (only people an admin invited).',
      },
      {
        names: ['ENSYDO_EMAILS_VERIFIED'],
        required: 'no',
        default: '`true`',
        description:
          "Whether every email address counts as confirmed as it's typed. Sharing finds only confirmed addresses, so with `false` people prove theirs with a 6-digit code mailed to them: at sign-up, on an email change, and in Settings for accounts that still have to. `false` needs SMTP. Set it to `false` if strangers can reach the server: otherwise anyone can sign up with someone else's address and receive the lists shared with it. With `true`, the server confirms every account at start, and going back to `false` doesn't undo that.",
      },
      {
        names: ['ENSYDO_USER_DISCOVERY'],
        required: 'no',
        default: '`auto`',
        description:
          "Whether sharing a list finds people by their email address. `on`: typing someone's address finds their account, as on a server for people who know each other. `off`: the share dialog finds only people you're in a list with or have shared with before; any other address gets an invitation they accept first (in the app, and by email with SMTP), whether or not it has an account, so the share dialog doesn't tell who has an account here. `off` needs SMTP. `auto` is `off` when the server proves addresses (`ENSYDO_EMAILS_VERIFIED=false` with SMTP) and `on` otherwise.",
      },
      {
        names: ['ENSYDO_AUTH_MAILS_PER_HOUR'],
        required: 'no',
        default: '`300`',
        description:
          'How many sign-up codes, password reset links and "you already have an account" mails the whole server sends in an hour, on top of the limits per address and per IP. Past it, those requests answer as if that address had asked too often, and the log says so: many addresses from many places can\'t make the server send mail until its sender gets blocked.',
      },
      {
        names: ['ENSYDO_SETUP_TOKEN'],
        required: 'no',
        description:
          "A one-time token for the first admin, for servers you can't open a shell in: while there's no admin, `<ENSYDO_APP_URL>/join#token=<token>` is the only way to create an account (whatever the sign-up settings), and that account is the admin. Afterwards it does nothing (the log says so while it's still set): remove it. 32 random bytes in base64url: `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`. Unset: the first account to sign up is the admin.",
      },
      {
        names: ['ENSYDO_PASSKEY_ORIGINS'],
        required: 'no',
        description:
          'More origins passkeys may be used from, comma-separated. Rarely needed: the app’s own address and the Android app are allowed already.',
      },
    ],
  },
  {
    title: 'Email',
    vars: [
      {
        names: ['ENSYDO_SMTP_HOST'],
        required: 'no',
        description:
          'SMTP server for password resets, invitations and opt-in reminder emails (never with task content), e.g. `mail.example.com`. Unset: no emails.',
      },
      {
        names: ['ENSYDO_SMTP_SECURITY'],
        required: 'no',
        default: '`starttls`',
        description:
          '`starttls`, `tls` (TLS from the start, usually port 465) or `off` (plain, only inside your own network).',
      },
      {
        names: ['ENSYDO_SMTP_PORT'],
        required: 'no',
        default: '`587`, `465` or `25`, by security',
        description: 'The SMTP port.',
      },
      {
        names: ['ENSYDO_SMTP_USERNAME', 'ENSYDO_SMTP_PASSWORD'],
        required: 'no',
        description: 'Login at the SMTP server, if it needs one.',
      },
      {
        names: ['ENSYDO_SMTP_FROM'],
        required: 'with SMTP',
        description: 'Sender address, e.g. `ensydo@example.com`.',
      },
      {
        names: ['ENSYDO_SMTP_FROM_NAME'],
        required: 'no',
        default: '`Ensydo`',
        description: 'Sender name.',
      },
      {
        names: ['ENSYDO_SMTP_REPLY_TO'],
        required: 'no',
        description:
          "Where replies go, e.g. `support@example.com`, when the sender address isn't read.",
      },
      {
        names: ['ENSYDO_SMTP_URL'],
        required: 'no',
        description:
          'Instead of host, port and login: one URL, e.g. `smtps://user:pass@mail.example.com`.',
      },
    ],
  },
  {
    title: 'Attachments',
    vars: [
      {
        names: ['ENSYDO_FILES_DIR'],
        required: 'no',
        description:
          'Directory for attachments (encrypted on the devices before upload), `/data/files` in the example compose file. Unset: attachments are off.',
      },
      {
        names: ['ENSYDO_MAX_FILE_MB'],
        required: 'no',
        default: '`25`',
        description: 'Largest attachment, in MB.',
      },
      {
        names: ['ENSYDO_QUOTA_MB'],
        required: 'no',
        default: '`1024`',
        description:
          'Attachments per user, in MB: the files in the lists they own (a shared list counts for its owner, whoever uploaded).',
      },
      {
        names: [
          'ENSYDO_FILES_S3_ENDPOINT',
          'ENSYDO_FILES_S3_BUCKET',
          'ENSYDO_FILES_S3_ACCESS_KEY_ID',
          'ENSYDO_FILES_S3_SECRET_ACCESS_KEY',
        ],
        required: 'no',
        description:
          'Keep attachments in an S3-compatible bucket (Cloudflare R2, AWS, MinIO, Garage, …) instead of on disk. `ENSYDO_FILES_DIR` then only holds uploads in progress. Needed when you run several server instances.',
      },
      {
        names: ['ENSYDO_FILES_S3_REGION'],
        required: 'no',
        default: '`auto`',
        description: 'The bucket’s region.',
      },
      {
        names: ['ENSYDO_FILES_S3_SESSION_TOKEN'],
        required: 'no',
        description: 'Session token for temporary (STS) credentials.',
      },
    ],
  },
  {
    title: 'Downloads',
    vars: [
      {
        names: ['ENSYDO_DOWNLOADS_S3_BUCKET'],
        required: 'no',
        description:
          'A private S3-compatible bucket for public files the apps download, never user data: today search by meaning’s model under `models/` (`models/<sha256>.gz`). The apps ask this server at `/api/models/<sha256>.gz` and download from the bucket with a signed link valid for a minute (200 a day per address; a device takes 3); `?via=server` streams it through this server instead, when a device can’t reach the bucket (12 a day per address). The bucket must answer GET with CORS headers for any origin.',
      },
      {
        names: [
          'ENSYDO_DOWNLOADS_S3_ENDPOINT',
          'ENSYDO_DOWNLOADS_S3_REGION',
          'ENSYDO_DOWNLOADS_S3_ACCESS_KEY_ID',
          'ENSYDO_DOWNLOADS_S3_SECRET_ACCESS_KEY',
          'ENSYDO_DOWNLOADS_S3_SESSION_TOKEN',
        ],
        required: 'no',
        description:
          'The downloads bucket’s endpoint (path-style), region and key, like their `ENSYDO_FILES_S3_*` namesakes, which each falls back to: one key that can read both buckets is enough. Read access is all it needs.',
      },
    ],
  },
  {
    title: 'Search by meaning',
    vars: [
      {
        names: ['ENSYDO_MODEL_URL'],
        required: 'no',
        description:
          'Where the apps download search by meaning’s model (~74 MB, once per device): a base URL with the files named by their SHA-256 and gzipped (`<url>/<sha256>.gz`, the list is in apps/web/src/lib/meaning/model.ts). It must send CORS headers. Unset: the downloads bucket’s `models/` (`ENSYDO_DOWNLOADS_S3_BUCKET`), else `ENSYDO_MODEL_DIR`, if set.',
      },
      {
        names: ['ENSYDO_MODEL_DIR'],
        required: 'no',
        description:
          'A directory with those files, served by this server at `/models/`. Used when neither `ENSYDO_MODEL_URL` nor `ENSYDO_DOWNLOADS_S3_BUCKET` is set. None set: search finds by words only.',
      },
    ],
  },
  {
    title: 'Reverse proxy and network',
    vars: [
      {
        names: ['ENSYDO_TRUSTED_PROXIES'],
        required: 'no',
        default: 'private addresses',
        description:
          'Your reverse proxies (addresses or networks, e.g. `10.0.0.2, 172.16.0.0/12`). Only their `X-Forwarded-For` header is believed for the client’s address, which rate limits go by.',
      },
      {
        names: ['ENSYDO_PROXY_ONLY'],
        required: 'no',
        default: '`false`',
        description:
          '`true`: only the trusted proxies (and the container itself) may connect; everyone else gets 403. Needs `ENSYDO_TRUSTED_PROXIES`.',
      },
      {
        names: ['ENSYDO_CALENDAR_ALLOW_HOSTS'],
        required: 'no',
        description:
          'Host names that subscribed calendars may be fetched from although they resolve to a private address, comma-separated (e.g. a Nextcloud on your LAN). Others on private networks are blocked.',
      },
    ],
  },
  {
    title: 'Notifications and the Android app',
    vars: [
      {
        names: ['ENSYDO_VAPID_SUBJECT'],
        required: 'no',
        default: 'the app’s origin',
        description:
          'The contact in Web Push signatures (`mailto:` or `https:`). Set it when `ENSYDO_APP_URL` is plain `http://`, or push services refuse reminders.',
      },
      {
        names: ['ENSYDO_ANDROID_RELEASES'],
        required: 'no',
        default: 'the official releases',
        description:
          'The GitHub repository (its web URL, `https://github.com/owner/repo`) whose releases your server offers to phones at `/android`. `off`: no Android download.',
      },
      {
        names: ['ENSYDO_ANDROID_RELEASES_TOKEN'],
        required: 'no',
        description: 'An API token, if that repository is private.',
      },
    ],
  },
  {
    title: 'Your own Android build',
    vars: [
      {
        names: ['ENSYDO_ANDROID_CERT_SHA256'],
        required: 'no',
        default: 'the official signing key',
        description:
          'Fingerprints (`AB:CD:…`, comma-separated) of the certificates your Android build is signed with, for its passkeys. Only for your own builds of the app.',
      },
      {
        names: ['ENSYDO_FCM_SERVICE_ACCOUNT', 'ENSYDO_FCM_SERVICE_ACCOUNT_FILE'],
        required: 'no',
        description:
          'The Firebase service account key (JSON, or a file containing it) of the Firebase project an Android build was made with, to wake it at once through FCM. Only useful with your own build; without it phones use UnifiedPush or sync every 15 minutes.',
      },
    ],
  },
  {
    title: 'Telemetry',
    vars: [
      {
        names: ['OTEL_EXPORTER_OTLP_ENDPOINT'],
        required: 'no',
        description:
          'An OpenTelemetry collector (OTLP/HTTP), e.g. `http://otel:4318`. Unset: no telemetry at all.',
      },
      {
        names: [
          'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
          'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT',
          'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT',
        ],
        required: 'no',
        default: '`OTEL_EXPORTER_OTLP_ENDPOINT` + `/v1/<signal>`',
        description:
          'A full URL for one signal, used as it is, e.g. `https://otel.example.com/v1/traces`. A signal with neither this nor the base isn’t sent.',
      },
      {
        names: ['OTEL_EXPORTER_OTLP_HEADERS'],
        required: 'no',
        description: 'Headers for every signal, e.g. `authorization=Bearer <token>`.',
      },
      {
        names: ['OTEL_SERVICE_NAME'],
        required: 'no',
        default: '`ensydo`',
        description: 'The server’s service name. Browsers send theirs as `ensydo-web`.',
      },
      {
        names: ['ENSYDO_LOG_FORMAT'],
        required: 'no',
        default: '`logfmt`',
        description:
          'Each log line is `level=info msg="…"` (`logfmt`), so Grafana, Loki and `grep level=error` see the level. `text` keeps the plain lines.',
      },
      {
        names: ['ENSYDO_USAGE_STATS'],
        required: 'no',
        default: '`false`',
        description:
          'Anonymous usage statistics: the apps ask each device once whether to share which of a few features it used on a day, under a random ID of the device, never the account. Kept 30 days in this server’s database (`usage_events`). Off: nobody is asked.',
      },
      {
        names: ['ENSYDO_TELEMETRY_DEFAULT'],
        required: 'no',
        default: '`false`',
        description:
          'Telemetry for users who haven’t chosen in Settings. Each user can turn it off; the privacy page says which applies.',
      },
    ],
  },
  {
    title: 'Support',
    vars: [
      {
        names: ['ENSYDO_SUPPORT'],
        required: 'no',
        default: '`on`',
        description:
          'Support Ensydo in the sidebar and in Settings › About. `off` hides it for everyone on your server.',
      },
      {
        names: ['ENSYDO_SUPPORT_URL'],
        required: 'no',
        default: 'the Ensydo project’s page',
        description: 'Where Support Ensydo goes.',
      },
    ],
  },
  {
    title: 'Several server instances',
    vars: [
      {
        names: ['ENSYDO_MIGRATE_ON_START'],
        required: 'no',
        default: '`true`',
        description:
          'Migrate the database when the server starts. With several instances set it to `false` and run `/ensydo-server migrate` as a deploy step, after a backup.',
      },
    ],
  },
];

/**
 * Settings only Ensydo's own servers use (app.ensydo.com and its test servers): paid sync, the
 * feedback inbox, the official app's App Links. Not on the docs site: a self-hoster leaves them
 * unset. Described here so they stay documented.
 * @public Read as text by the Rust server's config tests.
 */
export const HOSTED_SETTINGS: EnvGroup[] = [
  {
    title: 'Paid sync',
    vars: [
      {
        names: ['ENSYDO_BILLING'],
        required: 'no',
        default: '`off`',
        description:
          'Paid sync. Leave it `off` on your own server: everything syncs, no plans. `creem` sells through Creem (needs the `ENSYDO_CREEM_*` settings). `sandbox` is a placeholder checkout for test instances only; `skip` is the sandbox whose checkout gives the plan at once without any payment (a test server like stg; refused on app.ensydo.com).',
      },
      {
        names: ['ENSYDO_BILLING_PRICES'],
        required: 'no',
        default: '`month:4:EUR,year:40:EUR`',
        description: 'The prices the app shows when billing is on.',
      },
      {
        names: ['ENSYDO_CREEM_API_KEY'],
        required: 'with `ENSYDO_BILLING=creem`',
        default: '',
        description:
          'Creem’s API key. A `creem_test_` key uses Creem’s test mode. Creem’s webhook goes to `<ENSYDO_APP_URL>/api/billing/creem`.',
      },
      {
        names: ['ENSYDO_CREEM_WEBHOOK_SECRET'],
        required: 'with `ENSYDO_BILLING=creem`',
        default: '',
        description: 'The secret Creem signs its webhooks with.',
      },
      {
        names: ['ENSYDO_CREEM_PRODUCTS'],
        required: 'with `ENSYDO_BILLING=creem`',
        default: '',
        description:
          'Which Creem product each price is: `month:prod_…,year:prod_…`. The products have no trial of their own: a checkout during the free trial adds the days left.',
      },
      {
        names: ['ENSYDO_PLAY_SERVICE_ACCOUNT', 'ENSYDO_PLAY_SERVICE_ACCOUNT_FILE'],
        required: 'no',
        default: '',
        description:
          'Google Play Billing for the Play build, on when set: the JSON key of a service account with access to the app in the Play Console (or a file holding it). Needs the other `ENSYDO_PLAY_*` settings. Works with any `ENSYDO_BILLING` but `off`.',
      },
      {
        names: ['ENSYDO_PLAY_PACKAGE'],
        required: 'with Play',
        default: '',
        description: 'The app’s package name in Play.',
      },
      {
        names: ['ENSYDO_PLAY_PRODUCTS'],
        required: 'with Play',
        default: '',
        description:
          'Which Play subscription and base plan each price is: `month:<product>:<base plan>,year:<product>:<base plan>`.',
      },
      {
        names: ['ENSYDO_PLAY_PUSH_SERVICE_ACCOUNT'],
        required: 'with Play',
        default: '',
        description:
          'The service account (its email) of the Pub/Sub push subscription that sends Play’s real-time developer notifications to `<ENSYDO_APP_URL>/api/billing/google`, with authentication on.',
      },
      {
        names: ['ENSYDO_PLAY_PUSH_AUDIENCE'],
        required: 'no',
        default: '`<ENSYDO_APP_URL>/api/billing/google`',
        description: 'The audience set on that push subscription’s authentication.',
      },
      {
        names: ['ENSYDO_TRIAL_DAYS'],
        required: 'no',
        default: '`14`',
        description:
          'With billing on: the free days of Ensydo Sync a new account gets when it starts syncing, once per email address. `0`: no trial, a new account chooses a plan right away.',
      },
      {
        names: ['ENSYDO_TRIAL_KEEP_DAYS'],
        required: 'no',
        default: '`7`',
        description:
          'With billing on: how many days the server keeps the lists of a trial that ended without a plan. Then their tasks and attachments are deleted from the server (they stay on the devices, and a plan later uploads them again); lists shared with other people stay.',
      },
      {
        names: ['ENSYDO_TRIAL_FILES_MB'],
        required: 'no',
        default: '`250`',
        description:
          'With billing on: attachments, in MB, in the lists of an account on its free trial (instead of `ENSYDO_QUOTA_MB`, if that is higher).',
      },
      {
        names: ['ENSYDO_TRIAL_DAILY_CAP'],
        required: 'no',
        default: '`0`',
        description:
          'With billing on: new free trials a day on the whole server; past it, new accounts choose a plan. `0`: no cap.',
      },
    ],
  },
  {
    title: 'Ensydo’s own servers',
    vars: [
      {
        names: ['ENSYDO_PROFILE'],
        required: 'no',
        default: 'unset',
        description:
          '`hosted` on Ensydo’s own servers: the server doesn’t start while `ENSYDO_PASSWORD_SIGNUP`, `ENSYDO_EMAILS_VERIFIED`, `ENSYDO_USER_DISCOVERY` (`on` or `off`, not `auto`), `ENSYDO_TELEMETRY_DEFAULT`, `ENSYDO_BILLING`, `ENSYDO_SUPPORT`, `ENSYDO_TRUSTED_PROXIES`, `ENSYDO_OPERATOR_NAME` or `ENSYDO_OPERATOR_EMAIL` is unset, so none of them falls back to a default meant for self-hosters. Leave it unset on your own server.',
      },
      {
        names: ['ENSYDO_FEEDBACK'],
        required: 'no',
        default: '`on` on app.ensydo.com, else `off`',
        description:
          'Takes the in-app feedback people send with Send feedback, for this server’s admins (Admin › Feedback). Leave it `off` on your own server: the apps send their feedback to the Ensydo team at app.ensydo.com, and so does the web app of a server with it off.',
      },
      {
        names: ['ENSYDO_ANDROID_APP_LINK_LOGIN'],
        required: 'no',
        default: 'off (on for app.ensydo.com)',
        description:
          'The Android app’s login returns through a verified App Link. Works only for hosts in the app’s manifest, so leave it off unless you build the app yourself.',
      },
      {
        names: ['ENSYDO_ANDROID_PLAY'],
        required: 'no',
        default: 'off (on for app.ensydo.com)',
        description:
          'Points “Get the app” to Ensydo’s Google Play listing instead of this server’s APK download page, and lets an invitation opened on an Android phone go through the install. Leave it off unless your users install the app from Play.',
      },
    ],
  },
];
