import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createApp } from './app';
import { ChangeFeed } from './events';
import { PgCounter, proxyOnly, startRateLimitSweep } from './limits';
import { ConfigError, configWarnings, loadConfig, provesEmails, type Config } from './config';
import { confirmAllEmails } from './auth';
import { connect, migrate, MigrationError, unappliedMigrations } from './db';
import { DataKeyMismatch, prepareDataKey, startDataKeySweep } from './data-key-backfill';
import { emailReminders, smtpSender } from './mail';
import { startReminderScheduler, webPushSender } from './push';
import { appSetting, withEnvNames } from './env';
import { fcmSender, unifiedPushSender, wakeSender } from './wake';
import { staleSetupTokenWarning } from './setup-token';
import { knownHosts } from './origin';
import { withStatic } from './static';
import { startFileCleanup } from './files';
import { startTrashPurge } from './trash';
import { startHandshakeSweep } from './handshakes';
import { startUsageSweep } from './usage';
import { startStatsReport } from './funnel';
import { startTrialSweep } from './trial';
import { billingProviders, startBillingRecheck } from './billing-providers';
import { observeSyncStreams, startTelemetry } from './telemetry';
import { installLogFormat } from './log-format';

installLogFormat();

let config: Config;
try {
  config = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}
for (const warning of configWarnings(config)) console.warn(warning);

// Attachments only when their directory can be written (a volume owned by another user can't).
if (config.files) {
  try {
    await mkdir(config.files.dir, { recursive: true });
    await access(config.files.dir, constants.W_OK);
  } catch (err) {
    console.error(`attachments off: can't write to ${config.files.dir}: ${(err as Error).message}`);
    config = { ...config, files: undefined };
  }
}

// First, so that startup (migrations) is logged there too.
const telemetry =
  config.telemetry && startTelemetry(config.telemetry, appSetting('VERSION') ?? 'dev');

const sql = connect(config.databaseUrl, config.databaseCa);
// Two migrations with one number (parallel branches): refuse to start rather than skip one. The
// dump before migrating is the deployment's (self-hosting docs, "Backups").
if (config.migrateOnStart) {
  try {
    const applied = await migrate(sql);
    if (applied.length) console.log(`applied migrations: ${applied.join(', ')}`);
  } catch (err) {
    if (!(err instanceof MigrationError)) throw err;
    console.error(`not migrating: ${err.message}`);
    process.exit(1);
  }
} else {
  // MIGRATE_ON_START=false (several instances): the deploy runs `cli.js migrate` first.
  const missing = await unappliedMigrations(sql);
  if (missing.length) {
    console.error(
      withEnvNames(
        `migrations not applied (${missing.join(', ')}): run \`node dist/cli.js migrate\` first (MIGRATE_ON_START=false)`,
      ),
    );
    process.exit(1);
  }
}

// The data key (NtgnrkXe): the database's check value must be this key's (a wrong key refuses to
// start), then the trial hashes and the feedback from before it are keyed and sealed.
try {
  await prepareDataKey(sql, config.dataKey);
} catch (err) {
  if (!(err instanceof DataKeyMismatch)) throw err;
  console.error(err.message);
  process.exit(1);
}
const stopDataKeySweep = startDataKeySweep(sql);

// A setup token left set once the instance has its admin (R8vNoq7f).
const staleSetup = await staleSetupTokenWarning(sql, config.setupToken);
if (staleSetup) console.warn(staleSetup);

const mailer = config.mail && smtpSender(config.mail);
// Addresses count as they are (ENSYDO_EMAILS_VERIFIED, no SMTP): none is left to confirm.
if (!provesEmails(config, mailer)) {
  const confirmed = await confirmAllEmails(sql);
  if (confirmed) console.log(`confirmed ${confirmed} email address(es): ENSYDO_EMAILS_VERIFIED`);
}
// Hears the changes other server processes on this database make (several instances).
const feed = new ChangeFeed();
const stopFeed = await feed.listen(sql);
if (telemetry) observeSyncStreams(feed);
// Login throttles and email limits count in Postgres, the same for every instance.
const counter = new PgCounter(sql);
// The payment providers billing is set up with (Creem, Google Play).
const providers = billingProviders(config.billing);
const api = createApp({
  config,
  sql,
  providers,
  mail: mailer || undefined,
  telemetry: telemetry || undefined,
  feed,
  counter,
  wake: wakeSender(
    unifiedPushSender(sql, config.vapidSubject),
    config.fcm && fcmSender(config.fcm),
  ),
}) as unknown as Hono;
const served = config.staticDir
  ? withStatic(api, config.staticDir, {
      https: config.appUrl.protocol === 'https:',
      models: config.models,
      downloads: config.downloads,
    })
  : api;
// Only APP_URL's host (and localhost, PASSKEY_ORIGINS) is served: not the platform's raw address.
const hosted = new Hono().use(knownHosts(config.appUrl, config.passkeyOrigins)).route('/', served);
// PROXY_ONLY: nothing past the reverse proxy, for the API and the web app alike.
const app =
  config.proxyOnly && config.trustedProxies
    ? new Hono().use(proxyOnly(config.trustedProxies)).route('/', hosted)
    : hosted;

const stopReminders = startReminderScheduler(
  sql,
  webPushSender(sql, config.vapidSubject),
  15_000,
  mailer && ((due) => emailReminders(sql, mailer, config.appUrl, due, counter)),
);

const stopFileCleanup = config.files ? startFileCleanup(sql, config.files) : () => {};
// The trash emptied past the app's 30 days, also where no app does it (trash.ts).
const stopTrashPurge = startTrashPurge(sql);
// Expired handshakes (a device link's sealed master key among them) gone within the hour.
const stopHandshakeSweep = startHandshakeSweep(sql);
// Anonymous usage statistics kept 30 days (usage.ts).
const stopUsageSweep = config.usageStats ? startUsageSweep(sql) : () => {};
// The funnel and usage counts, a log line a day (funnel.ts).
const stopStatsReport = startStatsReport(sql, config.usageStats);
// The free trial's mails and the deletion of lapsed trials' server copies (trial.ts).
const stopTrialSweep = config.billing
  ? startTrialSweep(sql, config.billing, {
      mail: mailer || undefined,
      appUrl: config.appUrl,
      files: config.files,
    })
  : () => {};
// Every provider subscription fetched again about once a day (billing-providers.ts).
const stopBillingRecheck = providers.size ? startBillingRecheck(sql, providers) : () => {};
const stopRateLimitSweep = startRateLimitSweep(counter);

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  console.log(`server listening on http://${info.address}:${info.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopFileCleanup();
    stopTrashPurge();
    stopHandshakeSweep();
    stopUsageSweep();
    stopStatsReport();
    stopDataKeySweep();
    stopTrialSweep();
    stopBillingRecheck();
    stopRateLimitSweep();
    server.close();
    // Reminders claimed by a tick in flight still go out, as far as Docker's 10 s grace allows.
    void Promise.race([stopReminders(), sleep(7_000)])
      .then(() => stopFeed())
      .then(() => Promise.all([sql.end({ timeout: 5 }), telemetry?.shutdown()]))
      .then(() => process.exit(0));
  });
}
