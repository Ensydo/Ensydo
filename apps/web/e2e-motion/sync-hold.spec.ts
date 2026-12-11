/**
 * A sync landing while something moves waits for the motion (FexwPUA7): on a phone, a
 * sync's merge and the read that shows what it brought, landing mid-motion, took 200–390 ms
 * frames (the frame spans, `IDBRequest.onsuccess` in the motions' long frames). While one of the motion
 * runtime's plays runs, what can wait waits, at most HOLD_MAX_MS each time
 * (motion/runtime/play.ts `afterPlays`, calm.ts `holdForMotion`).
 *
 * The stage's real sync against a server in memory (`realistic`), a phone opening a task in place
 * as the sync comes in:
 * - its pull arrives as the card starts to move (4× CPU): nothing it brought is written while
 *   the card moves;
 * - its read of the database is under way as the card starts to move: what it read shows after.
 *
 * Counted, not timed: writes to the records and the frames rows came on, against the frames the
 * runtime's animations played on.
 */
import { expect, test, type Page } from './fixtures';
import { HOLD_MAX_MS } from '../src/lib/motion/runtime/play';
import { openStage, PHONE } from './stage';

test.use({ channel: 'chromium', ...PHONE });

type Seen = { t: number; moving: boolean; shown: number };
type Idb = {
  puts: number[];
  /**
   * Set by a test: called once, as one read of the records asks for its `keys`th record (the
   * app's read of what changed: one transaction for all of them), after `after` writes
   */
  armed: { after: number; keys: number; fire: () => void } | null;
  /** Set by a test: called once, as the decryption worker hands back what a pull brought */
  opened: (() => void) | null;
};

/** Logs the page's writes to the records store, and calls `armed.fire` at a read of them */
function instrument() {
  const idb: Idb = { puts: [], armed: null, opened: null };
  (window as unknown as { idb: Idb }).idb = idb;
  // (Before the app's own handler: what it starts runs before the pull goes on to its merge.)
  const RealWorker = window.Worker;
  window.Worker = class extends RealWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      if (String(url).includes('open.worker'))
        this.addEventListener('message', () => {
          const fire = idb.opened;
          idb.opened = null;
          fire?.();
        });
    }
  };
  const store = IDBObjectStore.prototype;
  for (const op of ['put', 'add'] as const) {
    const real = store[op] as (...a: unknown[]) => IDBRequest;
    store[op] = function (this: IDBObjectStore, ...a: unknown[]) {
      if (this.name === 'records') idb.puts.push(performance.now());
      return real.apply(this, a);
    } as never;
  }
  const asked = new WeakMap<IDBTransaction, number>();
  const realGet = store.get;
  store.get = function (this: IDBObjectStore, ...a: Parameters<IDBObjectStore['get']>) {
    const armed = idb.armed;
    if (
      armed &&
      this.name === 'records' &&
      this.transaction.mode === 'readonly' &&
      idb.puts.length >= armed.after
    ) {
      const n = (asked.get(this.transaction) ?? 0) + 1;
      asked.set(this.transaction, n);
      if (n === armed.keys) {
        idb.armed = null;
        armed.fire();
      }
    }
    return realGet.apply(this, a);
  };
}

/**
 * Every frame: whether the card that opens moves (the runtime's plays on it: not the rows that
 * come with the sync and glide), and how many synced rows show
 */
const look = (): Seen => ({
  t: performance.now(),
  moving: document
    .getAnimations()
    .some(
      (a) =>
        a.id === 'motion-runtime' &&
        a.playState === 'running' &&
        !!((a.effect as KeyframeEffect | null)?.target as Element | null)?.closest(
          '[data-float-card]',
        ),
    ),
  shown: [...document.querySelectorAll('main [data-task-id]')].filter((r) =>
    r.textContent?.includes('Synced in sight'),
  ).length,
});

const ADDED = 3;

const syncedShown = (page: Page) =>
  page.waitForFunction(
    (n) =>
      [...document.querySelectorAll('main [data-task-id]')].filter((r) =>
        r.textContent?.includes('Synced in sight'),
      ).length >= n,
    ADDED,
    { timeout: 30_000 },
  );

/**
 * The card's motion after `from`: `before`, the last frame before it moved (its play() came
 * after that frame, so whatever it held was held from then on at the earliest), and `end`, the
 * first frame after it with nothing playing on it
 */
function motion(frames: Seen[], from: number) {
  const started = frames.findIndex((f) => f.t >= from && f.moving);
  expect(started, 'no motion played').toBeGreaterThan(0);
  const end = frames.findIndex((f, i) => i > started && !f.moving);
  return { before: frames[started - 1]!.t, end: end < 0 ? Infinity : frames[end]!.t };
}

test('phone: a pull that arrives as a task opens is merged after the motion', async ({ page }) => {
  const stage = await openStage(page, 'phone-list', { realistic: true, init: instrument });
  // A big page: merged in steps (storage.modifyInSteps), each held too.
  await page.evaluate((n) => window.motionStage!.prepareSync(150, n), ADDED);
  await stage.cpu(4);
  const stop = await stage.watch(look);
  // The pull is under way; as what it brought comes back opened, the task opens (the stage's
  // own input, in that very task): the merge comes next.
  const tappedAt = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const idb = (window as unknown as { idb: Idb }).idb;
        idb.opened = () => {
          resolve(performance.now());
          void window.motionStage!.act('open');
        };
        void window.motionStage!.syncNow();
      }),
  );
  await syncedShown(page);
  await stage.settled();
  const frames = await stop();
  const puts = await page.evaluate(() => (window as unknown as { idb: Idb }).idb.puts);
  await stage.cpu(1);

  const { before, end } = motion(frames, tappedAt);
  // (Past the cap it may go on: a motion longer than that mustn't keep the data from showing.)
  const during = puts.filter((t) => t >= before && t < end && t < before + HOLD_MAX_MS);
  console.log(
    `the card moved ${Math.round(end - before)} ms; ${during.length} of ${puts.filter((t) => t >= tappedAt).length} writes in its first ${HOLD_MAX_MS} ms`,
  );
  // (The card's own writes: a few at most; the merge is 150.)
  expect(during.length, 'records written while the card moved').toBeLessThan(10);
  // Nothing lost: all of it shows.
  expect(frames.at(-1)?.shown ?? 0).toBe(ADDED);
});

test('phone: a read under way as a task opens shows what it read after the motion', async ({
  page,
}) => {
  const stage = await openStage(page, 'phone-list', { realistic: true, init: instrument });
  // A few: merged in one transaction (its reads are in it), then read back in one read.
  const count = 8;
  await page.evaluate((n) => window.motionStage!.prepareSync(n - 3, 3), count);
  // (At full speed: at 4× the tap's own work before the card moves takes about as long as the
  // cap, and what's held may go then. The test above has what it costs at 4×.)
  const stop = await stage.watch(look);
  // The sync goes through while nothing moves; as the app reads what it stored, the task opens
  // (through the stage's own input: in the very task the read asks the database).
  const opened = page.evaluate(
    (after) =>
      new Promise<number>((resolve) => {
        const idb = (window as unknown as { idb: Idb }).idb;
        idb.armed = {
          after: idb.puts.length + after,
          keys: after,
          fire: () => {
            resolve(performance.now());
            void window.motionStage!.act('open');
          },
        };
        void window.motionStage!.syncNow();
      }),
    count,
  );
  const openedAt = await opened;
  await syncedShown(page);
  await stage.settled();
  const frames = await stop();

  const { before, end } = motion(frames, openedAt);
  const came = frames.find((f) => f.shown > 0);
  expect(came, 'the synced rows never showed').toBeTruthy();
  console.log(
    `the card moved from ${Math.round(before - openedAt)} to ${Math.round(end - openedAt)} ms after the tap, the rows came at ${Math.round(came!.t - openedAt)} ms`,
  );
  // (After the cap they may come: a long motion mustn't keep them away for good.)
  expect(came!.t, 'the synced rows came while the card moved').toBeGreaterThanOrEqual(
    Math.min(end, before + HOLD_MAX_MS),
  );
});
