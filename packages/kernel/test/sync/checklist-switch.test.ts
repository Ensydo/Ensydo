/**
 * A checklist turned into text and back on several devices before they hear of each other
 * (docs/decisions/a-late-checklist-line-goes-into-the-notes.md): what somebody wrote in a line is
 * in the notes or in a line of the checklist afterwards, and the same on every device.
 *
 * More random runs: `CHECKLIST_RUNS=5000 pnpm --filter @ensydo/kernel exec vitest run
 * test/sync/checklist-switch.test.ts` (random seeds; a failure prints its steps, which `play` takes).
 */
import { describe, expect, it } from 'vitest';
import {
  changeChecklist,
  checklistItems,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  moveItem,
  setChecklistMode,
  SyncEngine,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';

type Line = { id: string; text: string };

/** `n` devices of one user with one task, and a clock that moves on with every step */
async function setUp(n: number) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const time = { now: Date.now() };
  const all = await Promise.all(
    Array.from({ length: n }, () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: FAKE_USER_ID,
        masterKey,
        clock: () => time.now,
      }),
    ),
  );
  const list = await createList(all[0]!, { name: 'List', order: 'a1' });
  const other = await createList(all[0]!, { name: 'Other', order: 'a2' });
  const first = await createItem(all[0]!, list, { title: 'Shop', order: 'a1' });
  const at = (d: number) => {
    time.now += 1000;
    return all[d]!;
  };
  /** The task on device `d`: a move makes a copy of it, under another ID */
  const taskOn = async (d: number) => {
    const tasks = (await all[d]!.storage.all()).filter((r) => r.payload?.type === 'item');
    expect(tasks).toHaveLength(1);
    return tasks[0]!;
  };
  const task = async (d: number) => (await taskOn(d)).id;
  const fields = async (d: number) => {
    const p = (await taskOn(d)).payload!;
    return p.type === 'item' ? p.fields : ({} as never);
  };
  const lines = async (d: number) =>
    checklistItems((await fields(d)).checklist as never) as unknown as Line[];
  const sync = async (d: number) => void (await at(d).sync());
  expect(await task(0)).toBe(first);
  return {
    fields,
    lines,
    sync,
    settle: async () => {
      for (let i = 0; i < 6; i++) for (let d = 0; d < n; d++) await sync(d);
    },
    on: async (d: number) => setChecklistMode(at(d), await task(d), { on: true }, time.now),
    off: async (d: number) => setChecklistMode(at(d), await task(d), { on: false }, time.now),
    add: async (d: number, text: string) =>
      changeChecklist(at(d), await task(d), { op: 'add', text }, time.now),
    remove: async (d: number, line: string) =>
      changeChecklist(at(d), await task(d), { op: 'delete', line }, time.now),
    reword: async (d: number, line: string, text: string) =>
      changeChecklist(at(d), await task(d), { op: 'edit', line, text }, time.now),
    write: async (d: number, body: string) => updateItem(at(d), await task(d), { body }),
    /** Into the other list, or back */
    move: async (d: number) => {
      const { id, spaceId } = await taskOn(d);
      await moveItem(at(d), id, spaceId === list ? other : list);
    },
    /** What is to be seen of the task: its notes, and the checklist's lines when it's on */
    seen: async (d: number) => {
      const f = await fields(d);
      const shown = f.checklistMode ? (await lines(d)).map((l) => `* ${l.text}`) : [];
      return [...(f.body ?? '').split('\n'), ...shown].filter((l) => l !== '');
    },
  };
}

/** mulberry32 */
function random(seed: number) {
  let a = seed;
  return (n: number) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

/**
 * Plays `steps` on `n` devices, and says what isn't as it should be. A step is a device's number and
 * what it does: `on` and `off` switch the checklist, `+a` writes a line, `-a` deletes it by hand, `~a`
 * makes it "a too",
 * `move` moves the task to the other list, `sync` syncs that device; `|` syncs all of them until nothing moves, and looks.
 */
async function play(n: number, steps: Iterable<string>) {
  const all = await setUp(n);
  const wrong = new Set<string>();
  const written: string[] = [];
  const deleted = new Set<string>();
  await all.write(0, 'Notes');
  await all.settle();
  for (const step of steps) {
    if (step === '|') {
      await all.settle();
      const seen = await Promise.all(Array.from({ length: n }, (_, d) => all.seen(d)));
      if (seen.some((s) => s.join('\n') !== seen[0]!.join('\n'))) wrong.add('apart');
      for (const w of written)
        if (!deleted.has(w) && !seen[0]!.some((l) => l.endsWith(` ${w}`))) wrong.add(`lost ${w}`);
      continue;
    }
    const d = Number(step[0]);
    const op = step.slice(1);
    const word = op.slice(1);
    if (op === 'sync') await all.sync(d);
    else if (op === 'on') await all.on(d);
    else if (op === 'off') await all.off(d);
    else if (op === 'move') await all.move(d);
    else if (op[0] === '+') {
      written.push(word);
      await all.add(d, word);
    } else if (op[0] === '~') {
      const line = (await all.lines(d)).find((l) => l.text === word)!;
      await all.reword(d, line.id, `${word} too`);
    } else {
      deleted.add(word);
      const line = (await all.lines(d)).find((l) => l.text === word);
      if (line) await all.remove(d, line.id);
    }
  }
  return { wrong: [...wrong], seen: await all.seen(0) };
}

/** Three rounds of 4 to 10 random steps on `n` devices, each ending with all of them in sync */
function randomSteps(seed: number, n: number, moves = false): string[] {
  const rand = random(seed);
  const steps: string[] = [];
  let lines = 0;
  for (let round = 0; round < 3; round++) {
    const start = steps.length;
    for (let left = 4 + rand(7); left > 0; left--) {
      const what = rand(12);
      const op = what < 3 ? 'on' : what < 6 ? 'off' : what < 9 ? `+x${lines++}` : 'sync';
      steps.push(`${rand(n)}${op}`);
    }
    // By one device: two copies of it are another matter.
    if (moves) steps.splice(start + rand(steps.length - start), 0, '0move');
    steps.push('|');
  }
  return steps;
}

describe('a checklist turned into text and back on several devices', () => {
  it.each([
    ['three devices', 3, '0+a | 0on 1on 1off 2on |', ['Notes', '* a']],
    ['two, one of which syncs in between', 2, '0+a | 0on 1on 1off 1sync 1on |', ['Notes', '* a']],
    // The one that turned it into text hadn't heard of the line at all.
    [
      'four, one of which never had the line',
      4,
      '0+a 0sync 3sync 2sync 2on 1on 1off 3on 1sync 2sync 3sync |',
      ['Notes', '* a'],
    ],
    [
      'three that write in it too',
      3,
      '0on 0+a 0off | 0on 0+b 2on 2+c 2off 1on 1+d 0sync 2sync 1sync |',
      ['Notes', '- [ ] c', '- [ ] b', '* a', '* d'],
    ],
  ])('keeps a line: %s (TnEimPdQ)', async (_, n, steps, seen) => {
    expect(await play(n, steps.split(' '))).toEqual({ wrong: [], seen });
  });

  // The notes read as before on the device that didn't move it, though its lines went out and in.
  it.each([
    ['1sync 0sync', '0on 0+a 0+b 0off | 0move 0on 1on 1off 1sync 0sync |'],
    ['0sync 1sync', '0on 0+a 0+b 0off | 0move 0on 1on 1off 0sync 1sync |'],
    ['a line added as text', '0off 0+a 0+b | 0move 0on 1on 1off 1sync 0sync |'],
    // The move is on the server already when it's turned on there.
    ['the move synced', '0on 0+a 0+b 0off | 0move 0sync 0on 1on 1off 1sync 0sync |'],
    ['both moved it', '0on 0+a 0+b 0off | 0move 0sync 0on 1on 1off 1move 1sync 0sync |'],
  ])('keeps the lines of a task moved meanwhile: %s (TnEimPdQ)', async (_, steps) => {
    const { wrong, seen } = await play(2, steps.split(' '));
    expect(wrong).toEqual([]);
    expect(seen).toEqual(['Notes', '- [ ] a', '- [ ] b']);
  });

  // Synced between the move and turning it on there: the copy is on the server already.
  it.each([
    ['0off 0move 0sync 0on 1off 1sync 0sync |', ['Notes', '- [ ] a']],
    ['0move 0off 0sync 0on 1off 1sync 0sync |', ['Notes', '- [ ] a']],
    ['0move 0sync 0off 0sync 0on 1off 1sync 0sync |', ['Notes', '- [ ] a']],
    ['0move 0sync 0off 1off 1on 1sync 0sync |', ['Notes', '* a']],
    ['0off 0move 0sync 1off 1on 1sync 0sync |', ['Notes', '* a']],
  ])('goes by the last switch of a task moved meanwhile: %s (TnEimPdQ)', async (steps, seen) => {
    const all = await play(2, ['0on', '0+a', '|', ...steps.split(' ')]);
    expect(all).toEqual({ wrong: [], seen });
  });

  it.each([
    ['1on 1sync 1+a 1sync 0on 0off 1off 1on |', ['Notes', '* a']],
    // And again and again
    [`0+a |${' 0on 0off 1off 1on |'.repeat(4)}`, ['Notes', '* a']],
  ])('has a line once: %s (TnEimPdQ)', async (steps, seen) => {
    expect(await play(2, steps.split(' '))).toEqual({ wrong: [], seen });
  });

  // Put into the notes on the device that wrote them, before it heard that the checklist is on again.
  it.each([
    ['0on 0+a | 1~a 0off 0sync 1sync 0on 0sync |', ['Notes', '* a too']],
    ['0on 0+a | 1~a 0off 0move 0sync 1sync 0on 0sync |', ['Notes', '* a too']],
  ])('has a line whose words changed meanwhile once: %s (TnEimPdQ)', async (steps, seen) => {
    expect((await play(2, steps.split(' '))).seen).toEqual(seen);
  });

  it.each([
    ['0on 0+a 0+b | 0-a 0sync 2sync 1+c 2off |', ['Notes', '- [ ] b', '- [ ] c']],
    ['0on 0+a 0+b | 0-a 0sync 2sync 1+c 2off 2sync 1sync 1on |', ['Notes', '* b', '* c']],
  ])('leaves a line deleted by hand deleted: %s', async (steps, seen) => {
    expect(await play(3, steps.split(' '))).toEqual({ wrong: [], seen });
  });

  const more = Number(process.env.CHECKLIST_RUNS ?? 0);
  it.each([
    [2, false],
    [3, false],
    [4, false],
    [3, true],
  ])(
    'keeps every line on %i devices, whatever they do (the task moved: %s)',
    async (n, moves) => {
      for (let run = 1; run <= (more || 150); run++) {
        const steps = randomSteps(more ? Math.floor(Math.random() * 2 ** 31) : run, n, moves);
        expect((await play(n, steps)).wrong, steps.join(' ')).toEqual([]);
      }
    },
    more ? 3_600_000 : 60_000,
  );
});
