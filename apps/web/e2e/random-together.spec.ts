import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
  anotherDevice,
  localRecords,
  rememberWrites,
  setUp,
  syncNow,
  test,
  withServiceWorker,
  writes,
} from './helpers';
import type { SeededList } from './seed';
import { DAILY, Ledger, RandomHand, together, wrong } from './random-together';

/**
 * Two devices of one account and one of the lists' other member, all used at random and at once in
 * the same few tasks (random-together.ts). As random-user.spec.ts: `RANDOM_SEED`, with
 * `RANDOM_ROUNDS` or `RANDOM_MINUTES`. The same seed makes the same choices, but which device is
 * first is up to the machine: try one that's red a few times.
 */
const SEED = Number(process.env.RANDOM_SEED ?? 1);
const MINUTES = Number(process.env.RANDOM_MINUTES ?? 0);
const ROUNDS = Number(process.env.RANDOM_ROUNDS ?? (MINUTES ? Infinity : 1));
/** What each does before all sync and the check: few, so a red one is short to read */
const STEPS = 10;

// @feature:sync.merge @feature:tasks.checklist-mode @feature:tasks.checklist
test('three devices at random in the same tasks: nothing written is lost or doubled', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(MINUTES ? (MINUTES + 5) * 60_000 : ROUNDS * 90_000 + 60_000);
  console.log(`the random hands' seed: ${SEED}`);
  const open = async () =>
    (
      await browser.newContext({
        baseURL,
        // Reloads without a connection come from its copy of the app.
        ...withServiceWorker,
        viewport: { width: 1280, height: 800 },
      })
    ).newPage();
  const [a1, a2, b1] = [await open(), await open(), await open()];
  if (process.env.RANDOM_TRACE) for (const page of [a1, a2, b1]) await rememberWrites(page);
  const [ann, bob] = [`e2e-tog-ann-${Date.now()}`, `e2e-tog-bob-${Date.now()}`];
  await setUp(b1, bob);
  const lists: SeededList[] = [];
  await setUp(a1, ann, async (s) => {
    const day = new Date().toISOString().slice(0, 10);
    lists.push(
      await s.list('Together', {
        sections: ['Later'],
        tasks: [
          'Paint',
          'Pack',
          {
            title: DAILY,
            start: { date: day, time: null },
            repeat: { freq: 'daily', interval: 1 },
          },
        ],
      }),
      await s.list('Attic', { tasks: ['Lamp'] }),
    );
    for (const l of lists) await s.share(l, b1);
    s.open(lists[0]!);
  });
  await anotherDevice(a2, ann, { synced: 15_000 });
  await syncNow(b1);
  const show = (page: Page) =>
    page.locator('[data-sidebar=sidebar]').getByTestId('list').filter({ hasText: 'Together' });
  for (const page of [a2, b1]) await show(page).click();

  const ids = new Set(lists.map((l) => l.id));
  const spaces = new Set((await localRecords(a1)).flatMap((r) => (ids.has(r.id) ? r.spaceId : [])));
  const ledger = new Ledger();
  const keys = ['Paint', 'Pack', DAILY];
  const hands = [a1, a2, b1].map(
    (page, i) =>
      new RandomHand({
        page,
        name: ['ann 1', 'ann 2', 'bob'][i]!,
        seed: SEED * 3 + i,
        ledger,
        tasks: keys,
        lists: lists.map((l) => l.name),
      }),
  );
  const until = MINUTES ? Date.now() + MINUTES * 60_000 : Infinity;
  let round = 0;
  const trace: string[] = [];
  try {
    for (; round < ROUNDS && Date.now() < until; round++) {
      const from = ledger.did.length;
      ledger.told('--', `round ${round}`);
      ledger.movers.clear();
      ledger.turned.clear();
      ledger.wroteOn.clear();
      for (const h of hands) h.hot = keys[(SEED + round) % keys.length]!;
      await Promise.all(
        hands.map(async (h) => {
          for (let i = 0; i < STEPS; i++) await h.do();
        }),
      );
      const bad = wrong(await together(hands, spaces), ledger, spaces);
      if (bad.length)
        throw new Error(`${bad.join('\n')}\nthis round:\n  ${ledger.did.slice(from).join('\n  ')}`);
    }
    const [steps, missed] = [
      hands.reduce((n, h) => n + h.steps, 0),
      hands.reduce((n, h) => n + h.missed, 0),
    ];
    console.log(`${steps} steps (${missed} missed), ${ledger.words.size} words, nothing broken`);
    // Then the test doesn't do what it says any more (a renamed button).
    if (missed > Math.max(6, steps / 3)) throw new Error(`${missed} of ${steps} steps missed`);
  } catch (e) {
    for (const [i, h] of hands.entries())
      await h.page.screenshot({ path: test.info().outputPath(`${i}.png`) }).catch(() => undefined);
    throw new Error(
      `seed ${SEED}, round ${round}: ${e instanceof Error ? e.message : String(e)}\nthe consoles: ${hands
        .flatMap((h) => h.console.slice(-4))
        .join('\n')}`,
      { cause: e },
    );
  } finally {
    if (process.env.RANDOM_TRACE) {
      trace.push(...ledger.did);
      for (const h of hands)
        for (const line of await writes(h.page).catch((e) => [`99:99 ${String(e)}`]))
          trace.push(`${line.slice(0, 9)} ${h.name} |${line.slice(9)}`);
    }
    if (trace.length) writeFileSync(test.info().outputPath('trace.txt'), trace.sort().join('\n'));
  }
});
