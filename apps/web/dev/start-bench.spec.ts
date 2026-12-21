/**
 * How fast the app starts to its first tasks (the "app start" span's steps, telemetry-otel.ts),
 * on the production build against a running e2e server:
 *
 *   E2E_BASE_URL=http://127.0.0.1:<port> pnpm exec playwright test -c dev/start-bench.config.ts
 *
 * Two setups. `phone app` is about the Android app: its files come from the APK through
 * Capacitor's asset handler at ~30 ms each (the telemetry's resourceFetch), no service
 * worker, a phone's CPU (4× slower). `desktop web`: full speed with the service worker. Each
 * prints the median of START_RUNS (8) reloads after a first start that made the Inbox. `long
 * list`: a 1280×800 desktop window on a list of 160 tasks in 4 sections, opened at the list and
 * at a task near its end (a task link), with the phases between the marks.
 */
import { expect, test, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { linkCode } from '@ensydo/kernel';
import { addTask, setUp } from '../e2e/helpers';

const RUNS = Number(process.env.START_RUNS ?? 8);
const STEPS = [
  'ensydo:js',
  'ensydo:boot',
  'ensydo:token',
  'ensydo:db',
  'ensydo:device',
  'ensydo:me',
  'ensydo:unlocked',
  'ensydo:kept',
  'ensydo:keyring',
  'ensydo:engine',
  'ensydo:ready',
  'ensydo:loaded',
  'ensydo:painted',
];

/** The start's marks (ms since navigation) and how many of the app's files it fetched by then */
async function start(page: Page, url?: string) {
  if (url) await page.goto(url);
  else await page.reload();
  await page.waitForFunction(
    () => performance.getEntriesByName('ensydo:painted').length > 0,
    null,
    {
      timeout: 30_000,
    },
  );
  return page.evaluate((steps) => {
    const at = (name: string) => performance.getEntriesByName(name, 'mark')[0]?.startTime;
    const unlocked = at('ensydo:unlocked') ?? 0;
    const files = performance
      .getEntriesByType('resource')
      .filter((r) => /\/_app\/immutable\/.*\.js$/.test(r.name));
    const span = (a: string, b: string) => {
      const x = at(`ensydo:${a}`);
      const y = at(`ensydo:${b}`);
      return x === undefined || y === undefined ? undefined : y - x;
    };
    return {
      ...Object.fromEntries(steps.map((s) => [s.slice('ensydo:'.length), at(s)])),
      'unlocked→ready': span('unlocked', 'ready'),
      'loaded→painted': span('loaded', 'painted'),
      rows: (performance.getEntriesByName('ensydo:painted')[0] as PerformanceMark | undefined)
        ?.detail?.rows as number | undefined,
      'files before unlocked': files.filter((r) => r.startTime < unlocked).length,
      'files before painted': files.filter((r) => r.startTime < (at('ensydo:painted') ?? 0)).length,
    } as Record<string, number | undefined>;
  }, STEPS);
}

function report(name: string, runs: Record<string, number | undefined>[]) {
  const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const row = Object.keys(runs[0]).map((k) => {
    const xs = runs.map((r) => r[k]).filter((x): x is number => x !== undefined);
    return `${k} ${xs.length ? Math.round(median(xs)) : '-'}`;
  });
  console.log(`${name} (median of ${runs.length}): ${row.join(' · ')}`);
}

for (const setup of ['phone app', 'desktop web'] as const) {
  test.describe(setup, () => {
    const phone = setup === 'phone app';
    test.use({ serviceWorkers: phone ? 'block' : 'allow' });
    test('start', async ({ page }) => {
      test.setTimeout(300_000);
      // A new account's first start (every e2e test's setUp): when its Inbox shows
      await page.context().addInitScript(() => {
        new MutationObserver((_, observer) => {
          if (!document.querySelector('[data-testid="list"]')?.textContent?.includes('Inbox'))
            return;
          (globalThis as { __inboxAt?: number }).__inboxAt = performance.now();
          observer.disconnect();
        }).observe(document, { childList: true, subtree: true, characterData: true });
      });
      await setUp(page, `start-bench-${phone ? 'phone' : 'web'}-${Date.now()}`);
      const first = await page.evaluate(() => ({
        painted: performance.getEntriesByName('ensydo:painted')[0]?.startTime,
        inbox: (globalThis as { __inboxAt?: number }).__inboxAt,
      }));
      console.log(
        `${setup} first start: painted ${Math.round(first.painted ?? -1)} · Inbox ${Math.round(first.inbox ?? -1)}`,
      );
      for (let i = 1; i <= 25; i++) await addTask(page, `Task ${i}`);
      // The first start made the Inbox and synced; the next ones are like every day's.
      if (phone) await page.setViewportSize({ width: 412, height: 915 });
      // The phone's sidebar is closed, so wait for the start's mark, not a list in it.
      await page.reload();
      await page.waitForFunction(
        () => performance.getEntriesByName('ensydo:painted').length > 0,
        null,
        { timeout: 30_000 },
      );
      if (phone) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: 30,
          downloadThroughput: -1,
          uploadThroughput: -1,
        });
      }
      // START_PROFILE=<file>: a CPU profile of one more start (chrome://inspect, or speedscope)
      if (process.env.START_PROFILE) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
        await cdp.send('Profiler.start');
        await start(page);
        const { profile } = await cdp.send('Profiler.stop');
        writeFileSync(
          `${process.env.START_PROFILE}-${phone ? 'phone' : 'web'}.cpuprofile`,
          JSON.stringify(profile),
        );
      }
      const runs = [];
      for (let i = 0; i < RUNS; i++) runs.push(await start(page));
      report(setup, runs);
      // START_FILES=<file>: the app's files the last start fetched before the login check, in order
      if (process.env.START_FILES)
        writeFileSync(
          process.env.START_FILES,
          JSON.stringify(
            await page.evaluate(() => {
              const me = performance.getEntriesByName('ensydo:me')[0]?.startTime ?? 0;
              return performance
                .getEntriesByType('resource')
                .filter((r) => r.startTime < me && /\.js$/.test(r.name))
                .map((r) => [new URL(r.name).pathname.slice(1), Math.round(r.startTime)]);
            }),
          ),
        );
    });
  });
}

test.describe('long list', () => {
  // With motion, as the app starts for people (the config's reduced motion skips the rows' intros).
  test.use({
    serviceWorkers: 'allow',
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'no-preference',
  });
  test('start', async ({ page }) => {
    test.setTimeout(300_000);
    const sections = ['One', 'Two', 'Three', 'Four'];
    let list!: { path: string; tasks: Record<string, string> };
    await setUp(page, `start-bench-long-${Date.now()}`, async (s) => {
      list = await s.list('Long', {
        sections,
        tasks: sections.flatMap((section) =>
          Array.from({ length: 40 }, (_, i) => ({ title: `${section} ${i + 1}`, section })),
        ),
      });
      // As many records as a long-used account's start reads (a few thousand), in a list
      // that isn't on the screen.
      await s.tasks(
        s.inbox,
        Array.from({ length: Number(process.env.START_MANY ?? 2500) }, (_, i) => `Task ${i}`),
      );
      s.open(list);
    });
    await expect(page.getByTestId('task').first()).toBeVisible();
    const at = { list: list.path, task: `/t/${linkCode(list.tasks['Four 30']!)}` };
    for (const [name, url] of Object.entries(at)) {
      await start(page, url);
      // START_TRACE=<file>: a Chrome trace of one more start (chrome://tracing, Perfetto)
      if (process.env.START_TRACE) {
        const browser = page.context().browser()!;
        await browser.startTracing(page, {
          categories: [
            'devtools.timeline',
            'blink.user_timing',
            'v8.execute',
            'disabled-by-default-v8.cpu_profiler',
            ...(process.env.START_SELECTORS ? ['disabled-by-default-blink.debug'] : []),
            ...(process.env.START_INVALIDATIONS
              ? [
                  'disabled-by-default-devtools.timeline.invalidationTracking',
                  'disabled-by-default-devtools.timeline.stack',
                ]
              : []),
          ],
        });
        await start(page);
        writeFileSync(`${process.env.START_TRACE}-long-${name}.json`, await browser.stopTracing());
      }
      if (process.env.START_PROFILE) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
        await cdp.send('Profiler.start');
        await start(page);
        const { profile } = await cdp.send('Profiler.stop');
        writeFileSync(
          `${process.env.START_PROFILE}-long-${name}.cpuprofile`,
          JSON.stringify(profile),
        );
      }
      const runs = [];
      for (let i = 0; i < RUNS; i++) runs.push(await start(page));
      report(`long list at ${name}`, runs);
    }
  });
});
