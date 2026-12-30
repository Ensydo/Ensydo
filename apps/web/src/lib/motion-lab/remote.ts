/**
 * The stage's other device (`realistic`): it shares the stage's account on a server in memory (memory-server.ts),
 * brings the stage's data to a real account's size, and changes things the stage then syncs, so
 * they arrive through the app's real sync rather than as local writes.
 */
import {
  createItem,
  createList,
  MemoryStorage,
  orderBetween,
  SyncEngine,
  updateItems,
} from '@ensydo/kernel';
import type { MemoryServer } from './memory-server';

/**
 * About a real account's size (one in long use: over a thousand local records, a few dozen rows
 * on screen): lists of tasks besides the demo's, and more tasks below the shown
 * list's own.
 */
const FILLER_LISTS = 12;
const FILLER_TASKS = 110;
const FILLER_SHOWN = 30;

const WORDS =
  'plan call write check order book fix send review move clean pay update draft test share read buy sort print'.split(
    ' ',
  );
const THINGS =
  'invoice report garage tickets dentist backup slides newsletter budget tyres website contract fridge photos taxes notes'.split(
    ' ',
  );
const BODY =
  'Some notes on this: what was said, the links that go with it and a few steps.\n\n- first step\n- second step\n- [ ] something to check';

function filler(i: number, order: string) {
  const day = new Date(Date.now() + ((i % 30) - 10) * 864e5).toISOString().slice(0, 10);
  return {
    title: `${WORDS[i % WORDS.length]} the ${THINGS[(i * 7) % THINGS.length]} ${i}`,
    order,
    ...(i % 3 === 0 ? { body: BODY } : {}),
    ...(i % 4 === 0 ? { start: { date: day, time: null } } : {}),
    ...(i % 3 === 1 ? { completedAt: new Date(Date.now() - i * 6e4).toISOString() } : {}),
    ...(i % 5 === 0 ? { tags: ['home'] } : i % 7 === 0 ? { tags: ['work'] } : {}),
  };
}

export async function anotherDevice(
  server: MemoryServer,
  stage: SyncEngine,
  userId: string,
  masterKey: Uint8Array,
  shownList: string,
) {
  // The demo data up to the server, and down to the other device.
  await stage.sync();
  const device = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: server.transport(),
    userId,
    masterKey: masterKey.slice(),
  });
  await device.sync();

  const lists: string[] = [];
  let listOrder: string | null = orderBetween(null, null);
  let n = 0;
  for (let l = 0; l < FILLER_LISTS; l++) {
    listOrder = orderBetween(listOrder, null);
    const id = await createList(device, { name: `Filler ${l + 1}`, order: listOrder });
    lists.push(id);
    let order: string | null = null;
    for (let t = 0; t < FILLER_TASKS; t++) {
      order = orderBetween(order, null);
      await createItem(device, id, filler(n++, order));
    }
  }
  // Below the shown list's own tasks (after the last of them: their orders came first).
  const shown: string[] = [];
  let order: string | null = orderBetween(orderBetween(null, null), null);
  for (let i = 0; i < 40; i++) order = orderBetween(order, null);
  for (let t = 0; t < FILLER_SHOWN; t++) {
    order = orderBetween(order, null);
    const values = filler(n++, order);
    delete values.completedAt;
    shown.push(await createItem(device, shownList, values));
  }
  await device.sync();
  // The stage gets them as from the server (the decryption worker included).
  await stage.sync();

  let round = 0;
  return {
    /**
     * Changes `count` tasks here and pushes them: most are new tasks in other lists, five are the
     * shown list's own (their notes change), as when another device edits what's in sight. And
     * `added` new tasks at the top of the shown list (rows that come into sight).
     */
    async prepare(count: number, added = 0) {
      round++;
      let top: string | null = null;
      for (let i = 0; i < added; i++) {
        // (Above the demo's first task, which has the first order there is.)
        top = orderBetween(null, top ?? orderBetween(null, null));
        const values = filler(n++, top);
        delete values.completedAt;
        await createItem(device, shownList, { ...values, title: `Synced in sight ${n}` });
      }
      const edits = Math.min(5, count);
      for (let i = 0; i < count - edits; i++) {
        const list = lists[(round + i) % lists.length]!;
        await createItem(device, list, filler(n++, orderBetween(null, null)));
      }
      await updateItems(
        device,
        shown.slice(0, edits).map((id, i) => ({
          id,
          changes: { body: `${BODY}\n\nEdited elsewhere (${round}.${i})` },
        })),
      );
      await device.sync();
    },
  };
}
