/**
 * A long-used account's bulk for the motion stage (StageConfig `bulk`, vqIA5OV6): `count` tasks in
 * areas and lists besides the scenario's, so work that grows with the task count (indexes, link
 * codes, counts) costs what it costs on a big account, while the scenario's own list and rows stay
 * as they are. The spread is a real account's: 4 areas of 10 lists, a third done, some with a
 * date, a description, tags, a link to another task or a parent (subtasks).
 *
 * Written straight to storage in big writes, not through `createItem` one by one (20,000 of
 * those took minutes), before the app reads anything.
 */
import {
  createArea,
  createList,
  itemPayload,
  linkCode,
  newId,
  orderBetween,
  setPlacement,
  type SyncEngine,
} from '@ensydo/kernel';

const AREAS = 4;
const LISTS_PER_AREA = 10;
/** Tasks per storage write */
const BATCH = 1000;

const WORDS =
  'plan call write check order book fix send review move clean pay update draft test'.split(' ');
const THINGS =
  'invoice report garage tickets dentist backup slides newsletter budget tyres website contract'.split(
    ' ',
  );
const BODY =
  'Notes on this: what was said and a few steps.\n\n- first step\n- [ ] something to check';

/** Seeds `count` tasks; lists are ordered after `afterOrder` (the scenario's last) */
export async function seedBulk(engine: SyncEngine, count: number, afterOrder: string | null) {
  const me = engine.personalSpace;
  const lists: { id: string; keyId: string }[] = [];
  let order = afterOrder;
  for (let a = 0; a < AREAS; a++) {
    order = orderBetween(order, null);
    const area = await createArea(engine, { name: `Area ${a + 1}`, order });
    for (let l = 0; l < LISTS_PER_AREA; l++) {
      order = orderBetween(order, null);
      const id = await createList(engine, { name: `Bulk ${a + 1}.${l + 1}`, order });
      await setPlacement(engine, id, area);
      const keyId = await engine.currentKeyId(id);
      if (!keyId) throw new Error(`seedBulk: no key for ${id}`);
      lists.push({ id, keyId });
    }
  }
  const perList = Math.ceil(count / lists.length);
  const now = Date.now();
  const t = engine.now();
  /** IDs made so far, for links and parents */
  const ids: string[] = [];
  let batch: {
    ref: { spaceId: string; id: string; keyId: string };
    payload: ReturnType<typeof itemPayload>;
  }[] = [];
  const flush = async () => {
    if (!batch.length) return;
    const byId = new Map(batch.map((b) => [b.ref.id, b.payload]));
    await engine.writeMany(
      batch.map((b) => b.ref),
      (_, ref) => byId.get(ref.id)!,
      { history: false },
    );
    batch = [];
  };
  let lastTop: string | null = null;
  for (let i = 0; i < count; i++) {
    const list = lists[Math.floor(i / perList)]!;
    if (i % perList === 0) {
      order = null;
      lastTop = null;
    }
    order = orderBetween(order, null);
    const id = await newId();
    const day = new Date(now + ((i % 60) - 20) * 864e5).toISOString().slice(0, 10);
    // A subtask of the task before it, one in eight (not the list's first).
    const parent = i % 8 === 7 && lastTop ? lastTop : null;
    const linked = i % 20 === 10 && ids.length ? ids[(i * 7919) % ids.length]! : null;
    const values = {
      title: `${WORDS[i % WORDS.length]} the ${THINGS[(i * 7) % THINGS.length]} ${i}`,
      order,
      ...(parent ? { parent } : {}),
      ...(i % 3 === 0 || linked
        ? {
            body: [
              i % 3 === 0 ? BODY : '',
              linked ? `See ${location.origin}/t/${linkCode(linked)}` : '',
            ]
              .filter(Boolean)
              .join('\n\n'),
          }
        : {}),
      ...(i % 4 === 0 ? { start: { date: day, time: null } } : {}),
      ...(i % 3 === 1 ? { completedAt: new Date(now - i * 6e4).toISOString() } : {}),
      ...(i % 5 === 0 ? { tags: ['home'] } : i % 7 === 0 ? { tags: ['work'] } : {}),
    };
    if (!parent) lastTop = id;
    ids.push(id);
    batch.push({
      ref: { spaceId: list.id, id, keyId: list.keyId },
      payload: itemPayload(me, values, t),
    });
    if (batch.length >= BATCH) await flush();
  }
  await flush();
}
