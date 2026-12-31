// What the random hands' check (e2e/random-together.ts) takes for right and what for wrong, on what
// real devices are left with.
import {
  changeChecklist,
  completeItem,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  moveTree,
  setChecklistMode,
  SyncEngine,
  type Transport,
  updateItem,
} from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { FAKE_USER_ID, FakeServer } from '../../../../packages/test-support/src/fake-server';
import { DAILY, Ledger, wrong } from '../../e2e/random-together';

async function devices(n: number) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const engines = await Promise.all(
    Array.from({ length: n }, () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: FAKE_USER_ID,
        masterKey,
      }),
    ),
  );
  const home = await createList(engines[0]!, { name: 'Home', order: 'a0' });
  const attic = await createList(engines[0]!, { name: 'Attic', order: 'a1' });
  const settle = async () => {
    for (let i = 0; i < 4; i++) for (const e of engines) await e.sync();
  };
  const notes = async (e: SyncEngine, id: string) => {
    const p = (await e.storage.get(id))?.payload;
    return p?.type === 'item' ? (p.fields.body ?? '') : '';
  };
  /** What the check says after a round in which `ledger` was noted */
  const says = async (ledger: Ledger) =>
    wrong(
      await Promise.all(
        engines.map(async (e, i) => ({
          by: `device ${i + 1}`,
          records: await e.storage.all(),
          rescued: '',
          drafts: [],
        })),
      ),
      ledger,
      new Set([home, attic]),
    );
  return { server, engines, home, attic, settle, notes, says };
}

/** A round in which `turned` made the checklist of Paint text and `wrote` wrote on in Qubax */
function round(turned: string[], wrote: string[], to: 'text' | 'checklist' = 'text') {
  const ledger = new Ledger();
  for (const by of turned) ledger.turns('Paint', by, to);
  if (wrote.length) ledger.wroteOn.set('Qubax', new Set(wrote));
  return ledger;
}
const twice = [expect.stringMatching(/^TWICE: Qubax/)];

describe('a line written on in while another device turns the checklist into text', () => {
  /** The steps of nightly 52971600153, seed 1798723655, round 13 */
  async function nightly() {
    const all = await devices(3);
    const [ann1, ann2, bob] = all.engines as [SyncEngine, SyncEngine, SyncEngine];
    const id = await createItem(ann1, all.home, { title: 'Paint', order: 'a0' });
    await setChecklistMode(ann1, id, { on: true });
    await changeChecklist(ann1, id, { op: 'add', text: 'Qubax', line: 'l1' });
    await all.settle();
    // ann 2 has no connection.
    await changeChecklist(ann2, id, { op: 'edit', line: 'l1', text: 'Qubax Qudax' });
    await setChecklistMode(ann1, id, { on: false });
    await ann1.sync();
    await bob.sync();
    await ann2.sync();
    await ann1.sync();
    await setChecklistMode(ann1, id, { on: true });
    await setChecklistMode(ann1, id, { on: false });
    await all.settle();
    return { ...all, id };
  }

  it('is there as it was and as it is now, and that is right', async () => {
    const { engines, id, notes, says } = await nightly();
    for (const e of engines) expect(await notes(e, id)).toBe('- [ ] Qubax\n- [ ] Qubax Qudax');
    expect(await says(round(['ann 1'], ['ann 2']))).toEqual([]);
  });

  it.each([
    ['nobody wrote on in it', ['ann 1'], []],
    ['nobody turned the checklist', [], ['ann 2']],
    ['the one who wrote on is the one who turned it', ['ann 2'], ['ann 2']],
  ])('is wrong where %s', async (_, turned, wrote) => {
    const { says } = await nightly();
    expect(await says(round(turned, wrote))).toEqual(twice);
  });

  it('is wrong where the checklist was only turned on', async () => {
    const { says } = await nightly();
    expect(await says(round(['ann 1'], ['ann 2'], 'checklist'))).toEqual(twice);
  });

  const more = [
    '- [ ] Qubax',
    '- [ ] Qubax Qubax',
    '- [x] Qubax Qudax',
    '- [ ] Qufax Qubax',
    'Qubax',
  ];
  it.each(more)('is wrong with one more line: %s', async (line) => {
    const { engines, id, notes, says, settle } = await nightly();
    await updateItem(engines[0]!, id, { body: `${await notes(engines[0]!, id)}\n${line}` });
    await settle();
    expect(await says(round(['ann 1'], ['ann 2']))).toContainEqual(twice[0]);
  });

  it.each(more)('stays right in later rounds, but not with one more line: %s', async (line) => {
    const { engines, id, notes, says, settle } = await nightly();
    const ledger = round(['ann 1'], ['ann 2']);
    expect(await says(ledger)).toEqual([]);
    ledger.nextRound();
    expect(await says(ledger)).toEqual([]);
    await updateItem(engines[0]!, id, { body: `${await notes(engines[0]!, id)}\n${line}` });
    await settle();
    expect(await says(ledger)).toContainEqual(twice[0]);
  });
});

describe('a line two devices bring over to a moved task (2YpxOSV5)', () => {
  async function moved() {
    const all = await devices(2);
    const [a, b] = all.engines as [SyncEngine, SyncEngine];
    const { server, notes } = all;
    const x = await createItem(a, all.home, { title: 'Paint', order: 'a0' });
    await all.settle();
    await updateItem(b, x, { body: 'Qubax' });
    await b.sync();
    const copy = await moveTree(a, x, all.attic);
    const inner = server.transport();
    let wrote = false;
    (a as unknown as { transport: Transport }).transport = {
      ...inner,
      push: async (req) => {
        // A brought B's line over and writes on; B, which brings it over too, is first.
        if (!wrote && (await notes(a, copy)) === 'Qubax') {
          wrote = true;
          await updateItem(a, copy, { body: 'Qubax\nQufax' });
          if (!server.pushes.some((p) => p.records.some((r) => r.id === copy)))
            await inner.push({ ...req, purges: [] });
          const { space_id, seq } = [...server.records.values()].find((r) => r.id === x)!;
          await inner.push({ records: [], purges: [{ space_id, id: x, base_seq: seq }] });
          await updateItem(b, x, { priority: 1 });
          await b.sync();
          await updateItem(b, copy, { body: 'Qubax\n\nQugax' });
          await b.sync();
        }
        return inner.push(req);
      },
    };
    await all.settle();
    return { ...all, copy };
  }

  /** The line there a second time, as the devices were left with before 2YpxOSV5 */
  async function doubled(all: Awaited<ReturnType<typeof moved>>, line: string) {
    const { engines, copy, notes, settle } = all;
    await updateItem(engines[0]!, copy, { body: `${await notes(engines[0]!, copy)}\n${line}` });
    await settle();
  }

  it('is there once, and twice would be wrong, whoever turned the checklist or wrote on', async () => {
    const all = await moved();
    const { engines, copy, notes, says } = all;
    const rounds = [
      round([], []),
      round(['ann 1'], ['ann 2']),
      round(['ann 1', 'bob'], ['ann 2', 'bob']),
    ];
    for (const e of engines)
      expect((await notes(e, copy)).split('\n').sort()).toEqual(['', 'Qubax', 'Qufax', 'Qugax']);
    for (const ledger of rounds) expect(await says(ledger)).toEqual([]);
    await doubled(all, 'Qubax');
    for (const ledger of rounds) expect(await says(ledger)).toEqual(twice);
  });

  it('is one box, and two would be wrong, once one turned it into a checklist', async () => {
    const all = await moved();
    const { engines, copy, notes, settle, says } = all;
    const ledger = () => round(['ann 1'], ['ann 2']);
    await setChecklistMode(engines[0]!, copy, { on: true });
    await settle();
    expect(await says(ledger())).toEqual([]);
    await setChecklistMode(engines[0]!, copy, { on: false });
    await settle();
    for (const e of engines) {
      const lines = (await notes(e, copy)).split('\n');
      for (const word of ['Qubax', 'Qufax', 'Qugax'])
        expect(lines.filter((l) => l.includes(word))).toEqual([word]);
    }
    expect(await says(ledger())).toEqual([]);
    await doubled(all, 'Qubax');
    expect(await says(ledger())).toEqual(twice);
    await setChecklistMode(engines[0]!, copy, { on: true });
    await settle();
    expect(await says(ledger())).toEqual(twice);
  });
});

describe('a done copy of the repeating task made "Not done" again', () => {
  async function ticked() {
    const all = await devices(2);
    const [a] = all.engines as [SyncEngine];
    const id = await createItem(a, all.home, {
      title: DAILY,
      order: 'a0',
      start: { date: '2026-06-01', time: null },
      repeat: { freq: 'daily', interval: 1 },
    });
    await all.settle();
    const copy = (await completeItem(a, id, new Date('2026-06-01T08:00:00Z')))!;
    await all.settle();
    const open = async (...ids: string[]) => {
      for (const i of ids) await updateItem(a, i, { completedAt: null });
      await all.settle();
    };
    const ledger = new Ledger();
    return { ...all, a, id, copy, open, ledger };
  }
  const two = [expect.stringMatching(/^TWICE: 2 tasks Water, 0 copies made/)];

  it('is right: open beside the one that goes on', async () => {
    const { copy, open, ledger, says } = await ticked();
    expect(await says(ledger)).toEqual([]);
    await open(copy);
    ledger.reopened.add(copy);
    expect(await says(ledger)).toEqual([]);
    // In later rounds as well.
    ledger.nextRound();
    expect(await says(ledger)).toEqual([]);
  });

  it('is right moved to another list, where it has a new ID', async () => {
    const { a, attic, copy, open, settle, ledger, says } = await ticked();
    await open(copy);
    ledger.reopened.add(copy);
    await moveTree(a, copy, attic);
    await settle();
    expect(await says(ledger)).toEqual([]);
  });

  it('is wrong where its move left it in both lists', async () => {
    const { a, attic, copy, open, settle, ledger, says } = await ticked();
    await open(copy);
    ledger.reopened.add(copy);
    await createItem(a, attic, { title: DAILY, order: 'a0', formerIds: [copy] });
    await settle();
    expect(await says(ledger)).toEqual(two);
  });

  it('is wrong where nobody did, or it was ticked again since', async () => {
    const { copy, open, ledger, says } = await ticked();
    await open(copy);
    expect(await says(ledger)).toEqual(two);
    ledger.reopened.add(copy);
    ledger.reopened.delete(copy);
    expect(await says(ledger)).toEqual(two);
  });

  it('is wrong where it was another copy', async () => {
    const { a, id, copy, open, settle, ledger, says } = await ticked();
    const other = (await completeItem(a, id, new Date('2026-06-02T08:00:00Z')))!;
    await settle();
    await open(copy);
    ledger.reopened.add(other);
    expect(await says(ledger)).toEqual(two);
  });

  it('is wrong where two that both repeat are open, whatever was noted', async () => {
    const { a, home, copy, settle, ledger, says } = await ticked();
    const second = await createItem(a, home, {
      title: DAILY,
      order: 'a1',
      start: { date: '2026-06-02', time: null },
      repeat: { freq: 'daily', interval: 1 },
    });
    await settle();
    ledger.reopened.add(copy);
    ledger.reopened.add(second);
    expect(await says(ledger)).toEqual(two);
  });
});
