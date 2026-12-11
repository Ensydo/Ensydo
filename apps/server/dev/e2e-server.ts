/**
 * Everything the Playwright tests need, on fixed local ports: a fresh database (ensydo_e2e)
 * and the server on 8790 serving the built SPA (TEST_INSTANCE moves
 * these, see test-instance.ts). TEST_KEEP_DB=1 keeps the database of the last run.
 */
import { execFileSync } from 'node:child_process';
import { appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import type { Hono } from 'hono';
import postgres from 'postgres';
import { createApp } from '../src/app';
import { connect, migrate } from '../src/db';
import { parseDataKey } from '../src/data-key';
import { prepareDataKey } from '../src/data-key-backfill';
import { withStatic } from '../src/static';
import { unifiedPushSender, wakeSender } from '../src/wake';
import { testDb, testPort } from './test-instance';

const PORT = testPort(8790);
/** The same server with paid sync on (BILLING=sandbox), for e2e/billing.spec.ts: same database */
const BILLING_PORT = PORT + 5;
/**
 * And with invite-only password sign-up and no user discovery, as app.ensydo.com: the 'Ask the
 * admin to invite' flow (wrpu6gCK) and share requests (yHxA385P)
 */
const INVITE_ONLY_PORT = PORT + 6;
const APP_URL = `http://127.0.0.1:${PORT}`;
const ADMIN_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://ensydo:ensydo@127.0.0.1:55432/ensydo';
const E2E_DB = testDb('ensydo_e2e');
const DB_URL = ADMIN_URL.replace(/\/[^/]+$/, `/${E2E_DB}`);

if (!process.env.TEST_ADMIN_DATABASE_URL) {
  execFileSync(new URL('../../../dev/db.sh', import.meta.url).pathname, { stdio: 'inherit' });
}
// TEST_KEEP_DB=1: the data of the last run stays (load tests: apps/cli/dev/seed.ts).
if (!process.env.TEST_KEEP_DB) {
  const admin = postgres(ADMIN_URL, { onnotice: () => {} });
  await admin.unsafe(`drop database if exists ${E2E_DB} with (force)`);
  await admin.unsafe(`create database ${E2E_DB}`);
  await admin.end();
}

// Attachments of this run, thrown away with its database.
const FILES_DIR = join(tmpdir(), `ensydo-e2e-files-${PORT}`);
await rm(FILES_DIR, { recursive: true, force: true });

// Emails of this run (password reset links), one JSON line each, read by the tests.
const MAIL_FILE = join(tmpdir(), `ensydo-e2e-mail-${PORT}.jsonl`);
await rm(MAIL_FILE, { force: true });

const sql = connect(DB_URL);
await migrate(sql);
// A fixed key for the tests' throwaway database (ENSYDO_DATA_KEY overrides it).
// The same in dev/compose.e2e.yaml and e2e/app-handoff.spec.ts (its CLI calls).
const dataKey = parseDataKey(
  process.env.ENSYDO_DATA_KEY ?? 'CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=',
);
await prepareDataKey(sql, dataKey);

const config = {
  databaseUrl: DB_URL,
  dataKey,
  appUrl: new URL(APP_URL),
  vapidSubject: 'mailto:e2e@example.test',
  passwordSignup: 'open' as const,
  // As app.ensydo.com: codes prove addresses (ENSYDO_EMAILS_VERIFIED=false).
  emailsVerified: false,
  // Finds people by email, as a self-hosted server (most specs share that way); the invite-only
  // app below is app.ensydo.com's `auto`: off (share-invite.spec.ts).
  userDiscovery: 'on' as const,
  // A whole suite's sign-ups and resets (and repeats) under the shared hourly cap.
  authMailsPerHour: 100_000,
  host: '127.0.0.1',
  port: PORT,
  staticDir: undefined,
  // Shows the reminder email switch; no scheduler runs here, so nothing is sent.
  mail: { transport: 'smtp://127.0.0.1:1', from: 'ensydo <ensydo@example.test>' },
  migrateOnStart: true,
  operator: {},
  telemetry: undefined,
  // The app asks whether to share usage statistics (usage-stats.spec.ts).
  usageStats: true,
  calendarAllowHosts: ['localhost', '127.0.0.1'],
  // Passkeys need a real host name: the passkey test opens the app on localhost instead.
  androidCertFingerprints: [],
  appLinkLogin: false,
  androidPlay: false,
  androidReleases: undefined,
  passkeyOrigins: [`http://localhost:${PORT}`],
  passkeyRpId: 'localhost',
  fcm: undefined,
  files: { dir: FILES_DIR, maxFileBytes: 25 * 1024 * 1024, quotaBytes: 1024 * 1024 * 1024 },
  billing: undefined,
  // A self-hosted server's prompt; it goes nowhere real.
  donate: { url: 'https://donate.example.test/' },
  // Takes the app's feedback itself (the web app sends it here, not to app.ensydo.com).
  feedback: true,
  models: {},
};

const api = createApp({
  sql,
  // The passkey test's localhost, and E2E_ORIGINS: pages that use this server from elsewhere
  // (another origin that forwards /api/* here), comma-separated.
  extraOrigins: [
    `http://localhost:${PORT}`,
    ...(process.env.E2E_ORIGINS?.split(',').filter(Boolean) ?? []),
  ],
  // Instant sync through UnifiedPush (an emulator with ntfy); no FCM key in tests.
  wake: wakeSender(unifiedPushSender(sql, 'mailto:e2e@example.test'), undefined),
  mail: (to, subject, text, html) =>
    appendFile(MAIL_FILE, JSON.stringify({ to, subject, text, html }) + '\n'),
  config,
}) as unknown as Hono;
const staticDir = new URL('../../web/build', import.meta.url).pathname;
serve({ fetch: withStatic(api, staticDir).fetch, hostname: '127.0.0.1', port: PORT }, () =>
  console.log(`e2e server on ${APP_URL}`),
);
const BILLING_URL = `http://127.0.0.1:${BILLING_PORT}`;
const billingApi = createApp({
  sql,
  wake: wakeSender(unifiedPushSender(sql, 'mailto:e2e@example.test'), undefined),
  mail: (to, subject, text, html) =>
    appendFile(MAIL_FILE, JSON.stringify({ to, subject, text, html }) + '\n'),
  config: {
    ...config,
    appUrl: new URL(BILLING_URL),
    port: BILLING_PORT,
    passkeyOrigins: [],
    billing: {
      provider: 'sandbox',
      prices: [
        { id: 'month', amount: 4, currency: 'EUR' },
        { id: 'year', amount: 40, currency: 'EUR' },
      ],
      trial: { days: 14, keepDays: 7, filesBytes: 250 * 1024 * 1024, dailyCap: 0 },
    },
    donate: undefined,
  },
}) as unknown as Hono;
serve(
  { fetch: withStatic(billingApi, staticDir).fetch, hostname: '127.0.0.1', port: BILLING_PORT },
  () => console.log(`e2e server with billing on ${BILLING_URL}`),
);
const INVITE_ONLY_URL = `http://127.0.0.1:${INVITE_ONLY_PORT}`;
const inviteOnlyApi = createApp({
  sql,
  wake: wakeSender(unifiedPushSender(sql, 'mailto:e2e@example.test'), undefined),
  mail: (to, subject, text, html) =>
    appendFile(MAIL_FILE, JSON.stringify({ to, subject, text, html }) + '\n'),
  config: {
    ...config,
    appUrl: new URL(INVITE_ONLY_URL),
    port: INVITE_ONLY_PORT,
    passwordSignup: 'invite' as const,
    // As app.ensydo.com: emails proven, so nobody is found by email (yHxA385P).
    userDiscovery: 'auto' as const,
    passkeyOrigins: [],
  },
}) as unknown as Hono;
serve(
  {
    fetch: withStatic(inviteOnlyApi, staticDir).fetch,
    hostname: '127.0.0.1',
    port: INVITE_ONLY_PORT,
  },
  () => console.log(`e2e server with invite-only sign-up on ${INVITE_ONLY_URL}`),
);
