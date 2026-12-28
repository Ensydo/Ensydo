/**
 * Adds `n` tasks shaped like a real account's to the CLI user in ENSYDO_HOME (apps/web's
 * dev/start-ab.ts `--records`): a list per 500, titles and a few hundred characters of Markdown each, 60 % done
 * long ago (cold: not read at start), 10 % done lately, every tenth a subtask. Then syncs them,
 * so the app's first sync pulls them all.
 *
 *   ENSYDO_HOME=… ENSYDO_PASSWORD=… tsx dev/seed-many.ts 12000
 */
import { createItem, createList, orderBetween } from '@ensydo/kernel';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sync, withEngine } from '../src/session';

const n = Number(process.argv[2] ?? 12000);
const DAY = 24 * 60 * 60 * 1000;
const body = (i: number) =>
  `Notes for task ${i}: ${'call back about the quote, bring the forms, check the times. '.repeat(6)}\n\n- [ ] first step\n- [ ] second step`;

/** Syncs, waiting out the server's rate limit (HTTP 429) */
async function syncPatiently(opened: Parameters<typeof sync>[0]) {
  for (let tries = 0; ; tries++) {
    try {
      return await sync(opened);
    } catch (err) {
      if (tries > 20 || !String(err).includes('429')) throw err;
      console.log('rate limited, waiting a minute');
      await new Promise((r) => setTimeout(r, 60_000));
    }
  }
}

await withEngine(
  {
    home: process.env.ENSYDO_HOME ?? join(homedir(), '.config/ensydo'),
    fetch,
    out: console.log,
    err: console.error,
    password: async () => process.env.ENSYDO_PASSWORD ?? '',
  },
  async (opened) => {
    const { engine } = opened;
    let listOrder = orderBetween(null, null);
    let list = '';
    let order = orderBetween(null, null);
    let parent: string | null = null;
    for (let i = 0; i < n; i++) {
      if (i % 500 === 0) {
        list = await createList(engine, { name: `Bench ${i / 500 + 1}`, order: listOrder });
        listOrder = orderBetween(listOrder, null);
        order = orderBetween(null, null);
      }
      const r = i % 10;
      const id = await createItem(engine, list, {
        title: `Task ${i} with a title of usual length`,
        body: body(i),
        order,
        completedAt:
          r < 6
            ? new Date(Date.now() - (40 + (i % 300)) * DAY).toISOString()
            : r === 6
              ? new Date(Date.now() - (i % 20) * DAY).toISOString()
              : null,
        ...(r === 9 && parent ? { parent } : {}),
      });
      if (r === 0) parent = id;
      order = orderBetween(order, null);
      if ((i + 1) % 2000 === 0) {
        console.log(`${i + 1} tasks`);
        await syncPatiently(opened);
      }
    }
    await syncPatiently(opened);
  },
);
