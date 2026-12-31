import {
  expect,
  test as base,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
  request as apiRequest,
} from '@playwright/test';
import {
  deriveLoginKeys,
  generateKey,
  generateRecoveryKey,
  isSealedRow,
  keyBlob,
  LOGIN_KDF,
  localCrypto,
  sealKey,
  SYNC_PROTOCOL,
  toBase64,
  wrapWithLoginKey,
  wrapWithRecoveryKey,
  type KdfParams,
  type LocalRecord,
  type RecoverySlot,
  type PullResponse,
} from '@ensydo/kernel';
import { decodeWire, encodeWire, WIRE_TYPE } from '@ensydo/kernel/wire';
import { createHmac, hkdfSync, randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { KEPT_RULES } from '../src/lib/motion/runtime/self-check';
import { recordCoverage, writeCoverage } from './coverage';
import { claimName, runClaims } from './names';
import { seeding, type Seeder } from './seed';

/**
 * E2E_NOW=2026-12-31T20:00 runs the tests as if it were then, for the edges of the calendar (a
 * month's and a year's last day: tomorrow isn't in the date picker's first month). Both the
 * browser's clock and `localDay` follow it; service workers (reminders) and the server keep the
 * real time, so their checks fail under it.
 */
const shift = process.env.E2E_NOW ? new Date(process.env.E2E_NOW).getTime() - Date.now() : 0;

/** Whether E2E_NOW shifts the clock: a test that pins its own (`clock.install`) skips then */

/** The e2e server's data key (dev/e2e-server.sh, dev/compose.e2e.yaml), which the server's
 * admin CLI (`serverCli`) needs too. */
export const E2E_DATA_KEY =
  process.env.ENSYDO_DATA_KEY ?? 'CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=';

/** The e2e database (dev/e2e-server.sh's; the Docker stack's is E2E_DATABASE_URL). */
export function e2eDatabaseUrl(): string {
  const instance = Number(process.env.TEST_INSTANCE ?? 0);
  return (
    process.env.E2E_DATABASE_URL ??
    `postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e${instance ? `_${instance}` : ''}`
  );
}

/**
 * The server's admin command line (`ensydo-server <command>`, crates/ensydo-server admin_cli.rs)
 * on the e2e database: the binary at E2E_SERVER_BIN (the Docker stack copies the app image's into
 * the e2e container, .github/actions/stack), else the one dev/e2e-server.sh builds and runs.
 */
export function serverCli(
  args: string[],
  opts: { input?: string; env?: Record<string, string> } = {},
): Buffer {
  const bin =
    process.env.E2E_SERVER_BIN ??
    new URL('../../../crates/target/release/ensydo-server', import.meta.url).pathname;
  return execFileSync(bin, args, {
    ...(opts.input === undefined ? {} : { input: opts.input }),
    env: {
      ...process.env,
      ENSYDO_DATA_KEY: E2E_DATA_KEY,
      DATABASE_URL: e2eDatabaseUrl(),
      ...opts.env,
    },
  });
}
/**
 * A lookup value under the e2e data key, in hex (crates/ensydo-server data_key.rs `lookup`): the
 * key's ID, then an HMAC-SHA256 of `domain\0value` under the key's HKDF `lookup` subkey. Addresses
 * go in lower case and trimmed.
 */
function lookupHex(domain: string, email: string): string {
  const secret = Buffer.from(E2E_DATA_KEY.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const key = Buffer.from(
    hkdfSync('sha256', secret, Buffer.alloc(0), 'ensydo data key\0lookup', 32),
  );
  const mac = createHmac('sha256', key).update(`${domain}\0${email.trim().toLowerCase()}`);
  return Buffer.concat([Buffer.of(1), mac.digest()]).toString('hex');
}
/**
 * An address's `users.email_hmac` on the e2e server (hex), for serverDb's `decode($1, 'hex')`: the
 * server keeps no address in plain (data key, 052).
 */
export const emailHmacHex = (email: string) => lookupHex('email', email);
/**
 * What `trial_emails.email_hash` holds for an address that had its trial (trial.rs
 * `trial_email_hash`): the keyed form; the server converts the old unkeyed one only at start (052). For the tests'
 * addresses (no `+tag`, no Gmail) the normalised address is the lower-cased one.
 */
export const trialHashHex = (email: string) => lookupHex('trial', email);
export const shifted = shift !== 0;

/** Now, as the pages see it (E2E_NOW) */
export const now = () => new Date(Date.now() + shift);

/** A local date some days from today, as YYYY-MM-DD */
export const localDay = (days: number) => {
  const d = now();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * Taps a day (YYYY-MM-DD) in a calendar (the When menu's or a deadline page's), first moving
 * months with Previous/Next until it shows: tomorrow is in the next month on the month's last day.
 */
export async function pickDay(calendar: Locator, date: string, tap = false) {
  const day = calendar.locator(`[data-value="${date}"]:not([data-outside-month])`).first();
  for (let i = 0; i < 24 && !(await day.isVisible()); i++) {
    const shown = await calendar
      .locator('[data-value]:not([data-outside-month])')
      .first()
      .getAttribute('data-value');
    await calendar
      .getByRole('button', { name: date < shown! ? 'Previous' : 'Next', exact: true })
      .click();
  }
  await (tap ? day.tap() : day.click());
}

/**
 * Most tests were written for tasks opening in the side panel (desktop), the sheet (phones) and
 * a board's floating card, so they start with those settings; the cards in place (the defaults)
 * have tests of their own.
 */
/** The app's own history entries are pushed and left: `layers` counts what's open, not on its way */
export const entriesLanded = (page: Page) =>
  expect(
    page.locator(
      'html[data-backing], html[data-linking], html[data-stepping], html[data-writing], html[data-pushing]',
    ),
  ).toHaveCount(0);
/**
 * The entry of a phone's task closed in the app has really been left. `data-backing` alone doesn't
 * say so: the app stops waiting for its Back after a second (`goBack`, back.svelte.ts), and on a
 * busy machine it lands later. A reload in between came back to the task just closed, its card
 * open over the list.
 */
export const cardLeft = (page: Page) =>
  page.waitForFunction(
    () => {
      const raw = history.state?.['sveltekit:metadata']?.state;
      const flat = raw ? JSON.parse(raw) : null;
      if (!flat || !flat[flat[0].sheet]) return true;
      // (A closing card still holds its details; it has given up its own test id by then.)
      return [...document.querySelectorAll('[data-testid=task-detail]')].some(
        (e) =>
          !e.closest('[data-float-card]:not([data-testid])') &&
          (e as HTMLElement).checkVisibility(),
      );
    },
    undefined,
    { timeout: 5000 },
  );
/**
 * A page's `goto`, `reload`, `goBack` and `goForward` wait for the app's own history entries
 * first. Its own Back (`data-backing`, back.svelte.ts): a sheet closed just before leaves its entry
 * with `history.back()` a task later, and landing after the load started, that Back cancelled it
 * (`net::ERR_ABORTED`, no5wAZD6). A link's entries (`data-linking`, navigation.svelte.ts): a
 * phone's start link puts its list's entry under the task's a moment after the task shows; a Back
 * before that left the page while it was rewritten, and Forward came back to the list (X6k6EYGa).
 * A calendar range's entry (`data-stepping`, calendar-page/history.svelte.ts), pushed once a menu
 * it was picked in has left its own. What's open going into the URL (`data-writing`,
 * navigation.svelte.ts): a phone's task card shows as it's selected and its entry comes with the
 * URL's `goto` a moment later; a Back before that left the entry under it and the card stayed open
 * (Y5DYz1ES, H07TB7fT). A phone bar card's entry (`data-pushing`, back.svelte.ts), pushed once its
 * first frame is drawn (yuIfXSys).
 */
const afterBack = (page: Page) => {
  const backed = () => entriesLanded(page);
  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  const goBack = page.goBack.bind(page);
  const goForward = page.goForward.bind(page);
  page.goto = async (...args) => (await backed(), goto(...args));
  page.reload = async (...args) => (await backed(), await cardLeft(page), reload(...args));
  page.goBack = async (...args) => (await backed(), goBack(...args));
  page.goForward = async (...args) => (await backed(), goForward(...args));
};
/** E2E_NOW: the context's pages' clock runs from that moment on (timers untouched), see `localDay` */
export async function shiftClock(ctx: BrowserContext) {
  if (shift)
    await ctx.addInitScript((shift) => {
      const Real = Date;
      const now = () => Real.now() + shift;
      class Shifted extends Real {
        constructor(...args: [] | ConstructorParameters<DateConstructor>) {
          if (args.length === 0) super(now());
          else super(...(args as ConstructorParameters<DateConstructor>));
        }
        static now = now;
      }
      globalThis.Date = Shifted as DateConstructor;
    }, shift);
}

/**
 * The motion runtime's checks in every test (docs/decisions/one-motion-runtime.md):
 * the app reports what breaks its rules into `window.__motionViolations`, and layout shifts the
 * user didn't cause are summed in `window.__layoutShift`. Read after each test (`motionChecks`).
 * `MOTION_CHECKS=strict` makes a report fail the test; until the migration is done they're only
 * attached to it.
 */
export const MOTION_CHECKS = process.env.MOTION_CHECKS === 'strict' ? 'strict' : 'report';
/** Motion on (E2E_MOTION=1, playwright.config.ts): contexts tests make get it too */
export const MOTION_ON = process.env.E2E_MOTION === '1';
/**
 * With motion on, the rules whose reports fail a test (self-check.ts `KEPT_RULES`); the others are
 * attached to the test, like everything in a run without motion.
 */
export const MOTION_FAILS = new Set(MOTION_ON ? KEPT_RULES : []);

async function motionChecks(ctx: BrowserContext) {
  await ctx.addInitScript((mode) => {
    (window as unknown as { __motionChecks: string }).__motionChecks = mode;
    const w = window as unknown as { __layoutShift: { total: number; worst: number } };
    w.__layoutShift = { total: 0, worst: 0 };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as (PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
        })[]) {
          if (e.hadRecentInput) continue;
          w.__layoutShift.total += e.value;
          w.__layoutShift.worst = Math.max(w.__layoutShift.worst, e.value);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {
      // (Not Chromium: no layout-shift entries.)
    }
  }, MOTION_CHECKS);
}

/** What a page reported (null: it's gone or never loaded the app) */
async function readMotionChecks(page: Page) {
  return page
    .evaluate(() => {
      const w = window as unknown as {
        __motionViolations?: { rule: string; what: string; detail: string }[];
        __layoutShift?: { total: number; worst: number };
      };
      return { violations: w.__motionViolations ?? [], shift: w.__layoutShift ?? null };
    })
    .catch(() => null);
}

/**
 * The hot-path guard's reports in this test (lib/hot-path.ts, qG079enN): a builder that walks
 * every task (`coldPath`) ran between an input and its first frame, against the tap-first rule 2
 * (docs/development.md#a-tap-does-only-its-first-frame). Every page asks for the guard before the
 * app loads; each `[hot-path]` line it logs fails the test after it.
 */
const hotPaths: string[] = [];

/** The hot-path guard on in `ctx`'s pages, its reports collected into `hotPaths` */
async function hotPathGuard(ctx: BrowserContext) {
  ctx.on('console', (m) => {
    if (m.text().startsWith('[hot-path]')) hotPaths.push(m.text());
  });
  await ctx.addInitScript(() => {
    (window as unknown as { __hotPath: string }).__hotPath = 'report';
  });
}

/**
 * Waits until the app has built `name` ahead (`coldPath`; the link codes: MainApp, between inputs,
 * once the data shows). A test that taps the very moment a page shows its rows (a reload) beat it
 * there, and the hot-path guard took the builder for the tap's.
 */
export const builtAhead = (page: Page, name = 'link codes') =>
  expect
    .poll(() =>
      page.evaluate(
        (name) =>
          (window as unknown as { __coldPathRuns?: Record<string, number> }).__coldPathRuns?.[
            name
          ] ?? 0,
        name,
      ),
    )
    .toBeGreaterThan(0);

const defaults = async (ctx: BrowserContext) => {
  ctx.on('page', afterBack);
  await shiftClock(ctx);
  await motionChecks(ctx);
  await hotPathGuard(ctx);
  await ctx.addInitScript(() => {
    if (localStorage.getItem('ensydo:task-details') === null)
      localStorage.setItem('ensydo:task-details', '"panel"');
    if (localStorage.getItem('ensydo:phone-details') === null)
      localStorage.setItem('ensydo:phone-details', '"sheet"');
    if (localStorage.getItem('ensydo:board-details') === null)
      localStorage.setItem('ensydo:board-details', '"card"');
    // One-time tips (tips.svelte.ts) would pop up over what a test taps next; tips.spec turns them on.
    if (localStorage.getItem('ensydo:tips') === null) localStorage.setItem('ensydo:tips', 'false');
    // The usage statistics' question (usage-stats.ts askDue) comes once a day has passed, over what
    // a test that moves the clock taps next: never due; usage-stats.spec makes it due.
    if (localStorage.getItem('ensydo:usage-since') === null)
      localStorage.setItem('ensydo:usage-since', '9999-12-31');
    // The pull to search's hint (pull-hints.ts) would move a phone's list a moment after it opens;
    // bar-places.spec counts it from none.
    if (localStorage.getItem('ensydo:pull-peeks') === null)
      localStorage.setItem('ensydo:pull-peeks', '3');
    // The Get started checklist (get-started.svelte.ts) would sit atop the Inbox and Today, and
    // the guide (guide.svelte.ts) would dim an empty account's first minute: get-started.spec and
    // guide.spec turn them on.
    if (localStorage.getItem('ensydo:started') === null)
      localStorage.setItem(
        'ensydo:started',
        JSON.stringify({
          done: { guide: '2026-10-31T00:00:00.000Z' },
          skipped: {},
          hidden: '2026-10-31T00:00:00.000Z',
        }),
      );
    // The donate request (support.ts) comes from the third day or the 12th task on a server
    // without billing, like the e2e server: answered already, so it doesn't push lists down.
    if (localStorage.getItem('ensydo:tips-seen') === null)
      localStorage.setItem(
        'ensydo:tips-seen',
        JSON.stringify({ support: '2026-10-31T00:00:00.000Z' }),
      );
  });
  return ctx;
};

/** Layout shift the user didn't cause a page may add up to in one test (CLS's "good" is 0.1) */
export const LAYOUT_SHIFT_BUDGET = 0.1;

/** Contexts tests made with `browser.newContext` and haven't closed yet (closed after the test) */
const opened = new Set<BrowserContext>();

export const test = base.extend<{ closeContexts: void }, { browser: Browser }>({
  browser: [
    async ({ browser }, use, workerInfo) => {
      const newContext = browser.newContext.bind(browser);
      // Without motion (prefers-reduced-motion), like the config's `use`: the app's animations
      // have their own checks (motion:check, visual), and waiting for them took a third of the
      // suite's time. A test of an animation opts out: `withMotion`.
      browser.newContext = async (options) => {
        const ctx = await newContext({
          ...options,
          reducedMotion: options?.reducedMotion ?? (MOTION_ON ? 'no-preference' : 'reduce'),
          serviceWorkers: options?.serviceWorkers ?? SERVICE_WORKERS,
        });
        opened.add(ctx);
        ctx.on('close', () => opened.delete(ctx));
        // E2E_COVERAGE only (e2e/coverage.ts).
        await recordCoverage(ctx);
        if (cardsView) await yearView(ctx);
        if (listGroups) await byList(ctx);
        return defaults(ctx);
      };
      await use(browser);
      await writeCoverage(workerInfo.workerIndex);
    },
    { scope: 'worker' },
  ],
  // A context a test leaves open lives on in the worker's browser until the worker ends, its app
  // still syncing and polling: they added up to ~2 GB per worker over a release run, and with the
  // Android emulator beside it a runner ran out of memory (0.85 GB free) and every test running
  // then timed out at once (local.spec ×3; Jt5brE1g). So they're closed after each test.
  closeContexts: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures it needs from it
    async ({}, use, testInfo) => {
      hotPaths.length = 0;
      await use();
      cardsView = false;
      listGroups = false;
      // The motion runtime's checks (motionChecks), before the pages go.
      const found: string[] = [];
      const fails: string[] = [];
      for (const ctx of opened)
        for (const page of ctx.pages()) {
          const r = await readMotionChecks(page);
          if (!r) continue;
          for (const v of r.violations) {
            found.push(`${v.rule} ${v.what}: ${v.detail}`);
            if (MOTION_FAILS.has(v.rule)) fails.push(`${v.rule} ${v.what}: ${v.detail}`);
          }
          if (r.shift && r.shift.total > LAYOUT_SHIFT_BUDGET)
            found.push(
              `layout-shift ${r.shift.total.toFixed(3)} (worst ${r.shift.worst.toFixed(3)})`,
            );
        }
      for (const f of found) testInfo.annotations.push({ type: 'motion-check', description: f });
      await Promise.all([...opened].map((ctx) => ctx.close().catch(() => {})));
      // (Before the motion checks: a builder in a tap is the cause of a slow frame, not its effect.)
      expect(hotPaths.splice(0), 'the hot-path guard: a whole-account builder in a tap').toEqual(
        [],
      );
      if (MOTION_CHECKS === 'strict') expect(found, 'motion runtime checks').toEqual([]);
      else expect(fails, 'motion runtime checks (motion on)').toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * A pull request's e2e run (ci.yml) runs without the service worker unless a test asks for it
 * (E2E_SERVICE_WORKERS=block): every fresh context installed it and it precached ~360 files during
 * the app's boot, a third of a typical test's time (DmdsSQ29: 5.6 → 4.0 min on six heavy specs).
 * The release's suite keeps it on everywhere. A test that needs it: `withServiceWorker`.
 */
export const SERVICE_WORKERS: 'allow' | 'block' =
  process.env.E2E_SERVICE_WORKERS === 'block' ? 'block' : 'allow';

/** For a test that needs the service worker: `browser.newContext(withServiceWorker)` (`test.use`
 * doesn't reach it, nor `page`) */
export const withServiceWorker = { serviceWorkers: 'allow' } as const;

/**
 * For a test that checks an animation: `browser.newContext(withMotion)`, or for `page`
 * `page.emulateMedia(withMotion)` (`test.use` doesn't reach it)
 */
export const withMotion = { reducedMotion: 'no-preference' } as const;

/**
 * A client address of its own (X-Forwarded-For from 198.18.0.0/15, for benchmarks: not a private
 * one, so the server takes it for the client's; it trusts 127.0.0.1 and the e2e stack's network
 * as proxies). Otherwise every test comes from one address, and the server limits some requests
 * per address: 20 sign-ups and reset emails an hour (auth.ts `perIp`, counted in the database
 * the billing server shares), 30 passkey challenges a minute (SlBBey7H). A test that creates a
 * password account or asks for a reset email or a passkey uses it, or the suite's total goes
 * over and the last ones get 429s (a release run: no recovery key, no reset email; 63AEQtbW).
 * Not for every context: the header makes cross-origin fetches send a CORS preflight.
 * `browser.newContext({ ...options, ...ownAddress() })`
 */
export const ownAddress = () => ({ extraHTTPHeaders: { 'X-Forwarded-For': anAddress() } });
const anAddress = () => `198.${18 + randomInt(2)}.${randomInt(256)}.${1 + randomInt(254)}`;

/** A passphrase, for local mode's old locked profiles and old key blobs (passphrase-blob.spec) */
export const PASSPHRASE = 'correct horse battery staple';
/** The login password of every account `setUp`, `anotherDevice` and `login` make */
export const PASSWORD = 'e2e-password-123';
/**
 * The email of the account `setUp` makes for `user`: `user@example.test`, unless another worker of
 * this run has taken that name already (ruLJ3qIS). Then the name gets a suffix of this worker's
 * own, the same in every call here. Copies of a test under `--repeat-each` start side by side and
 * made the same `${Date.now()}` name in the same millisecond. Their sign-ups asked for two codes
 * to one address, the second request's code replaced the first's, and one setUp failed with
 * `400 wrong_code` (else the two tests shared an account).
 */
export const emailOf = (user: string) => `${ownName(user)}@example.test`;

const owned = new Map<string, string>();
let claims: string | undefined;

/** `user`, unless another worker of this run claimed it first: then a variant (names.ts). */
function ownName(user: string): string {
  let name = owned.get(user);
  if (name === undefined) {
    name = claimName((claims ??= runClaims()), user);
    owned.set(user, name);
  }
  return name;
}

/** A new visitor's start screen: on to the login (the app works without an account too). */
export const haveAccount = (page: Page) => page.getByTestId('start-login').click();

/**
 * Logs in as `name` on the login screen: its email (emailOf) and PASSWORD, as a person types them.
 * The account is made first over HTTP when it doesn't exist yet (in a context of its own, so the
 * page isn't signed in by it): a new one then goes on to its recovery key (the password unlocks),
 * one `setUp` made opens unlocked too (its blob's login slot is the password's).
 */
export async function login(page: Page, name: string) {
  const base = test.info().project.use.baseURL!;
  const req = await apiRequest.newContext({ baseURL: base });
  try {
    await apiAccount(req, name);
    // Its session goes again: it isn't one of the account's devices.
    await req.post('/api/auth/logout');
  } finally {
    await req.dispose();
  }
  await page.goto('/');
  // The start screen, unless this browser has logged in before. A new browser's first load
  // (the app's chunks, then the login check) took over 5 s once in a full run under load.
  const card = page.getByTestId('auth-card');
  await expect(card.or(page.getByTestId('start-screen'))).toBeVisible({ timeout: 15_000 });
  if (await page.getByTestId('start-screen').isVisible()) await haveAccount(page);
  // By ID: in any language.
  await page.locator('#email').fill(emailOf(name));
  await page.locator('#password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  // Argon2id at the account's parameters in the browser first.
  await expect(page.getByTestId('login-submit')).toHaveCount(0, { timeout: 15_000 });
  await throttle(page);
}

/**
 * The rows (not a dragged one's copy in dnd-kit's overlay: still there, hidden, a moment after it
 * has landed on its row, no5wAZD6; nor a row going, `[data-leaving-row]`: moved to another section, it's there twice until its exit ends)
 */
export const TASK_ROWS = '[data-testid=task]:not([data-dnd-overlay] *):not([data-leaving-row])';
export const tasks = (page: Page) => page.locator(TASK_ROWS);

/**
 * The day heading a row sits under (a grouped view: rows don't repeat their group's day as a chip).
 * The heading's own day, without its faint date.
 */
export const dayHeading = (row: Locator) =>
  row.evaluate((el) => {
    let found: Element | undefined;
    for (const h of document.querySelectorAll('[data-testid=group]')) {
      if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) found = h;
    }
    return found?.querySelector('[data-section-label]')?.textContent?.trim() ?? '';
  });

/**
 * Appended to a CSS selector of an open task's parts (`[data-detail-title]${NOT_WARM}`): not in
 * WarmCard's copies, a task's details and a new task's card built unseen (inert, aria-hidden)
 * while the app is idle after a start and taken away a moment later. An unscoped `.first()` or
 * `querySelector` took such a copy (title-blur, e0kL5I9e).
 */
export const NOT_WARM = ':not(.warm-card *)';
/**
 * Every local edit asked for is stored (`data-saving` on <html> while the edit queue works). A
 * drop shows its new order at once and stores it a moment later: a reload in between loses it.
 */
export const saved = (page: Page) => expect(page.locator('html[data-saving]')).toHaveCount(0);
/**
 * Holds the app's local writes back: a second connection to its database keeps a write
 * transaction open (a request after each other) until the returned function lets go, so an edit
 * asked for meanwhile is stored, and shown, only then. For edits made one after the other before
 * the first is back.
 */
export async function holdWrites(page: Page) {
  await page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((d) =>
      /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
    )!.name!;
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const open = indexedDB.open(name);
      open.onsuccess = () => done(open.result);
      open.onerror = () => fail(open.error);
    });
    const w = window as unknown as { __holding?: boolean };
    w.__holding = true;
    await new Promise<void>((held) => {
      const store = db.transaction(['records', 'meta'], 'readwrite').objectStore('meta');
      const again = () => {
        const get = store.get('-');
        get.onsuccess = () => (w.__holding ? again() : db.close());
        held();
      };
      again();
    });
  });
  return () =>
    page.evaluate(() => ((window as unknown as { __holding?: boolean }).__holding = false));
}
/** What `firstFrame` saw of the elements matching its selector */
export interface FrameShot {
  /** How many matched */
  count: number;
  /** The first one's text (whitespace squeezed), null if none */
  text: string | null;
  /** The first one's attributes asked for */
  attrs: Record<string, string | null>;
}

/**
 * What the page shows on the first frame drawn after an input, while its local writes are held
 * back (holdWrites): every change made in the app shows in the frame of the tap, before its write,
 * the read-back and the view rebuilt after it (gMAtEoIl). `act` makes the input (a click: from its
 * pointerup, the same task as the click; or with `on: 'keydown'` a key); the first frame after the
 * event's task is sampled (in a ResizeObserver,
 * after the app's own animation frame callbacks and layout, as `frames` does) for `selector`.
 * The writes go on afterwards; `saved(page)` waits for them.
 */
export async function firstFrame(
  page: Page,
  act: () => Promise<unknown>,
  selector: string,
  { attrs = [], on = 'click' }: { attrs?: string[]; on?: 'click' | 'keydown' } = {},
): Promise<FrameShot> {
  const release = await holdWrites(page);
  try {
    await page.evaluate(
      ([sel, names, type]) => {
        const w = window as unknown as { __firstFrame?: Promise<unknown> };
        w.__firstFrame = new Promise((done) => {
          const tick = document.createElement('div');
          tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
          document.body.append(tick);
          let armed = false;
          const ro = new ResizeObserver(() => {
            if (!armed) return;
            ro.disconnect();
            tick.remove();
            const all = document.querySelectorAll(sel);
            const el = all[0];
            done({
              count: all.length,
              text: el ? (el.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
              attrs: Object.fromEntries(names.map((n) => [n, el?.getAttribute(n) ?? null])),
            });
          });
          ro.observe(tick);
          // Capture, first: the app's own handlers run after it in the same task.
          const types = type === 'click' ? ['pointerup', 'click'] : [type];
          const arm = () => {
            for (const t of types) removeEventListener(t, arm, { capture: true });
            requestAnimationFrame(() => {
              armed = true;
              tick.style.width = '2px';
            });
          };
          for (const t of types) addEventListener(t, arm, { capture: true });
        });
      },
      [selector, attrs, on] as const,
    );
    await act();
    const shot = (await page.evaluate(() =>
      Promise.race([
        (window as unknown as { __firstFrame: Promise<unknown> }).__firstFrame,
        new Promise((done) => setTimeout(() => done(null), 5000)),
      ]),
    )) as FrameShot | null;
    if (!shot) throw new Error('firstFrame: no frame was sampled after the input');
    return shot;
  } finally {
    await release();
  }
}
/** The page's local database, raw: its local key (a plain browser keeps it as is) and records */
async function rawLocal(page: Page) {
  return page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((d) =>
      /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
    )!.name!;
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    const tx = db.transaction(['records', 'meta'], 'readonly');
    const key = tx.objectStore('meta').get('localKey');
    const all = tx.objectStore('records').getAll();
    await new Promise((ok) => (tx.oncomplete = ok));
    db.close();
    // Bytes as arrays: page.evaluate hands back plain values
    const rows = (all.result as Record<string, unknown>[]).map((r) =>
      Object.fromEntries(
        Object.entries(r).map(([k, v]) => [k, v instanceof Uint8Array ? { u8: [...v] } : v]),
      ),
    );
    return { key: (key.result as { value: string } | undefined)?.value, rows };
  });
}

const bytesBack = (row: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k,
      v && typeof v === 'object' && 'u8' in v ? new Uint8Array((v as { u8: number[] }).u8) : v,
    ]),
  );

/**
 * The records the page's local database holds, opened with its local key (they're sealed at
 * rest: docs/crypto-details.md). For tests that look at or change the device's own copy.
 */
export async function localRecords(page: Page): Promise<LocalRecord[]> {
  const { key, rows } = await rawLocal(page);
  const c = await localCrypto();
  return rows.map((raw) => {
    const row = bytesBack(raw);
    return isSealedRow(row) ? c.openRecord(c.key(key!), row) : (row as unknown as LocalRecord);
  });
}

/**
 * Everything the page's local database holds that a person wrote: its records, and as text the
 * edits kept of what's gone (`rescued`, History's Drafts) and what's begun and not sent (`drafts`).
 */
export async function localWritten(page: Page) {
  const raw = await page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((d) =>
      /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
    )!.name!;
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    const tx = db.transaction(['meta', 'drafts'], 'readonly');
    const rescued = tx.objectStore('meta').get('rescued');
    const key = tx.objectStore('meta').get('localKey');
    const drafts = tx.objectStore('drafts').getAll();
    await new Promise((ok) => (tx.oncomplete = ok));
    db.close();
    return {
      key: (key.result as { value: string }).value,
      rescued: (rescued.result as { value: string } | undefined)?.value ?? '',
      drafts: (drafts.result as { key: string; s?: Uint8Array }[]).flatMap((d) =>
        d.s ? [{ key: d.key, s: [...d.s] }] : [],
      ),
    };
  });
  const c = await localCrypto();
  const key = c.key(raw.key);
  return {
    records: await localRecords(page),
    rescued: c.isSealedString(raw.rescued)
      ? c.openString(key, 'meta', 'rescued', raw.rescued)
      : raw.rescued,
    drafts: raw.drafts.map(
      (d) => `${d.key} ${JSON.stringify(c.openJson(key, 'drafts', d.key, new Uint8Array(d.s)))}`,
    ),
  };
}

/**
 * A row of one of the local database's sealed tables (drafts, previews, calendars:
 * lib/sealed-store.ts), opened with the local key; its files' bytes as they are. Undefined when
 * there's none.
 */
export async function localSealedRow<T>(page: Page, table: string, key: string) {
  const got = await page.evaluate(
    async ({ table, key }) => {
      const name = (await indexedDB.databases()).find((d) =>
        /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
      )!.name!;
      const db = await new Promise<IDBDatabase>((ok, fail) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
      });
      const tx = db.transaction(['meta', table], 'readonly');
      const k = tx.objectStore('meta').get('localKey');
      const row = tx.objectStore(table).get(key);
      await new Promise((ok) => (tx.oncomplete = ok));
      db.close();
      const s = (row.result as { s?: Uint8Array } | undefined)?.s;
      return { key: (k.result as { value: string }).value, s: s ? [...s] : null };
    },
    { table, key },
  );
  if (!got.s) return undefined;
  const c = await localCrypto();
  return c.openJson<T>(c.key(got.key), table, key, new Uint8Array(got.s));
}

/** Changes one record in the page's local database only, sealed as the app stores it. */
export async function changeLocalRecord(
  page: Page,
  id: string,
  change: (r: LocalRecord) => LocalRecord,
) {
  const { key } = await rawLocal(page);
  const c = await localCrypto();
  const r = (await localRecords(page)).find((x) => x.id === id)!;
  const row = c.sealRecord(c.key(key!), change(r));
  const sent = Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? { u8: [...v] } : v]),
  );
  await page.evaluate(
    async (raw) => {
      const row = Object.fromEntries(
        Object.entries(raw).map(([k, v]) => [
          k,
          v && typeof v === 'object' && 'u8' in v ? new Uint8Array((v as { u8: number[] }).u8) : v,
        ]),
      );
      const name = (await indexedDB.databases()).find((d) =>
        /^ensydo-(?!.*-(meaning|ai)$)/.test(d.name ?? ''),
      )!.name!;
      const db = await new Promise<IDBDatabase>((ok, fail) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
      });
      const tx = db.transaction('records', 'readwrite');
      tx.objectStore('records').put(row);
      await new Promise((ok) => (tx.oncomplete = ok));
      db.close();
    },
    sent as Record<string, unknown>,
  );
}
/** A dropped task's copy has landed on its row (until then a new drag doesn't start) */
export const landed = (page: Page) => expect(page.locator('[data-landing]')).toHaveCount(0);
/** Delete is tucked away in the details' ⋯ menu. */
export const deleteFromDetail = async (detail: Locator) => {
  await detail.getByRole('button', { name: 'More' }).click();
  await detail.page().getByRole('menuitem', { name: 'Delete task' }).click();
};
/** Picks an item from the open task's ⋯ menu (a sheet on a phone). */
/** How many sheets have a history entry (closeOnBack); Kit keeps page state devalue-encoded. */
export const layers = (page: Page) =>
  page.evaluate(() => {
    const raw = history.state?.['sveltekit:metadata']?.state;
    if (!raw) return 0;
    const flat = JSON.parse(raw);
    return flat[flat[0].layers]?.length ?? 0;
  });
/**
 * Reloads once no sheet has a history entry left and every local edit is stored. A sheet closed
 * just before leaves its entry with `history.back()` a task later (back.svelte.ts); landing just
 * after the reload started, that Back cancelled it (`page.reload: net::ERR_ABORTED`, PBdv0nRX).
 * An edit still being written is lost (a drop, a new task, a comment draft: A2UeaoMz).
 * The entries waited for here too, not only in `afterBack`: a page of a context made without these
 * fixtures (the screenshots') came back to the phone's task closed just before, open again.
 */
export async function reload(page: Page) {
  await expect.poll(() => layers(page)).toBe(0);
  await entriesLanded(page);
  await cardLeft(page);
  await saved(page);
  await page.reload();
}
/** ⋯ → an item; one of the rarely used ones (Share, View, Change) after More */
export const fromMore = async (page: Page, testid: string) => {
  // (A row's dropdown still closing holds a More of its own and keeps the page inert; Q8IXQNSu)
  await expect(page.locator('[data-testid="task-menu"][role="menu"]')).toHaveCount(0);
  await page.getByTestId('task-detail').getByTestId('detail-more').click();
  const more = page
    .locator('[data-testid="more-menu"], [data-testid="more-sheet"]')
    .getByTestId('more-expand');
  await more.waitFor();
  if (!(await page.getByTestId(testid).isVisible())) await more.click();
  await page.getByTestId(testid).click();
};
/**
 * What in `root` (itself included) scrolls sideways: a scroller whose content is wider than it
 * (J4Z80KOe: the phone ⋯ sheet's hairline, full width plus its margins, let the sheet move
 * sideways under the finger). `[]` when nothing does. A scroller meant to scroll sideways (a chip
 * row) carries `data-scroll-x` and is left out.
 */
export const sidewaysScrollers = (root: Locator) =>
  root.evaluate((r) =>
    [r, ...r.querySelectorAll('*')]
      .filter(
        (el) =>
          !el.closest('[data-scroll-x]') &&
          el.scrollWidth > el.clientWidth + 1 &&
          !['visible', 'hidden', 'clip'].includes(getComputedStyle(el).overflowX),
      )
      .map((el) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').slice(0, 60)}`),
  );
/** What the app says about what just happened: the Undo button (with its words) or a banner */
export const toast = (page: Page, text: string) =>
  page.locator('[data-feedback], [data-notice]').filter({ hasText: text });
/** Desktop: Settings, from the account menu at the top of the sidebar */
export const openSettings = async (page: Page) => {
  await page.getByTestId('sidebar-account').click();
  await page.getByTestId('open-settings').click();
};
/** The Admin menu (admins only), from the account menu */
export const openAdmin = async (page: Page) => {
  await page.getByTestId('sidebar-account').click();
  await page.getByTestId('open-admin').click();
};
/** The account menu at the bottom of the sidebar */
export const account = async (page: Page, item: 'Settings' | 'Log out') => {
  if (item === 'Settings') return openSettings(page);
  await page.getByRole('button', { name: 'Account' }).first().click();
  await page.getByRole('menuitem', { name: item }).click();
};
/** Phones: the header's ⋯, the list's own sheet (ListSheet); desktop has no such thing. */
export const headerMore = (page: Page) => page.locator('[data-header-more]:visible');
/** Adds from the header: desktop its + menu, phones Add in its ⋯ (not a task: that's the bar's +). */
export async function headerAdd(page: Page, kind: 'task' | 'note' | 'habit' | 'section') {
  if (!(await page.getByTestId('header-add').isVisible()) && (await headerMore(page).count())) {
    await headerMore(page).click();
    await page.getByTestId('list-sheet-add').click();
    await page.getByTestId(`list-sheet-add-${kind}`).click();
    return;
  }
  await page.getByTestId('header-add').click();
  await page.getByTestId(`header-add-${kind}`).click();
}
/** Opens the view's options: its button in the header (phones: the View sheet). */
export const viewOptions = async (page: Page) => {
  await page.getByTestId('view-options').click();
};
/** Chooses Sort or Group in the open view options: each a select (l5egLrdw). */
export const viewChoice = async (page: Page, name: 'Sort' | 'Group', choice: string) => {
  const field = page.getByRole('combobox', { name, exact: true });
  await field.click();
  await page.getByRole('option', { name: choice, exact: true }).click();
  await expect(field).toHaveText(choice);
  // (Closed, so the next Escape closes the view options, not the select fading out)
  await expect(page.getByRole('listbox')).toHaveCount(0);
};
/** Sets the sort's direction in the open view options: one button that turns it over. */
export const viewOrder = async (page: Page, label: string) => {
  const order = page.getByTestId('view-order');
  if ((await order.textContent())?.trim() !== label) await order.click();
  await expect(order).toHaveText(label);
};
/** Opens More in the open view options (title lines, description, the rarer choices). */
export const viewMore = async (page: Page) => {
  const more = page.getByTestId('view-more');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
};
/** A list's layout, in the view options. */
export const setLayout = async (page: Page, layout: 'List' | 'Board') => {
  await viewOptions(page);
  await page
    .getByRole('radiogroup', { name: 'Layout' })
    .getByRole('radio', { name: layout })
    .click();
  // Switching the layout builds the page anew, and focus can leave the menu for a moment.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('view-options-menu')).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  // And the old layout is gone (on a slow machine the list's add rows linger beside the board's).
  await expect(page.getByTestId('board')).toHaveCount(layout === 'Board' ? 1 : 0);
  if (layout === 'Board') await expect(page.getByTestId('add-row')).toHaveCount(0);
};
/**
 * Phones, a task open in place (or a new task's card): where `el` is drawn against the list's veil
 * (MainPane `.row-veil`) at its middle: `under` it (it recedes with the list), `over` it, or
 * `none` (no veil up, or it isn't there).
 */
export async function againstVeil(el: Locator): Promise<'under' | 'over' | 'none'> {
  return el.evaluate((node) => {
    const veil = document.querySelector<HTMLElement>('[data-testid=row-veil]');
    if (!veil) return 'none';
    const s = getComputedStyle(veil);
    if (s.visibility !== 'visible' || parseFloat(s.opacity) <= 0.1) return 'none';
    const r = node.getBoundingClientRect();
    // (It takes no taps: let it be hit for the look.)
    veil.style.pointerEvents = 'auto';
    const stack = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    veil.style.pointerEvents = '';
    const v = stack.indexOf(veil);
    const own = stack.findIndex((e) => node === e || node.contains(e));
    if (v < 0) return 'none';
    return own >= 0 && own < v ? 'over' : 'under';
  });
}

/**
 * Phones, a task open in place (or a new task's card): `el` recedes with the rest of the list,
 * under the list's veil. False once the veil is gone again, or if `el` is drawn over it.
 */
export async function steppedBack(el: Locator) {
  return (await againstVeil(el)) === 'under';
}

/** A frame `frames` sampled: where the element showed, at `t` (document.timeline) */
type Frame = { top: number; height: number; opacity: number; t: number };

/**
 * The clip animation `start` sets off on an element (a card's ride into or out of its row, the
 * runtime's `clip` track): its length and the height it shows at its first and last keyframe (what
 * the `inset(…)` leaves of the element's box). Only one begun after `start` began: one still
 * running from before (the card's opening ride, from its row's strip) isn't it. Waits for it 2 s at
 * most; null when the element went or rested without one. "It animates, and to where" from the
 * app's own animation, not from the frames a busy runner happened to draw (JyStn75A).
 */
export async function clipRide(page: Page, selector: string, start: () => Promise<unknown>) {
  await page.evaluate((sel) => {
    const w = window as unknown as { __clipBefore?: WeakSet<Animation> };
    w.__clipBefore = new WeakSet(document.querySelector(sel)?.getAnimations() ?? []);
  }, selector);
  await start();
  return page.evaluate(
    (sel) =>
      new Promise<{ duration: number; from: number; to: number } | null>((done) => {
        const before = (window as unknown as { __clipBefore: WeakSet<Animation> }).__clipBefore;
        const t0 = performance.now();
        const look = () => {
          const el = document.querySelector(sel);
          const ride = el
            ?.getAnimations()
            .filter(
              (a) =>
                !before.has(a) &&
                (a.playState === 'running' || a.pending) &&
                a.effect instanceof KeyframeEffect &&
                a.effect.getKeyframes().some((k) => k.clipPath !== undefined),
            )
            .at(-1);
          if (el && ride) {
            // (The inset's px are the untransformed box's.)
            const h = (el as HTMLElement).offsetHeight;
            const shown = (clip: unknown) => {
              const inset = String(clip).match(/^inset\(([^)]*?)(?: round [^)]*)?\)$/)?.[1];
              const [t = '0', , b = t] = inset?.split(/\s+/) ?? [];
              const px = (v: string) =>
                v.endsWith('%') ? (parseFloat(v) / 100) * h : parseFloat(v) || 0;
              return inset ? Math.max(0, h - px(t) - px(b)) : h;
            };
            const keys = (ride.effect as KeyframeEffect)
              .getKeyframes()
              .filter((k) => k.clipPath !== undefined);
            const duration = Number(ride.effect!.getComputedTiming().duration) || 0;
            return done({
              duration,
              from: shown(keys[0]!.clipPath),
              to: shown(keys.at(-1)!.clipPath),
            });
          }
          if (!el || performance.now() - t0 > 2000) return done(null);
          requestAnimationFrame(look);
        };
        look();
      }),
    selector,
  );
}

/**
 * What the first matching element looks like on each frame (null while it isn't there); `start`
 * runs after sampling began (the action that makes it move). Sampled for `ms` after `start`
 * returned, then on until the motion is over: the element at rest (no finite animation running on
 * it or inside it), or with `until: 'gone'` (a close) until it's gone. A busy runner began the
 * motion late, or drew no frame for a while: a fixed window ended with the card still at its old
 * size (layout.spec, vWhUzD2O: 8 of 20 runs). 10 s at most.
 *
 * Sampled as each frame is drawn: in a ResizeObserver on a box resized every frame, which runs
 * after the app's own animation frame callbacks and layout. A sampler's own animation frame
 * callback ran before the app's and saw what it hadn't placed yet (a card under reduced motion
 * "31 px high" on its first frame). `end` on the result: the time of the last frame sampled (with
 * `until: 'gone'`, the first one it was gone on).
 */
export async function frames(
  page: Page,
  selector: string,
  start: () => Promise<unknown>,
  ms = 450,
  { until = 'rest' }: { until?: 'rest' | 'gone' } = {},
) {
  const sampled = page.evaluate(
    ([sel, until]) =>
      new Promise<{ out: (Frame | null)[]; gone?: number; end: number }>((done) => {
        const out: (Frame | null)[] = [];
        const t0 = performance.now();
        let seen = false;
        /** When it was first seen gone, having been there */
        let gone: number | undefined;
        const moving = (el: Element) =>
          el.getAnimations({ subtree: true }).some((a) => {
            const end = a.effect?.getComputedTiming().endTime;
            return (
              (a.playState === 'running' || a.pending) &&
              typeof end === 'number' &&
              Number.isFinite(end)
            );
          });
        const sample = () => {
          const el = document.querySelector(sel);
          const r = el?.getBoundingClientRect();
          // The height that shows: a clip (`inset(…)`) uncovering or folding it takes its share.
          const style = el && getComputedStyle(el);
          const inset = style?.clipPath.match(/^inset\(([^)]*?)(?: round [^)]*)?\)$/)?.[1];
          const [t = '0', , b = t] = inset?.split(/\s+/) ?? [];
          const px = (v: string) =>
            v.endsWith('%') ? (parseFloat(v) / 100) * r!.height : parseFloat(v) || 0;
          const cut = inset ? px(t) + px(b) : 0;
          out.push(
            el && r
              ? {
                  top: r.top + (inset ? px(t) : 0),
                  height: Math.max(0, r.height - cut),
                  opacity: Number(style!.opacity),
                  t: Number(document.timeline.currentTime),
                }
              : null,
          );
          if (seen && !el) gone ??= Number(document.timeline.currentTime);
          seen ||= !!el;
          // `ms` after `start` has returned (set below): counted from before it, a slow trigger (a
          // menu opened and clicked on a busy runner) took up the whole window, and the motion
          // began after sampling ended (motion.spec, Z8eNLuTu).
          const end = (window as { __framesEnd?: number }).__framesEnd;
          const now = performance.now();
          const over =
            end !== undefined &&
            now >= end &&
            (until === 'gone' ? seen && !el : !el || !moving(el));
          return over || now > t0 + 10_000;
        };
        const tick = document.createElement('div');
        tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
        document.body.append(tick);
        let stop = false;
        const ro = new ResizeObserver(() => {
          if (stop || !sample()) return;
          stop = true;
          ro.disconnect();
          tick.remove();
          done({ out, gone, end: Number(document.timeline.currentTime) });
        });
        ro.observe(tick);
        let wide = false;
        const frame = () => {
          if (stop) return;
          wide = !wide;
          tick.style.width = wide ? '2px' : '1px';
          requestAnimationFrame(frame);
        };
        delete (window as { __framesEnd?: number }).__framesEnd;
        requestAnimationFrame(frame);
      }),
    [selector, until] as const,
  );
  await start();
  await page.evaluate((ms) => {
    (window as { __framesEnd?: number }).__framesEnd = performance.now() + ms;
  }, ms);
  const { out, gone, end } = await sampled;
  return Object.assign(
    out.filter((f) => f !== null),
    { gone, end },
  );
}

/**
 * Whether frames() saw a motion of about `ms` on its way: a frame for which `midway` holds, or none
 * could have, as the renderer drew nothing for that long (two frames, or the last one and the
 * first it was gone on, `ms` or more apart). A busy runner drew no frame of a sheet's whole slide
 * (VKap1GZ5); a sheet that pops shows neither, its frames come ~16 ms apart on both sides.
 */
export function seenMidway(
  out: Frame[] & { gone?: number },
  midway: (f: Frame) => boolean,
  ms: number,
) {
  if (out.some(midway)) return true;
  const times = [...out.map((f) => f.t), ...(out.gone === undefined ? [] : [out.gone])];
  return times.some((t, i) => i > 0 && t - times[i - 1]! >= ms);
}

/**
 * Mid-drag: moves the pointer to the top (or bottom) edge of the row `onto` and holds it there
 * until the dragged row `dragged` shows above (below) it. The rows slide while a drag goes on (the
 * other selected ones leave, gaps open): measured mid-slide, the pointer ended on the wrong half
 * of `onto` once the slide was over, and the drop landed on its other side (a3ZboNIW).
 */
export async function aimDrag(
  page: Page,
  dragged: string,
  onto: string,
  below: boolean,
  timeout?: number,
) {
  const row = (title: string) => tasks(page).filter({ hasText: title });
  await expect(async () => {
    await settled(page);
    const box = (await row(onto).boundingBox())!;
    // Across the row, from its other edge: dnd-kit moves the gap as the pointer passes.
    await page.mouse.move(box.x + 40, below ? box.y + 2 : box.y + box.height - 2, { steps: 3 });
    await page.mouse.move(box.x + 40, below ? box.y + box.height - 2 : box.y + 2, { steps: 6 });
    await settled(page);
    const [d, o] = [(await row(dragged).boundingBox())!, (await row(onto).boundingBox())!];
    expect(below ? d.y > o.y : d.y < o.y).toBe(true);
  }).toPass({ timeout });
}

/**
 * Where the view of the scroller holding `el` starts on the screen: below the glass header laid
 * over it (lib/glass.ts pads it by as much, its scroll-padding), else the scroller's own top.
 */
export const viewTop = (el: Locator) =>
  el.evaluate((e) => {
    const s = e.closest<HTMLElement>('.overflow-y-auto, [data-glass-scroller]') ?? e;
    return s.getBoundingClientRect().top + (parseFloat(getComputedStyle(s).scrollPaddingTop) || 0);
  });

/** Whether `el` has scrolled away above its view's start (under the glass header, or out) */
export const scrolledAway = async (el: Locator) =>
  (await el.boundingBox())!.y + (await el.boundingBox())!.height <= (await viewTop(el)) + 0.5;

/**
 * Desktop: where the page's sheet (the inset's ::before, redesign.css) ends on the right, px. It
 * ends before a task panel that is a sheet of its own beside it (a board's, the calendar's).
 */
export const sheetRight = (a: Page) =>
  a.evaluate(() => {
    const inset = document.querySelector<HTMLElement>('[data-slot=sidebar-inset]')!;
    return (
      inset.getBoundingClientRect().right - parseFloat(getComputedStyle(inset, '::before').right)
    );
  });
/** Waits until nothing is animating any more (rows sliding in, cards growing; not spinners). */
export async function settled(page: Page) {
  // Checked every frame in the page (not every 100 ms from here: most calls found a fade about to
  // end and then waited out the rest of the 100 ms).
  const still = await page.evaluate(async () => {
    const running = () =>
      document
        .getAnimations()
        // (Not the countdowns of an Undo or a note, TimeLeft: they run for seconds.)
        .filter(
          (a) =>
            a.playState === 'running' &&
            a.effect?.getTiming().iterations !== Infinity &&
            // (Not the phone's scroll indicator: on a scroll timeline, it follows the scroll)
            (a.timeline === null || a.timeline instanceof DocumentTimeline) &&
            !/time-(ring|bar)$/.test((a as CSSAnimation).animationName ?? ''),
        );
    const until = performance.now() + 5000;
    while (running().length && performance.now() < until)
      // (A frame, or 50 ms in a hidden page, where frames don't come.)
      await new Promise((r) => (requestAnimationFrame(r), setTimeout(r, 50)));
    return running().map((a) => {
      const el = (a.effect as KeyframeEffect | null)?.target as HTMLElement | null;
      const name =
        (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? '';
      return `${a.constructor.name} ${name} on ${el?.tagName}.${String(el?.className).slice(0, 60)}`;
    });
  });
  if (still.length) throw new Error(`Still animating after 5 s: ${still.join('; ')}`);
}

/**
 * Phones: a tool or place from the bar's cards. Routines and Calendar: the bar's button when a
 * slot opens it, else Browse's row; Updates, History and Settings in Browse's head; Search: its
 * card's search bar.
 */
export const phoneTool = async (
  page: Page,
  id: 'habits' | 'calendar' | 'updates' | 'history' | 'search' | 'settings',
) => {
  // (A tool the bar has is its button there; Browse's row has the others)
  const inBar = page.locator(`[data-nav-button][data-value="${id}"]`);
  if (id !== 'search' && (await inBar.count())) {
    await inBar.click();
    await expect(inBar).toHaveAttribute('aria-current', 'page');
    return;
  }
  const menu = id === 'search' ? 'go' : 'places';
  const card = await openNavMenu(page, menu);
  await card
    .getByTestId(
      id === 'search'
        ? 'nav-search'
        : id === 'habits' || id === 'calendar'
          ? `tool-${id}`
          : `browse-${id}`,
    )
    .click();
  await expect(page.getByTestId(`nav-menu-${menu}`)).toHaveCount(0);
};
/** The bar's cards: Browse (`places`), Search (`go`) */
export type NavMenuId = 'places' | 'go';
/**
 * Phones: opens one of the bar's menus (again while a sheet closing above the bar still takes the
 * press; not once it's open and still coming: a second press closes it, and on a busy machine one
 * try after the other did until the test timed out, A2UeaoMz).
 */
export const openNavMenu = async (page: Page, menu: NavMenuId) => {
  const fab = page.getByTestId(`fab-${menu}`);
  // While Undo speaks of a task moved elsewhere, Places is that list (a tap follows it): Places
  // is back once that Undo has gone (bJcSv1Do).
  if (menu === 'places')
    await expect(page.locator('nav [data-testid=undo-show]')).toHaveCount(0, { timeout: 10_000 });
  // Open already? The bar's buttons say so (a card still closing keeps its test ID meanwhile, so
  // it isn't asked).
  const isOpen = async () => (await fab.getAttribute('aria-expanded')) === 'true';
  await expect(async () => {
    if (!(await isOpen())) await fab.click();
    await expect(page.getByTestId(`nav-menu-${menu}`)).toBeVisible({ timeout: 1000 });
  }).toPass();
  return page.getByTestId(`nav-menu-${menu}`);
};
/**
 * Phones: the list header's View, a sheet (ViewSheet): the view's options in Tasks, the tool's
 * views (`view-sheet-view:<id>`, `view-sheet-range:<r>`) elsewhere, Filter (`view-sheet-view-filter`).
 */
export const openViewSheet = async (page: Page) => {
  const sheet = page.getByTestId('view-sheet');
  await expect(async () => {
    if (!(await sheet.isVisible())) await page.getByTestId('view-options').click();
    await expect(sheet).toHaveAttribute('data-state', 'open', { timeout: 1000 });
  }).toPass();
  return sheet;
};
/** Phones: Browse: the box of places, lists and saved filters (the desktop's sidebar) */
export const allLists = async (page: Page) => {
  const menu = await openNavMenu(page, 'places');
  const box = menu.getByTestId('all-lists-box');
  await expect(box).toBeVisible();
  return box;
};
/** Phones: a view or list from Browse (the places on top, the lists under them). */
export const phoneView = async (page: Page, name: string) => {
  const re = new RegExp(`^${name}`);
  const menu = await openNavMenu(page, 'places');
  // (A row's link, by its name: the sidebar's rows hold more than it, their ⋯ and counts.)
  await menu.getByTestId('all-lists-box').getByRole('link', { name: re }).first().click();
  await expect(menu).toHaveCount(0);
};
/**
 * Opens a smart view kept out of the navigation (nav.svelte.ts HIDDEN_VIEWS: Anytime, Someday) by
 * its address, as a link inside the app would (SvelteKit's router, no reload).
 */
export const openHidden = async (
  page: Page,
  view: 'anytime' | 'someday',
  /** The view's heading in the page's language */
  heading = view === 'anytime' ? 'Anytime' : 'Someday',
) => {
  await page.evaluate((path) => {
    const link = document.createElement('a');
    link.href = path;
    document.body.append(link);
    link.click();
    link.remove();
  }, `/${view}`);
  await expect(page).toHaveURL(new RegExp(`/${view}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
};
/** Settings shows one section at a time. */
/** Desktop: Archive (the History tool), from the box at the sidebar's foot */
export const historyTool = async (page: Page) => {
  await page.getByTestId('sidebar-history').click();
};
/**
 * Opens Archive (the sidebar's foot on desktop, Browse's head on phones) on one of its tabs;
 * Activity is under Updates (the bell) since RDDu4kBq.
 */
export const openHistory = async (
  page: Page,
  tab: 'Activity' | 'Drafts' | 'Completed' | 'Archived lists' | 'Trash',
) => {
  const tool = tab === 'Activity' ? 'updates' : 'history';
  if (await page.getByTestId('sidebar-account').isVisible())
    await page.getByTestId(`sidebar-${tool}`).click();
  else await phoneTool(page, tool);
  await page.getByRole('tab', { name: tab }).click();
  await expect(page.getByRole('tab', { name: tab, selected: true })).toBeVisible();
};
/** (The profile's tab has the account's name in its own, "Profile, e2e-calendars-…": only by "Profile".) */
export const settingsTab = (page: Page, name: string) =>
  page
    .getByRole('tab', { name })
    .and(page.locator(name.startsWith('Profile') ? '*' : ':not(#settings-tab-profile)'))
    .click();
/** The sync state: on desktop the account's badge at the top of the sidebar. */
export const syncStatus = (page: Page) => page.locator('[data-testid=sync-status]:visible').first();
/** What a pull from scratch says, with the page's session (spaces, roles, marks, records). */
export async function pulled(page: Page): Promise<PullResponse> {
  const res = await page.request.post('/api/sync/pull', {
    data: Buffer.from(encodeWire({ protocol: SYNC_PROTOCOL, cursors: {} })),
    headers: { 'content-type': WIRE_TYPE },
  });
  expect(res.status()).toBe(200);
  return decodeWire(new Uint8Array(await res.body())) as PullResponse;
}

/** Sync now: desktop in the account menu, phones in the account sheet (your name in Browse). */
export const syncNow = async (page: Page) => {
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await openAccount(page);
    const sheet = page.getByTestId('account-sheet');
    await sheet.getByTestId('sync-now').click();
    await expect(sheet.getByTestId('sync-card')).toHaveAttribute('data-state', 'synced');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    return;
  }
  await page.getByRole('button', { name: 'Account' }).first().click();
  await page.getByTestId('sync-now').click();
  await page.keyboard.press('Escape');
  await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced');
};

/**
 * E2E_THROTTLE=4: the CPU that many times slower (CDP) from sign-up on, for every page `setUp`
 * or `setUpPassword` makes a user in, and once `login` is in: reproduces what flakes in a full run
 * under load.
 */
const THROTTLE = Number(process.env.E2E_THROTTLE ?? 1);

/**
 * One master key per worker, with its recovery key and slot: made once here instead of once per
 * test. Every user `setUp` makes gets this key, in a blob of its own (userBlob: the login slot is
 * the account's password's).
 */
let workerKeys:
  Promise<{ masterKey: Uint8Array; recoveryKey: string; recovery: RecoverySlot }> | undefined;
/** The master key every user `setUp` makes in this worker has */
export const workerMasterKey = async () => (await sharedKeys()).masterKey;
/** Their recovery key */
export const workerRecoveryKey = async () => (await sharedKeys()).recoveryKey;
const sharedKeys = () =>
  (workerKeys ??= (async () => {
    const masterKey = await generateKey();
    const recoveryKey = await generateRecoveryKey();
    return { masterKey, recoveryKey, recovery: await wrapWithRecoveryKey(masterKey, recoveryKey) };
  })());

/**
 * The key blob of `email`'s account, as the app sets up a password account: the master key
 * wrapped with PASSWORD's wrapKey (the login slot: the password unlocks) and the recovery key's.
 */
async function userBlob(email: string) {
  const { masterKey, recovery } = await sharedKeys();
  const keys = await loginKeys(email, LOGIN_KDF);
  return keyBlob(await wrapWithLoginKey(masterKey, keys.wrapKey, LOGIN_KDF), recovery);
}

/**
 * A new user with keys, logged in and unlocked on `page`, without the screens: a password account
 * made over HTTP (emailOf(user), PASSWORD; the context's cookies), its key blob, and this
 * device bound to the session as the app binds it (the session's local key on the server, the
 * master key sealed with it in the app's IndexedDB). Its profile names it `user` (as the sign-in
 * provider's name did once: specs read it). The Inbox and what `seed` writes (seed.ts)
 * are on the server before the app starts as on any later visit, at `/` or where `seed` opens it.
 * The blob is as the app sets up a password account (the worker's master key and recovery key,
 * the login slot PASSWORD's): an unlock through the screen asks for the password. auth.spec's
 * main flow goes through the screens. Called again with the same `user`, it logs in to that
 * account.
 */
export async function setUp(page: Page, user: string, seed?: (s: Seeder) => Promise<void>) {
  await throttle(page);
  await apiAccount(page.request, user);
  await signedIn(page, test.info().project.use.baseURL!, seed, user);
}

/**
 * Another device of a user `setUp` made (in this worker: the same master key), on `page` (its own
 * browser context): logged in and bound to its session as setUp binds the first, so it opens
 * unlocked, without the unlock screen, and has synced once. For tests of what happens across
 * devices; a test of the unlock itself goes through the screen. The screen runs Argon2id at 256 MiB
 * and then the first sync, which on a busy runner with 8 workers took more than an
 * expect's 5 s (knP33Y53: drafts and drawings, "syncing" when it should have said synced).
 * `synced`: how long that first sync may take (a big account's takes longer than 5 s).
 */
export async function anotherDevice(page: Page, user: string, { synced = 5000 } = {}) {
  await throttle(page);
  await passwordLogin(page.request, emailOf(user));
  const me = (await (await page.request.get('/api/me')).json()) as { id: string };
  await bindHere(page, me.id, (await sharedKeys()).masterKey);
  await page.goto('/');
  await expect(page.getByRole('main').first()).toBeVisible({ timeout: 15_000 });
  await expect(syncStatus(page)).toHaveAttribute('data-state', 'synced', { timeout: synced });
}

/**
 * Signed in to `user`'s account over HTTP (made first if needed), and the app opened: nothing
 * bound and no key at hand, so it asks to unlock (or, for a new account, to confirm the password
 * and set up). For tests of the unlock screen of a password account.
 */
export async function signedInOnly(page: Page, user: string) {
  await apiAccount(page.request, user);
  await page.goto('/');
}

/**
 * The app has opened after an unlock on the screen: the lock screen is gone and the first sync is
 * through. Up to 15 s, as `setUp` waits, and only for this: deriving the password's keys (Argon2id
 * at 256 MiB) and then the first sync took more than an expect's 5 s on a busy runner, each time in
 * another spec (xDzlhfj8). What the test checks after it keeps the 5 s. An unlock that's refused or
 * never finishes fails here.
 */
export async function appOpened(page: Page) {
  await expect(page.getByRole('main').first()).toBeVisible({ timeout: 15_000 });
  // A big account's records come in random order, so its Inbox can be among the last of the first
  // sync: as long as that may take, not the 5 s of a change on the screen.
  await expect(appShown(page)).toHaveText(/Inbox/, { timeout: 15_000 });
  // Its first sync through: until then its status stands in for the view (FirstSync; it was a line
  // above the view, and what a test measured then moved up when it went: fwY8yUyK).
  await expect(page.getByTestId('first-sync')).toHaveCount(0, { timeout: 15_000 });
}

/** The unlock screen's password (`signedInOnly`), typed and accepted: the app is open. */
export async function unlock(page: Page, password = PASSWORD) {
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await appOpened(page);
}

/** The accounts this worker made, by email: `apiAccount` logs in to them instead. */
const made = new Set<string>();

/**
 * The password account for `user` (emailOf, PASSWORD), signed in on `req` (its cookie): made when
 * this worker hasn't made it yet (the code mailed to the address first: the e2e server proves
 * addresses), else, or when it's there already, logged in to. Each request comes from an address
 * of its own (anAddress): the server counts sign-ups, code mails and failed logins per address.
 */
export async function apiAccount(req: APIRequestContext, user: string) {
  const email = emailOf(user);
  if (!made.has(email)) {
    const ip = anAddress();
    const before = (await mailsTo(email)).length;
    const asked = await withRetry(() =>
      req.post('/api/auth/signup/code', { data: { email }, headers: { 'X-Forwarded-For': ip } }),
    );
    if (asked.status() !== 204 && asked.status() !== 404)
      throw new Error(`signup code: ${asked.status()} ${await asked.text()}`);
    // An address with an account gets a mail saying so instead of a code.
    const mail = asked.status() === 204 ? await newMailTo(email, before) : null;
    const code = mail === null ? undefined : /^(\d{6})$/m.exec(mail)?.[1];
    if (mail === null || code) {
      const res = await withRetry(async () =>
        req.post('/api/auth/password/signup', {
          data: {
            email,
            password: await authKey(email, LOGIN_KDF),
            kdf: LOGIN_KDF,
            ...(code ? { code } : {}),
          },
          headers: { 'X-Forwarded-For': ip },
        }),
      );
      if (res.ok()) {
        made.add(email);
        return;
      }
      if (res.status() !== 409) throw new Error(`signup: ${res.status()} ${await res.text()}`);
    }
    made.add(email);
  }
  await passwordLogin(req, email);
}

/**
 * Logs in to an account `apiAccount` made over HTTP, with the keys of the parameters the server
 * says it has now (an unlock in the app may have moved it to stronger ones: strengthenLogin). The
 * app may be doing that right now, between the two requests: refused, the parameters are asked for
 * again and other ones get one more try, as the app's own login does (api.ts).
 */
async function passwordLogin(req: APIRequestContext, email: string) {
  const headers = { 'X-Forwarded-For': anAddress() };
  const kdfNow = async () => {
    const params = await withRetry(() =>
      req.post('/api/auth/password/params', { data: { email }, headers }),
    );
    if (!params.ok()) throw new Error(`params: ${params.status()} ${await params.text()}`);
    return ((await params.json()) as { kdf: KdfParams }).kdf;
  };
  const login = (kdf: KdfParams) =>
    withRetry(async () =>
      req.post('/api/auth/password/login', {
        data: { email, password: await authKey(email, kdf) },
        headers,
      }),
    );
  const kdf = await kdfNow();
  let res = await login(kdf);
  if (res.status() === 401) {
    const now = await kdfNow();
    if (JSON.stringify(now) !== JSON.stringify(kdf)) res = await login(now);
  }
  if (!res.ok()) throw new Error(`login ${email}: ${res.status()} ${await res.text()}`);
}

/**
 * PASSWORD's login keys for `email` with `kdf`, as the app derives them (core deriveLoginKeys).
 * New accounts get LOGIN_KDF (64 MiB, ~0.2 s here) rather than the app's 256 MiB (~1.4 s), which
 * would add minutes to a full run; once per account and parameters in a worker.
 */
const derived = new Map<string, Promise<{ authKey: string; wrapKey: Uint8Array }>>();
function loginKeys(email: string, kdf: KdfParams) {
  const key = `${email.toLowerCase()} ${JSON.stringify(kdf)}`;
  let got = derived.get(key);
  if (!got) {
    got = deriveLoginKeys(email, PASSWORD, kdf);
    derived.set(key, got);
  }
  return got;
}
const authKey = async (email: string, kdf: KdfParams) => (await loginKeys(email, kdf)).authKey;

/**
 * Sends `send` again while the server answers 429 busy: it hashes at most two passwords at once,
 * with a short line waiting behind them (argon2Slots), and a full run signs up many at once.
 */
async function withRetry(send: () => Promise<APIResponse>): Promise<APIResponse> {
  for (let attempt = 1; ; attempt++) {
    const res = await send();
    if (res.status() !== 429 || attempt === 20) return res;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (body.error !== 'busy') return res;
    await new Promise((resolve) => setTimeout(resolve, 100 * attempt + randomInt(100)));
  }
}

/** E2E_THROTTLE */
async function throttle(page: Page) {
  if (THROTTLE > 1)
    await (
      await page.context().newCDPSession(page)
    ).send('Emulation.setCPUThrottlingRate', {
      rate: THROTTLE,
    });
}

/**
 * Like setUp, on another server `base` (the one with paid sync, BILLING_URL), its password sent
 * as it is (not derived: the UI's login doesn't take it). Its own email, made from `user`.
 * `signUpAt`: a server with open sign-up on the same database where the account is made first
 * (the invite-only one, INVITE_ONLY_URL), then it logs in on `base`.
 */
export async function setUpPassword(
  page: Page,
  base: string,
  user: string,
  seed?: (s: Seeder) => Promise<void>,
  {
    signUpAt,
    unconfirmed,
  }: {
    signUpAt?: string;
    /** As an account from before sign-up codes: its email not confirmed (serverDb) */
    unconfirmed?: boolean;
  } = {},
) {
  const data = { email: emailOf(user), password: 'e2e-password-123' };
  const res = await apiSignUp(page.request, signUpAt ?? base, data);
  if (!res.ok()) throw new Error(`signup: ${res.status()} ${await res.text()}`);
  if (unconfirmed)
    serverDb(
      `update users set email_verified = false where email_hmac = decode($1, 'hex')`,
      emailHmacHex(data.email),
    );
  if (signUpAt) {
    const login = await page.request.post(`${base}/api/auth/password/login`, { data });
    if (!login.ok()) throw new Error(`login: ${login.status()} ${await login.text()}`);
  }
  await throttle(page);
  await signedIn(page, base, seed);
}

/**
 * What says the app is there, showing the Inbox at '/': the sidebar's first list on a desktop; on
 * a phone (by the window's width) the page's heading, as the drawer's lists are only built while it's
 * open (05hJMaCc).
 */
export function appShown(page: Page): Locator {
  if ((page.viewportSize()?.width ?? 1280) < 768) return page.getByRole('heading', { level: 1 });
  return page.getByTestId('list').first();
}

/**
 * setUp after signing in: keys, a device bound to the session, the seed, then the app. `name`:
 * the profile's name (setUp: the user's, as people often call themselves in Settings › Profile).
 */
async function signedIn(
  page: Page,
  base: string,
  seed?: (s: Seeder) => Promise<void>,
  name?: string,
) {
  const req = page.request;
  const ok = async (res: Awaited<ReturnType<typeof req.get>>) => {
    if (!res.ok()) throw new Error(`${res.url()}: ${res.status()} ${await res.text()}`);
    return res;
  };
  const me = (await (await ok(await req.get('/api/me'))).json()) as {
    id: string;
    email: string;
  };
  const { masterKey } = await sharedKeys();
  const blob = await userBlob(me.email);
  await ok(await req.put('/api/keys', { data: { blob, rev: 0 } }));
  await bindHere(page, me.id, masterKey);
  const path = await seeding(req, base, me.id, masterKey, seed ?? (async () => {}), name);
  await page.goto('/');
  await appOpened(page);
  // Through the app's router once it has synced: a new device that opens a link first resolves it
  // before its first sync, and the seeded list isn't there yet.
  if (path !== '/') {
    await page.evaluate((href) => {
      const a = Object.assign(document.createElement('a'), { href });
      document.body.append(a);
      a.click();
      a.remove();
    }, path);
    await expect(page).toHaveURL(path);
  }
}

/** The login screen, whichever ways the server offers. */
export const loginScreen = (page: Page) =>
  page.getByRole('heading', { level: 1, name: 'Log in', exact: true });

/**
 * After a new account's recovery key: "Log in faster next time" comes up where the browser can
 * make passkeys (a host name such as localhost, never an IP address); Not now skips it.
 */
export async function afterSetup(page: Page) {
  if (!/^[\d.]+$/.test(new URL(page.url()).hostname)) await skipPasskeyStep(page);
}

/**
 * Skips "Log in faster next time" after a sign-up's recovery key: shown where the browser can
 * make passkeys (localhost, not 127.0.0.1).
 */
export async function skipPasskeyStep(page: Page) {
  const step = page.getByTestId('passkey-step');
  await step.getByTestId('passkey-step-skip').click();
  await expect(step).toHaveCount(0);
}

/**
 * The server took the next invitation `page` sends: call it before the press that shares, await it
 * before looking for what the app says after. Sharing a routine syncs its list, looks the person
 * up and only then invites; "Invited …" counted from the press was all of that in one expect,
 * which a busy runner took longer for. (The user's profile and new keys go to the same address.)
 */
export const invitationSent = async (page: Page) => {
  const res = await page.waitForResponse((r) => {
    const req = r.request();
    return (
      req.method() === 'POST' &&
      /^\/api\/spaces\/[^/]+\/shares$/.test(new URL(r.url()).pathname) &&
      (req.postDataJSON() as { kind?: string }).kind === 'invite'
    );
  });
  expect(res.ok(), `the invitation: ${res.status()}`).toBe(true);
};

/** Phones: the account sheet, from your name at the top of Browse */
export const openAccount = async (page: Page) => {
  const card = await openNavMenu(page, 'places');
  await card.getByTestId('sidebar-account').click();
  await expect(page.getByTestId('account-sheet')).toBeVisible();
};
/** Opens a new list's dialog from the sidebar's New menu (scope: the page or the drawer; the
 * desktop's New ▾ says List, the drawer's New says New list). */
export async function newList(scope: Page | Locator) {
  await scope.getByTestId('sidebar-new').click();
  const page = 'page' in scope && typeof scope.page === 'function' ? scope.page() : (scope as Page);
  await page.getByRole('menuitem', { name: /^(New list|List)$/ }).click();
}

/** A new list of one's own, shown: to work in where the Inbox won't do (it has no sections). */
export async function inNewList(page: Page, name = 'Project') {
  // (By the window's width: right after a resize the bar may not be there yet.)
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 640) {
    // Phones: New, the last row of Browse's lists; it opens New's sheet.
    const box = await allLists(page);
    await box.getByTestId('sidebar-new').click();
    await page.getByTestId('new-sheet').getByTestId('new-list').click();
  } else if (width < 768) {
    // Narrower than a desktop, wider than a phone: the drawer.
    await page.getByRole('button', { name: 'Open menu' }).click();
    await newList(page.locator('[data-sidebar="sidebar"][data-drawer="open"]'));
  } else await newList(page);
  const editor = page.getByTestId('list-editor');
  await editor.getByLabel('Name', { exact: true }).fill(name);
  await editor.getByLabel('Name', { exact: true }).press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
}

/**
 * Where a raw touch (CDP) goes to land on `target`: near its left edge, in its middle, once that
 * is `target` itself and hasn't moved for 3 frames. Unlike Playwright's tap, a raw touch waits for
 * nothing: as a phone's width comes (`setViewportSize`) the rows are drawn up to 200 px off for a
 * frame, and a touch aimed at such a place misses its row (the likely cause of LKMfg3MQ and
 * cVU7idqo).
 */
export async function stillPoint(target: Locator) {
  let point: { x: number; y: number } | null = null;
  await expect
    .poll(
      async () =>
        (point = await target.evaluate(async (el) => {
          let was = '';
          for (let frame = 0, same = 0; frame < 30; frame++) {
            const r = el.getBoundingClientRect();
            const p = { x: r.x + Math.min(20, r.width / 2), y: r.y + r.height / 2 };
            const now = JSON.stringify(r);
            const there = el.contains(document.elementFromPoint(p.x, p.y));
            same = there && now === was ? same + 1 : 0;
            if (same === 3) return p;
            was = now;
            await new Promise((next) => requestAnimationFrame(next));
          }
          return null;
        })),
      { message: 'the touch’s target is still, with nothing over it' },
    )
    .not.toBeNull();
  return point!;
}

/**
 * A finger held still on `target` until letting go selects it (HOLD_TO_SELECT_MS in
 * workspace/drag.svelte.ts), lifted, and its drop landed. How long is the app's to say: the drag
 * buzzes as it starts and again once held long enough, and the finger lifts after that second
 * buzz. A fixed 1.7 s press left 200 ms to spare: on a busy runner the drag's 250 ms start came
 * late, the finger lifted short of the hold, and the press opened the task instead (VKap1GZ5).
 */
export async function holdToSelect(page: Page, target: Locator) {
  await page.evaluate(() => {
    const w = window as unknown as { __buzzes: number };
    w.__buzzes = 0;
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: () => (w.__buzzes++, true),
    });
  });
  // (The session first: what moves the rows between the measuring and the touch, a banner say,
  // puts another row under the finger.)
  const cdp = await page.context().newCDPSession(page);
  const point = [await stillPoint(target)];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __buzzes: number }).__buzzes), {
      intervals: [50],
      message: 'the drag started and was held long enough to select (two buzzes)',
    })
    .toBeGreaterThanOrEqual(2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  // (No new drag starts while the held row's drop lands.)
  await landed(page);
}

/**
 * Watches for the task titled `title` being revealed: lit (its row's `row-flash`) and scrolled to
 * if out of sight, which the app does once the new task is written (revealTask). Call it before the
 * task is added (the light is gone a second later), await what it returns before acting on the
 * page: until then the reveal may still glide the board or list away, under the next click or
 * scroll (k7TdVTWu: the next + added in another column; VKap1GZ5: a checkbox click missed).
 */
export async function watchReveal(page: Page, title: string) {
  await page.evaluate((title) => {
    const w = window as { __lit?: boolean };
    w.__lit = false;
    const seen = new MutationObserver(() => {
      for (const el of document.querySelectorAll('main [data-testid=row-flash]'))
        if (el.closest('[data-testid=task]')?.textContent?.includes(title)) {
          w.__lit = true;
          seen.disconnect();
        }
    });
    seen.observe(document.body, { subtree: true, childList: true });
  }, title);
  return async () => {
    await expect
      .poll(() => page.evaluate(() => (window as { __lit?: boolean }).__lit), {
        message: `${title} revealed (lit)`,
      })
      .toBe(true);
    await settled(page);
  };
}

/**
 * A real touch drag from (x, y0) to (x, y1) over `ms`, in `steps`, each event with its own time
 * (dispatched one after the other they reach a busy page 50–80 ms apart and every flick would
 * read as slow: touch flicks are timed from the events' own timestamps, not frames).
 */
export async function touchDrag(
  page: Page,
  x: number,
  y0: number,
  y1: number,
  ms: number,
  steps = 12,
) {
  const cdp = await page.context().newCDPSession(page);
  const t0 = Date.now() / 1000;
  const at = (i: number) => t0 + (i * ms) / steps / 1000;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y: y0 }],
    timestamp: at(0),
  });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / steps }],
      timestamp: at(i),
    });
    await page.waitForTimeout(ms / steps);
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: at(steps + 1),
  });
  await cdp.detach();
}

/**
 * Phones: the open card (a task's in place, or a new task's) made full screen as the user does,
 * a swipe up from its title (it has no enlarge button there, VBFnoNnj), and at rest there.
 */
export async function swipeFull(page: Page, card: Locator) {
  await expect
    .poll(() => card.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  const box = (await card.boundingBox())!;
  await touchDrag(page, box.x + box.width / 2, box.y + 20, box.y - 300, 200);
  await expect(card).toHaveAttribute('data-state', 'full');
  await expect
    .poll(() => card.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
}

/** Phones: a full-screen card made a card again, as the user does: a gentle drag down */
export async function swipeCard(page: Page, card: Locator) {
  const box = (await card.boundingBox())!;
  await touchDrag(page, box.x + box.width / 2, box.y + 60, box.y + 160, 600);
  await expect(card).toHaveAttribute('data-state', 'card');
}

/**
 * Back to a touch-only page after setUp, whose clicks moved a mouse (then use tap(), not click()).
 * Reloads once what was just made is stored: a new list not yet written was gone after the reload,
 * the Inbox shown instead (phone-header.spec on a busy runner, bX2Xckz4).
 */
export async function touchAgain(page: Page) {
  await reload(page);
  // (A whole start, as long as setUp gives it: 2 to 7 s with the CPU busy.)
  await expect(appShown(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('html')).toHaveAttribute('data-pointer', 'touch');
}

/**
 * In the open share dialog: a member's role menu (the role on the right of their row) and one of
 * its items (`Remove <email>`, `Make owner`).
 */
export async function memberAction(page: Page, who: string, item: string | RegExp) {
  await page.getByTestId('member').filter({ hasText: who }).getByTestId('member-role').click();
  await page.getByRole('menuitem', { name: item }).click();
}

/**
 * Adds a task as a desktop user does where the page is: in a list, T with the pointer over nothing
 * writes it in a card at the end of the list's tasks without a section (ZxXsCbuv); other views at
 * their top.
 */
/** The filter bar's Tags filter (11Kcm9fH): its chip and one of the tags it offers */
export const tagsFilter = (page: Page) => page.getByTestId('tag-filter').getByTestId('tags-filter');
export const tagOption = (page: Page, tag: string) =>
  page.getByTestId('tags-filter-option').filter({
    hasText: new RegExp(`^\\s*${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\d*\\s*$`),
  });

/** Chooses a tag in the filter bar's Tags menu (or lets it go), then closes the menu. */
export async function pickTag(page: Page, tag: string) {
  await tagsFilter(page).click();
  await tagOption(page, tag).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tags-filter-option')).toHaveCount(0);
}

export async function addTask(page: Page, title: string) {
  await page.mouse.move(1, 1);
  // Not below an open task (T writes it there): closed first.
  const open = page.locator('main [data-selected]');
  if (await open.count()) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Escape');
    await expect(open).toHaveCount(0);
  }
  const card = page.getByTestId('new-task-card');
  // N waits for a dialog that is still closing (a new list's) to be gone.
  await expect(async () => {
    if (!(await card.count())) {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('t');
    }
    await expect(card).toBeVisible({ timeout: 1000 });
  }).toPass();
  await card.getByLabel('Title', { exact: true }).fill(title);
  await card.getByLabel('Title', { exact: true }).press('Enter');
  await expect(card).toHaveCount(0);
}

/**
 * Borders, rings and outlines cut off by an ancestor that clips (overflow other than visible),
 * within `root`: a ring drawn outside an element in a scrolling row, a field's focus ring at the
 * top of a scroll area, a bordered box pressed a pixel past a scroller's edge. Not counted: soft
 * shadows, hidden elements, a side the ancestor can scroll to (a row scrolled sideways hides its
 * chips on purpose), boxes mostly outside (off-canvas, scrolled away), shadows in the element's
 * own background colour (fills reaching past it), and elements marked `data-clips` (whose edges
 * are cut on purpose, e.g. a card edge to edge on a phone). One line each.
 */
export async function clippedEdges(page: Page, root = 'body'): Promise<string[]> {
  return page.evaluate((root) => {
    const out: string[] = [];
    const px = (v: string) => parseFloat(v) || 0;
    /** A colour that shows (not transparent) */
    const shows = (c: string) => {
      c = c.trim();
      if (!c || c === 'transparent') return false;
      const rgb = /^rgba?\(([^)]*)\)$/.exec(c);
      if (rgb) {
        const parts = rgb[1]!.split(/[\s,/]+/).filter(Boolean);
        return parts.length < 4 || px(parts[3]!) > 0;
      }
      return !/\/\s*0(?:\.0+)?\s*\)$/.test(c);
    };
    /** How far an element paints outside its box: rings (hard shadows) and outlines */
    const reach = (cs: CSSStyleDeclaration) => {
      const own = cs.backgroundColor.replace(/\s/g, '');
      let r = 0;
      if (cs.boxShadow && cs.boxShadow !== 'none')
        for (const shadow of cs.boxShadow.split(/,(?![^(]*\))/)) {
          if (shadow.includes('inset')) continue;
          const color = /[a-z]+\([^)]*\)|#\w+|transparent/.exec(shadow)?.[0] ?? '';
          // Invisible, or the element's own background reaching past it (covering what's beside).
          if (color && (!shows(color) || color.replace(/\s/g, '') === own)) continue;
          const lengths = shadow
            .replace(/[a-z]+\([^)]*\)|#\w+/g, '')
            .trim()
            .split(/\s+/)
            .map(px);
          const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
          // A blurred shadow fades out: cutting it shows no edge.
          if (blur > 0 || (spread <= 0 && x === 0 && y === 0)) continue;
          r = Math.max(r, spread + Math.max(Math.abs(x), Math.abs(y)));
        }
      if (cs.outlineStyle !== 'none' && px(cs.outlineWidth) > 0 && shows(cs.outlineColor))
        r = Math.max(r, px(cs.outlineWidth) + px(cs.outlineOffset));
      return r;
    };
    /** How far a box may stick out of what clips it and still count as cut, not hidden */
    const SLACK = 4;
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[data-testid=${el.getAttribute('data-testid')}]` : ''} "${(el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)}"`;
    for (const el of document.querySelectorAll(`${root}, ${root} *`)) {
      if (el.hasAttribute('data-clips')) continue;
      const cs = getComputedStyle(el);
      // Each side's border: a side without one has nothing to cut (only its ring, if any).
      const border = Object.fromEntries(
        ['top', 'right', 'bottom', 'left'].map((side) => [
          side,
          cs.getPropertyValue(`border-${side}-style`) === 'none' ||
          !shows(cs.getPropertyValue(`border-${side}-color`))
            ? 0
            : px(cs.getPropertyValue(`border-${side}-width`)),
        ]),
      ) as Record<string, number>;
      const r = reach(cs);
      if (Object.values(border).every((b) => b === 0) && r === 0) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        const acs = getComputedStyle(a);
        const clipsX = acs.overflowX !== 'visible';
        const clipsY = acs.overflowY !== 'visible';
        if (!clipsX && !clipsY) continue;
        // The clip edge is the padding box, inside the ancestor's border; on an axis it scrolls
        // along, the whole scrollable area (rings and outlines don't widen it, so one at its very
        // start or end is cut wherever it's scrolled to).
        const c = a.getBoundingClientRect();
        const top = c.top + px(acs.borderTopWidth);
        const left = c.left + px(acs.borderLeftWidth);
        const scrollsY = a.scrollHeight > a.clientHeight + 1;
        const scrollsX = a.scrollWidth > a.clientWidth + 1;
        const clip = {
          top: scrollsY ? top - a.scrollTop : top,
          bottom: scrollsY ? top - a.scrollTop + a.scrollHeight : top + a.clientHeight,
          left: scrollsX ? left - a.scrollLeft : left,
          right: scrollsX ? left - a.scrollLeft + a.scrollWidth : left + a.clientWidth,
        };
        const sides: [string, boolean, number, number][] = [
          // side, clipped there, how far the paint sticks out, how far the box does
          ['top', clipsY, clip.top - (box.top - r), clip.top - box.top],
          ['bottom', clipsY, box.bottom + r - clip.bottom, box.bottom - clip.bottom],
          ['left', clipsX, clip.left - (box.left - r), clip.left - box.left],
          ['right', clipsX, box.right + r - clip.right, box.right - clip.right],
        ];
        const cut = sides
          .filter(
            ([side, clips, paint, boxOut]) =>
              clips && (border[side]! > 0 || r > 0) && paint > 0.5 && boxOut <= SLACK,
          )
          .map(([side]) => side);
        if (cut.length) {
          out.push(`${describe(el)} cut at ${cut.join(', ')} by ${describe(a)}`);
          break;
        }
        // Inside a scroller, what's further out only sees it pass by.
        if (scrollsX || scrollsY) break;
      }
    }
    return out;
  }, root);
}

/**
 * Closes the When menu's open panel (Time, Repeat, ...): its Back on phones, where it takes the
 * menu's place; Escape on desktops, where it's a menu of its own beside the row.
 */
export async function closeWhenPanel(page: Page) {
  const back = page.getByTestId('due-editor').locator('[data-panel-back]');
  if (await back.count()) await back.first().click();
  else await page.locator('[data-due-panel]').press('Escape');
  // (On desktops a page beside the menu, Back or not, closes: wait until it's gone)
  await expect(page.locator('[data-due-panel]')).toHaveCount(0);
}

/** Mailpit's web API, where the servers' emails go (dev/e2e-server.sh, dev/compose.e2e.yaml). */
const mailpit = () => {
  const url = process.env.E2E_MAILPIT_URL;
  if (!url)
    throw new Error('no E2E_MAILPIT_URL (playwright.config.ts sets it for the local stack)');
  return url;
};

/** The text of the newest email to `to` that contains `text`, waiting for it (Mailpit). */
export async function mailTo(to: string, text: string): Promise<string> {
  let body = '';
  await expect(async () => {
    const query = encodeURIComponent(`to:"${to}"`);
    const list = (await (await fetch(`${mailpit()}/api/v1/search?query=${query}`)).json()) as {
      messages: { ID: string }[];
    };
    // Newest first.
    for (const { ID } of list.messages) {
      const mail = (await (await fetch(`${mailpit()}/api/v1/message/${ID}`)).json()) as {
        Text: string;
      };
      if (mail.Text.includes(text)) {
        body = mail.Text;
        return;
      }
    }
    throw new Error(`no email to ${to} with ${text} yet`);
  }).toPass();
  return body;
}

/** The texts of the emails to `to` so far, oldest first (mailTo's places). */
async function mailsTo(to: string): Promise<string[]> {
  const query = encodeURIComponent(`to:"${to}"`);
  const list = (await (await fetch(`${mailpit()}/api/v1/search?query=${query}`)).json()) as {
    messages: { ID: string }[];
  };
  const texts: string[] = [];
  // Newest first there.
  for (const { ID } of list.messages.toReversed())
    texts.push(
      ((await (await fetch(`${mailpit()}/api/v1/message/${ID}`)).json()) as { Text: string }).Text,
    );
  return texts;
}

/** The first email to `to` after the `before` ones mailsTo had, waiting for it. */
async function newMailTo(to: string, before: number): Promise<string> {
  let text = '';
  await expect(async () => {
    const mails = await mailsTo(to);
    if (mails.length <= before) throw new Error(`no new email to ${to} yet`);
    text = mails[before]!;
  }).toPass();
  return text;
}

/**
 * Records every layout shift without recent input from the page's start (what CLS counts), with
 * what moved. Call before the page loads; `read()` gives the shifts since the last `read()`.
 * `withInput`: those within 500 ms of a tap or key too (what follows one late on a slow phone).
 */
export async function layoutShifts(page: Page, { withInput = false } = {}) {
  await page.addInitScript((withInput) => {
    const w = window as unknown as { shifts: { value: number; moved: string[] }[] };
    w.shifts = [];
    const name = (n: Node | null) => {
      const path: string[] = [];
      for (let el = n as Element | null; el && path.length < 4; el = el.parentElement) {
        const id = el.getAttribute('data-testid');
        const cls = el.classList.contains('pill-shape') ? '.pill-shape' : '';
        path.unshift(el.tagName.toLowerCase() + (id ? `#${id}` : '') + cls);
      }
      return path.join('>');
    };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
        sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[];
      })[]) {
        if (e.hadRecentInput && !withInput) continue;
        w.shifts.push({
          value: e.value,
          moved: e.sources.map(
            (s) =>
              `${Math.round(e.startTime)}ms ${e.value.toFixed(3)} ${name(s.node)} x ${s.previousRect.x}→${s.currentRect.x} w ${s.previousRect.width}→${s.currentRect.width} y ${s.previousRect.y}→${s.currentRect.y} h ${s.previousRect.height}→${s.currentRect.height}`,
          ),
        });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  }, withInput);
  return {
    /** The shifts since the last read: their sum and what moved */
    async read() {
      const got = await page.evaluate(() => {
        const w = window as unknown as { shifts: { value: number; moved: string[] }[] };
        return w.shifts.splice(0);
      });
      return {
        total: got.reduce((s, e) => s + e.value, 0),
        moved: got.flatMap((e) => e.moved).join('\n'),
      };
    },
  };
}

/**
 * This device bound to the session as the app binds it: the session's local key on the server, the
 * master key sealed with it in the app's IndexedDB (before the app opens it).
 */
async function bindHere(page: Page, userId: string, masterKey: Uint8Array) {
  const req = page.request;
  const ok = async (res: Awaited<ReturnType<typeof req.get>>) => {
    if (!res.ok()) throw new Error(`${res.url()}: ${res.status()} ${await res.text()}`);
    return res;
  };
  const local = await generateKey();
  await ok(await req.put('/api/session/key', { data: { key: await toBase64(local) } }));
  const sealed = JSON.stringify(await sealKey(local, masterKey, `device:${userId}`));
  // The app's database with the sealed key in it before the app opens it: made at an old schema
  // version (Dexie's 3, IndexedDB's 30: records and meta), which the app upgrades as it would a
  // device's from back then. Once per browser context, so a logout's wipe isn't undone on reload.
  await page.context().addInitScript(
    ([id, value]) => {
      const flag = `e2e:seeded:${id}`;
      if (localStorage.getItem(flag)) return;
      localStorage.setItem(flag, '1');
      const open = indexedDB.open(`ensydo-${id}`, 30);
      open.onupgradeneeded = () => {
        const db = open.result;
        db.createObjectStore('records', { keyPath: 'id' });
        db.createObjectStore('meta', { keyPath: 'key' }).put({ key: 'sealedMasterKey', value });
      };
      open.onsuccess = () => open.result.close();
    },
    [userId, sealed],
  );
}

/**
 * The 6-digit code the server mailed to `email` last (sign-up, an email change; nLGOWYoo),
 * through mailTo.
 */
export async function mailedCode(email: string): Promise<string> {
  const mail = await mailTo(email, 'Your code ');
  const code = /^(\d{6})$/m.exec(mail)?.[1];
  if (!code) throw new Error(`no code in the email to ${email}`);
  return code;
}

/**
 * Signs up on the login screen with its Sign-up tab open: email and password, Continue, then the
 * code mailed to the address, which creates the account (tszcu81w; the code field submits by
 * itself). A server that doesn't prove addresses (404 to the code) creates it on Continue.
 */
export async function signUpWithCode(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const asked = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/signup/code' && r.request().method() === 'POST',
  );
  await page.getByTestId('login-submit').click();
  if ((await asked).status() === 204)
    await page.getByTestId('signup-code').fill(await mailedCode(email));
}

/**
 * A password sign-up through the API, as the app does it: on a server with email, the code to the
 * address first (POST /api/auth/signup/code; 404 = no email, no code).
 */
export async function apiSignUp(
  req: APIRequestContext,
  base: string,
  data: { email: string; password: string } & Record<string, unknown>,
) {
  const asked = await req.post(`${base}/api/auth/signup/code`, { data: { email: data.email } });
  const code = asked.status() === 204 ? await mailedCode(data.email) : undefined;
  return req.post(`${base}/api/auth/password/signup`, {
    data: { ...data, ...(code ? { code } : {}) },
  });
}

/**
 * The rows of a query on the e2e server's database (`$1`… from `params`): for states the app
 * can't make any more (an unconfirmed email from before sign-up codes).
 */
export function serverDb(query: string, ...params: string[]): Record<string, unknown>[] {
  const instance = Number(process.env.TEST_INSTANCE ?? 0);
  const script = [
    "import postgres from 'postgres';",
    'const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} });',
    'const [, query, ...params] = process.argv;',
    'console.log(JSON.stringify(await sql.unsafe(query, params)));',
    'await sql.end();',
  ].join(' ');
  const out = execFileSync(
    'pnpm',
    [
      '--silent',
      '--filter',
      '@ensydo/web',
      'exec',
      'node',
      '--input-type=module',
      '-e',
      script,
      query,
      ...params,
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        DATABASE_URL:
          process.env.E2E_DATABASE_URL ??
          `postgres://ensydo:ensydo@127.0.0.1:55432/ensydo_e2e${instance ? `_${instance}` : ''}`,
      },
    },
  );
  return JSON.parse(out) as Record<string, unknown>[];
}

/**
 * Holds the blue + for `ms` with a finger (CDP touches), then lets go. First + must be what the
 * finger lands on: the bar sinks away while a card is open in place and rises back as it closes,
 * and a raw touch (unlike Playwright's tap) doesn't wait for that. Touched before it was back, the
 * list got the press and no Note · Habit came (a release run on a busy runner; MK44Dwvx).
 */
export async function holdFab(page: Page, ms: number) {
  const cdp = await page.context().newCDPSession(page);
  const fab = page.getByTestId('fab-add');
  await expect
    .poll(() =>
      fab.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),
    )
    .toBe(true);
  const box = (await fab.boundingBox())!;
  const point = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/**
 * Routines open in Table everywhere: for specs of the cards
 * (their check, history, lines), the desktop's Year as before, unless a view was picked.
 * `test.beforeEach(habitCards)`: every context of the test, the fixture's and `browser.newContext`'s
 * (a phone's stays in Table: it reads its own setting).
 */
export async function habitCards({ context }: { context: BrowserContext }) {
  cardsView = true;
  await yearView(context);
}
let cardsView = false;
/**
 * Routines grouped by list (Only me, each list, Shared with people) as before the 2026-12-04
 * redesign grouped them by category: `test.beforeEach(routinesByList)` for specs of list groups,
 * every context of the test, unless a grouping was picked.
 */
export async function routinesByList({ context }: { context: BrowserContext }) {
  listGroups = true;
  await byList(context);
}
let listGroups = false;
const byList = (ctx: BrowserContext) =>
  ctx.addInitScript(() => {
    if (localStorage.getItem('ensydo:routines-group-by') === null)
      localStorage.setItem('ensydo:routines-group-by', JSON.stringify('list'));
  });
const yearView = (ctx: BrowserContext) =>
  ctx.addInitScript(() => {
    if (localStorage.getItem('ensydo:habits-view') === null)
      localStorage.setItem('ensydo:habits-view', JSON.stringify('year'));
  });

/**
 * The frames the compositor sends (CDP screencast, CPU 4× slower) while `act` runs and a moment
 * after: each one's mean brightness inside `box` (CSS px), in the order they were drawn, worked
 * out in `decoder` (a blank page: the app's CSP has no data: URLs).
 */
export async function frameLumas(
  page: Page,
  decoder: Page,
  cdp: CDPSession,
  box: { x: number; y: number; w: number; h: number },
  act: () => Promise<void>,
) {
  const frames: { t: number; data: string }[] = [];
  const onFrame = (f: { data: string; sessionId: number; metadata: { timestamp?: number } }) => {
    frames.push({ t: f.metadata.timestamp ?? 0, data: f.data });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  };
  cdp.on('Page.screencastFrame', onFrame);
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await act();
  await page.waitForTimeout(1500);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await cdp.send('Page.stopScreencast');
  cdp.off('Page.screencastFrame', onFrame);
  const width = await page.evaluate(() => innerWidth);
  // A busy runner's screencast sends some out of that order (card-frames.spec.ts): two frames of
  // the slide swapped read as one drawn wrong, 145.7 → 185.6 → 145.8 → 225.8 (4rAQ5roj).
  const sorted = frames.toSorted((a, b) => a.t - b.t);
  const swapped = frames.filter((f, i) => f !== sorted[i]).length;
  if (swapped) console.log(`frames sent out of the order they were drawn in: ${swapped}`);
  const lumas: number[] = [];
  for (const { data } of sorted)
    lumas.push(
      await decoder.evaluate(
        async ([data, b, width]) => {
          const img = await createImageBitmap(
            await (await fetch(`data:image/png;base64,${data}`)).blob(),
          );
          const c = new OffscreenCanvas(img.width, img.height);
          const g = c.getContext('2d')!;
          g.drawImage(img, 0, 0);
          const k = img.width / width;
          const px = g.getImageData(b.x * k, b.y * k, b.w * k, b.h * k).data;
          let sum = 0;
          for (let i = 0; i < px.length; i += 4)
            sum += px[i]! * 0.299 + px[i + 1]! * 0.587 + px[i + 2]! * 0.114;
          return Math.round((sum / (px.length / 4)) * 10) / 10;
        },
        [data, box, width] as const,
      ),
    );
  return lumas;
}

/**
 * Downloads an attached text file by its name (in `scope`: the details, a comment): a click opens
 * it as text in the viewer (vTZ504EZ), its Download saves it, Escape closes only the viewer.
 */
export async function downloadText(page: Page, scope: Locator, name: string) {
  await scope.getByRole('button', { name: `Open ${name}` }).click();
  const viewer = page.getByTestId('file-viewer');
  await expect(viewer.getByTestId('viewer-text')).toBeVisible();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    viewer.getByRole('button', { name: 'Download' }).click(),
  ]);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  return file;
}

/** The rows of comments begun, by key (`comment:<task ID>`) */
export const keptComments = (page: Page) =>
  page.evaluate(async () => {
    const done = <T>(r: IDBRequest<T>) =>
      new Promise<T>((ok, no) => {
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error ?? new Error('not read'));
      });
    const keys: string[] = [];
    for (const { name } of await indexedDB.databases()) {
      const db = await done(indexedDB.open(name!));
      if (db.objectStoreNames.contains('drafts'))
        keys.push(
          ...((await done(
            db.transaction('drafts').objectStore('drafts').getAllKeys(),
          )) as string[]),
        );
      db.close();
    }
    return keys.filter((k) => k.startsWith('comment:'));
  });

/** Every session of `email` signed in an hour ago, as if the user had been on for a while. */
export function signedInLongAgo(email: string) {
  const script = `
    import postgres from 'postgres';
    const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} });
    await sql\`update sessions set authed_at = now() - interval '1 hour'
      where user_id = (select id from users where email_hmac = decode(\${process.argv[1]}, 'hex'))\`;
    await sql.end();`;
  execFileSync(
    'pnpm',
    [
      '--filter',
      '@ensydo/web',
      'exec',
      'node',
      '--input-type=module',
      '-e',
      script,
      emailHmacHex(email),
    ],
    { env: { ...process.env, DATABASE_URL: e2eDatabaseUrl() } },
  );
}

/** Today as a board, kept on this device (Sk7dTdLv): its routines are a column of rows there */
export async function todayAsBoard(page: Page) {
  await page.evaluate(() =>
    localStorage.setItem(
      'ensydo:list-looks',
      JSON.stringify({ 'view:today': { layout: 'board' } }),
    ),
  );
  await reload(page);
}

/** `RANDOM_TRACE`: every write to the page's local database is remembered, as it's stored. */
export async function rememberWrites(page: Page) {
  await page.addInitScript(() => {
    const rows: { at: number; op: string; store: string; v: unknown }[] = [];
    (window as unknown as { __rows: typeof rows }).__rows = rows;
    const of = IDBObjectStore.prototype;
    for (const op of ['put', 'add', 'delete'] as const) {
      const was = of[op] as (...a: unknown[]) => IDBRequest;
      (of as unknown as Record<string, unknown>)[op] = function (
        this: IDBObjectStore,
        ...a: unknown[]
      ) {
        if (this.name === 'records' || this.name === 'meta')
          rows.push({ at: Date.now(), op, store: this.name, v: a[0] });
        return was.apply(this, a);
      };
    }
  });
}

/** What {@link rememberWrites} kept since the page was loaded, opened: a line for each write. */
export async function writes(page: Page): Promise<string[]> {
  const { key } = await rawLocal(page);
  const rows = await page.evaluate(() =>
    (
      window as unknown as { __rows: { at: number; op: string; store: string; v: unknown }[] }
    ).__rows.map((r) => ({
      ...r,
      v:
        r.v && typeof r.v === 'object' && !Array.isArray(r.v)
          ? Object.fromEntries(
              Object.entries(r.v).map(([k, v]) => [
                k,
                v instanceof Uint8Array ? { u8: [...v] } : v,
              ]),
            )
          : r.v,
    })),
  );
  const c = await localCrypto();
  const k = c.key(key!);
  return rows.map(({ at, op, store, v }) => {
    let said: unknown = v;
    try {
      if (store === 'records' && op !== 'delete') {
        const row = bytesBack(v as Record<string, unknown>);
        said = isSealedRow(row) ? c.openRecord(k, row) : row;
      } else if (store === 'meta' && op !== 'delete') {
        const m = v as { key: string; value: unknown };
        if (m.key === 'localKey') said = 'localKey';
        else if (typeof m.value === 'string' && c.isSealedString(m.value))
          said = { key: m.key, value: c.openString(k, 'meta', m.key, m.value) };
      }
    } catch (e) {
      said = `not opened: ${String(e)}`;
    }
    return `${new Date(at).toISOString().slice(14, 23)} ${op} ${store} ${JSON.stringify(said)}`;
  });
}
