/**
 * Performance budgets on a large account (u6vvre0Z), every night (ci.yml's `perf` job), never in a
 * pull request: one list of 10,000 tasks (a third done, some with a date or a description, as a
 * long-used account's) against a reference of 100 such tasks, in the same run, on the same
 * server and browser. On a desktop at full speed and on a phone at 4× CPU, each round times, in
 * both accounts:
 * - `open`: the list opened from the Inbox, until its first row is there and the page has had
 *   nothing to do for 10 frames (the end of its last long frame);
 * - `complete`: a task checked off in it, until its box shows it checked (or its row has gone),
 *   the same way;
 * - `search`: a first letter typed into search, until a found task shows the letters it matched;
 * - `push`: the server's answer to the sync push of that check-off (request to response end).
 * The rounds alternate which account goes first. A budget holds the 10k account's median to the
 * reference's times `ratio`, plus `slack` ms (what a small reference can't scale: a frame or two,
 * a request's round trip). No retries: a budget that fails only sometimes is a cost users pay
 * sometimes (OpenTodo's lesson), not noise. Every round's numbers are in the log (`perf …`).
 *
 * Against an app with an e2e server (E2E_BASE_URL, or playwright.config.ts's webServer):
 *   pnpm exec playwright test -c playwright.perf.config.ts
 * PERF_TASKS=n: the large account's size (default 10000); PERF_ROUNDS=n (default 5);
 * PERF_ONLY=desktop|phone. docs/performance.md, "Budgets on a large account".
 */
import {
  expect,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from '@playwright/test';
import { saved, setUp, TASK_ROWS, test, withMotion } from '../e2e/helpers';
import type { SeededList, SeedTask } from '../e2e/seed';

const LARGE = Number(process.env.PERF_TASKS ?? 10_000);
const SMALL = 100;
const ROUNDS = Number(process.env.PERF_ROUNDS ?? 5);

type Metric = 'open' | 'complete' | 'search' | 'push';
type Budget = { ratio: number; slack: number };

interface Profile {
  name: 'desktop' | 'phone';
  cpu: number;
  context: Parameters<Browser['newContext']>[0];
  /** The 10k account's median at most `ratio` × the reference's + `slack` ms */
  budgets: Record<Metric, Budget>;
}

const PROFILES: Profile[] = [
  {
    name: 'desktop',
    cpu: 1,
    context: { viewport: { width: 1280, height: 800 } },
    budgets: {
      open: { ratio: 3, slack: 150 },
      complete: { ratio: 3, slack: 150 },
      search: { ratio: 3, slack: 100 },
      push: { ratio: 3, slack: 50 },
    },
  },
  {
    name: 'phone',
    cpu: 4,
    context: { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true },
    budgets: {
      open: { ratio: 3, slack: 400 },
      complete: { ratio: 3, slack: 400 },
      search: { ratio: 3, slack: 300 },
      push: { ratio: 3, slack: 50 },
    },
  },
];

/** Words of the tasks' titles and descriptions, some not ASCII (folding those costs most) */
const VOCAB = ['meeting', 'Straße', 'Müll', 'release', 'deploy', 'café', 'Größe', 'notes', 'call'];

/** `n` tasks like a long-used list's: about a third done, a quarter dated, a third described */
function tasksOf(n: number): SeedTask[] {
  let seed = 7;
  const rand = (k: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % k;
  const words = (k: number) => Array.from({ length: k }, () => VOCAB[rand(VOCAB.length)]).join(' ');
  const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString();
  return Array.from({ length: n }, (_, i) => ({
    title: `${words(3)} ${i}`,
    ...(i % 3 === 0 ? { body: words(40) } : {}),
    ...(i % 3 === 1 ? { completedAt: day(i % 300) } : {}),
    ...(i % 4 === 0 ? { start: { date: day(i % 400).slice(0, 10), time: null } } : {}),
  }));
}

type Probe = {
  down: number;
  /** A key pressed while armed: when a found task showed the letters it matched */
  armed: boolean;
  found: number;
  /** A pointerdown while `settleOnInput` (its `slow`) starts `settle` from it, until `shown` */
  settleOnInput: number;
  /** ms from the start `settle` was given to when the page's work ended; -1 while it runs */
  settled: number;
  /**
   * From `t0` until what the action shows is there (`shown`: a selector that matches then) and
   * the page has had nothing to do for 10 frames: the later of the frame it showed in and the end
   * of the last frame longer than `slow` ms.
   */
  settle: (t0: number, slow: number, shown: string) => void;
  shown: string;
};

/**
 * What the page records, by its own clock, so Playwright's round trips don't count: when an
 * action's work ended (`settle`: the end of the last frame longer than `slow` ms, once 10 in a row
 * weren't), and when a key's found task was there (by performance.now() in that frame's callback:
 * a frame's own timestamp can be from before the work it waited for).
 */
async function probe(ctx: BrowserContext, found: string) {
  await ctx.addInitScript((found) => {
    const p: Probe = {
      down: 0,
      armed: false,
      found: -1,
      settleOnInput: 0,
      settled: -1,
      shown: '',
      settle(t0, slow, shown) {
        p.settled = -1;
        let last = t0;
        let busyEnd = t0;
        let shownAt = -1;
        let quiet = 0;
        const frame = () => {
          const now = performance.now();
          if (now - last < slow) quiet++;
          else {
            quiet = 0;
            busyEnd = now;
          }
          last = now;
          if (shownAt < 0 && document.querySelector(shown)) shownAt = now;
          if ((quiet >= 10 && shownAt >= 0) || now - t0 > 60_000)
            p.settled = Math.round(Math.max(busyEnd, shownAt) - t0);
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      },
    };
    (window as unknown as { __perf: Probe }).__perf = p;
    for (const type of ['pointerdown', 'keydown'])
      addEventListener(
        type,
        (e) => {
          p.down = e.timeStamp;
          if (type === 'pointerdown' && p.settleOnInput) {
            p.settle(e.timeStamp, p.settleOnInput, p.shown);
            p.settleOnInput = 0;
          }
          if (type !== 'keydown' || !p.armed) return;
          p.armed = false;
          const look = () => {
            if (document.querySelector(found)) p.found = performance.now();
            else if (performance.now() - p.down < 20_000) requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        },
        true,
      );
  }, found);
}

const perf = (page: Page) => page.evaluate(() => (window as unknown as { __perf: Probe }).__perf);

/** The ms `settle` measured, once it has */
async function measured(page: Page) {
  await expect
    .poll(async () => (await perf(page)).settled, { timeout: 70_000 })
    .toBeGreaterThan(-1);
  return (await perf(page)).settled;
}

/** Waits (not measured) until the page has had nothing to do for 10 frames, at most a minute */
const quiet = (page: Page, slow: number) =>
  page.evaluate(
    (slow) =>
      new Promise<void>((done) => {
        const started = performance.now();
        let last = started;
        let n = 0;
        const frame = () => {
          const now = performance.now();
          n = now - last < slow ? n + 1 : 0;
          last = now;
          if (n >= 10 || now - started > 60_000) done();
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    slow,
  );

/**
 * Navigates inside the app (SvelteKit's router, no reload), as a link in it does; with `slow`, the
 * page times it (`settle`) from the click.
 */
const go = (page: Page, path: string, slow = 0) =>
  page.evaluate(
    ([path, slow]) => {
      const link = document.createElement('a');
      link.href = path;
      document.body.append(link);
      // (Its first row: the Inbox the rounds start from is empty.)
      if (slow)
        (window as unknown as { __perf: Probe }).__perf.settle(
          performance.now(),
          slow,
          '[data-testid=task]',
        );
      link.click();
      link.remove();
    },
    [path, slow] as const,
  );

interface Account {
  name: 'reference' | 'large';
  page: Page;
  cdp: CDPSession;
  list: SeededList;
  /** The server's answers to sync pushes: when each was sent (epoch ms) and how long it took */
  pushes: { at: number; ms: number }[];
}

async function account(browser: Browser, p: Profile, size: number): Promise<Account> {
  const ctx = await browser.newContext({ ...p.context, ...withMotion });
  await probe(
    ctx,
    p.name === 'phone'
      ? '[data-testid=fs-result][data-fs-kind=task] mark'
      : '[data-testid=search-dialog] [data-testid=search-mark]',
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(120_000);
  const pushes: Account['pushes'] = [];
  page.on('requestfinished', (r) => {
    if (!r.url().includes('/api/sync/push')) return;
    const t = r.timing();
    pushes.push({ at: t.startTime, ms: Math.round(t.responseEnd - t.requestStart) });
  });
  let list: SeededList | undefined;
  await setUp(page, `perf-${p.name}-${size}-${Date.now()}`, async (s) => {
    list = await s.list('Big', { tasks: tasksOf(size) });
  });
  // The first sync of every record, then the list once, so the rounds time it warm.
  await expect(page.locator('[data-testid=sync-status]').first()).toHaveAttribute(
    'data-state',
    'synced',
    { timeout: 300_000 },
  );
  await go(page, list!.path);
  await expect(page.locator(TASK_ROWS).first()).toBeVisible({ timeout: 120_000 });
  await go(page, '/');
  await quiet(page, 100);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
  return { name: size === SMALL ? 'reference' : 'large', page, cdp, list: list!, pushes };
}

/** The other account's page frozen (no timers, no sync), so it doesn't take the CPU meanwhile */
const lifecycle = (a: Account, state: 'frozen' | 'active') =>
  a.cdp.send('Page.setWebLifecycleState', { state });

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

/** One round in one account: open, check one off, a search letter; ms each */
async function round(a: Account, p: Profile): Promise<Record<Metric, number>> {
  const { page } = a;
  const slow = p.cpu > 1 ? 70 : 40;
  const tap = p.name === 'phone';

  await go(page, a.list.path, slow);
  const open = await measured(page);
  const box = page.locator(TASK_ROWS).getByRole('checkbox', { checked: false }).first();
  await expect(box).toBeVisible();

  // The push of this check-off: the first one sent after the tap.
  const since = Date.now();
  // Until the box shows it checked, or its row has gone.
  await box.evaluate((el) => el.setAttribute('data-perf-box', ''));
  await page.evaluate((slow) => {
    const p = (window as unknown as { __perf: Probe }).__perf;
    const shown = 'html:not(:has([data-perf-box])), [data-perf-box][aria-checked=true]';
    Object.assign(p, { settleOnInput: slow, settled: -1, shown });
  }, slow);
  await (tap ? box.tap() : box.click());
  const complete = await measured(page);
  await saved(page);
  await expect.poll(() => a.pushes.some((x) => x.at >= since), { timeout: 30_000 }).toBe(true);
  const push = a.pushes.find((x) => x.at >= since)!.ms;

  // Search: its field from the Inbox (Ctrl+K on a desktop, the bar's Search on a phone).
  await go(page, '/');
  await quiet(page, slow);
  const field = tap ? page.getByTestId('fs-input') : page.getByTestId('search-input');
  if (tap) {
    await page.getByTestId('fab-go').tap();
    await page.getByTestId('nav-search').tap();
  } else await page.keyboard.press('Control+k');
  await expect(field).toBeFocused();
  // It starts empty, nothing found yet (else the letter would find what was there).
  await expect(field).toHaveValue('');
  await expect(
    page.locator(
      tap
        ? '[data-testid=fs-result][data-fs-kind=task] mark'
        : '[data-testid=search-dialog] [data-testid=search-mark]',
    ),
  ).toHaveCount(0);
  await quiet(page, slow);
  await page.evaluate(() => {
    const p = (window as unknown as { __perf: Probe }).__perf;
    Object.assign(p, { armed: true, found: -1 });
  });
  await page.keyboard.press('m');
  await expect.poll(async () => (await perf(page)).found, { timeout: 30_000 }).toBeGreaterThan(0);
  const { down, found } = await perf(page);
  const search = Math.round(found - down);
  await page.keyboard.press('Escape');
  if (tap) await page.keyboard.press('Escape');
  await go(page, '/');
  await quiet(page, slow);
  return { open, complete, search, push };
}

for (const p of PROFILES.filter((p) => !process.env.PERF_ONLY || p.name === process.env.PERF_ONLY))
  test(`${p.name}: a list of ${LARGE} tasks against one of ${SMALL}`, async ({ browser }) => {
    const small = await account(browser, p, SMALL);
    const large = await account(browser, p, LARGE);
    const times: Record<string, Record<Metric, number[]>> = {};
    for (let i = 0; i < ROUNDS; i++)
      for (const a of i % 2 ? [large, small] : [small, large]) {
        const other = a === large ? small : large;
        await lifecycle(other, 'frozen');
        await lifecycle(a, 'active');
        const r = await round(a, p);
        console.log(`perf ${p.name} ${a.name} round ${i + 1}: ${JSON.stringify(r)}`);
        const t = (times[a.name] ??= { open: [], complete: [], search: [], push: [] });
        for (const m of Object.keys(r) as Metric[]) t[m].push(r[m]);
      }
    const failed: string[] = [];
    for (const [m, b] of Object.entries(p.budgets) as [Metric, Budget][]) {
      const ref = median(times.reference![m]);
      const big = median(times.large![m]);
      const limit = Math.round(ref * b.ratio + b.slack);
      const line = `${m}: ${big} ms with ${LARGE} tasks, ${ref} ms with ${SMALL} (budget ${limit} = ${b.ratio}× + ${b.slack})`;
      console.log(`perf ${p.name} ${line}`);
      if (big > limit) failed.push(line);
    }
    expect(failed, `${p.name} over budget`).toEqual([]);
  });
