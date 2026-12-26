/**
 * Load test data: signs up a password account on a (test) server and fills one list with N
 * tasks that look like real ones (titles of a few words, some with a description, due date or
 * tags, about a third completed), then syncs them up. Prints how long writing and pushing took.
 *
 *   ENSYDO_PASSWORD=… pnpm --filter @ensydo/cli exec tsx dev/seed.ts <server> <email> <count> [home]
 *
 * `home` (default: a temp dir) keeps the session and local database, like ~/.config/ensydo.
 * SECTIONS=n: the tasks go round n sections in each list; BOARD=1: the list is shown as a board.
 * LISTS=n: the tasks go round n lists, so the sidebar is as full as a real one; AREAS=n: the
 * lists go round n areas. FIRST=0.5: this share of the tasks in the first list, a long one.
 * SESSION=1: `home` is logged in already (the CLI's own home, inspect/seed.sh): no sign-up.
 * DONE=0.95 DONE_DAYS=400: share of completed tasks (default a third) and over how many days back
 * they were completed (default 90), for an account full of old ones (cold, not read at start).
 * NOTES=0.05: this share of the tasks has long notes (headings, lists, a few thousand characters).
 * ROUTINES=n CHECKINS=m: n routines with m check-ins between them, over the last months.
 * FILES=n FILE=path: that file attached to n tasks that aren't done, spread over all of them.
 */
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  addAttachment,
  createArea,
  createHabit,
  createItem,
  createList,
  createSection,
  orderBetween,
  setCheckin,
  updateList,
} from '@ensydo/kernel';
import { login, withEngine, type CliEnv } from '../src/session';

const [server, email, countArg, homeArg] = process.argv.slice(2);
const count = Number(countArg);
if (!server || !email || !(count > 0)) {
  console.error('usage: seed.ts <server> <email> <count> [home]');
  process.exit(1);
}
const mailFile = join(tmpdir(), `ensydo-e2e-mail-${new URL(server).port}.jsonl`);
/** The codes mailed to `email` so far, oldest first (the e2e server's mail file) */
const codesMailed = () =>
  existsSync(mailFile)
    ? readFileSync(mailFile, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as { to: string; text: string })
        .filter((m) => m.to === email)
        .map((m) => /^(\d{6})$/m.exec(m.text)?.[1])
        .filter((c) => c !== undefined)
    : [];
const codesBefore = codesMailed().length;
const home = homeArg ?? mkdtempSync(join(tmpdir(), 'ensydo-seed-'));
const env: CliEnv = {
  home,
  // A failed request says why (the CLI only says it couldn't reach the server).
  fetch: async (input, init) => {
    try {
      return await fetch(input, init);
    } catch (err) {
      console.error('request failed:', String(input), (err as Error).cause ?? err);
      throw err;
    }
  },
  out: (l) => console.log(l),
  err: (l) => console.error(l),
  password: async () => process.env.ENSYDO_PASSWORD ?? 'correct horse battery staple',
  // The sign-up code (nLGOWYoo): ENSYDO_CODE, or the e2e server's mail file for its port (a
  // mail that came after those there at the start: one of an earlier run has an old code).
  code: async () => {
    if (process.env.ENSYDO_CODE) return process.env.ENSYDO_CODE;
    for (let i = 0; i < 50; i++) {
      const code = codesMailed().slice(codesBefore).at(-1);
      if (code) return code;
      await new Promise((r) => setTimeout(r, 100));
    }
    return '';
  },
};

const WORDS =
  'call email buy book plan fix clean write read review send check order pay update prepare ask finish start draft cancel renew water organise backup schedule invite return the a new old weekly monthly report invoice tickets groceries dentist car bike garden kitchen taxes passport insurance presentation slides meeting notes budget contract mum dad team landlord library'.split(
    ' ',
  );
// Deterministic, so runs are comparable.
let seed = 42;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
const words = (n: number) => Array.from({ length: n }, () => pick(WORDS)).join(' ');
const sentence = () => {
  const s = words(3 + Math.floor(rand() * 6));
  return s[0]!.toUpperCase() + s.slice(1);
};

/** Notes somebody kept for months: a dozen parts, each a heading, a few lines and a list */
const longNotes = () =>
  Array.from({ length: 12 }, () =>
    [
      `## ${sentence()}`,
      Array.from({ length: 5 }, () => `${sentence()}.`).join(' '),
      Array.from({ length: 5 }, () => `- ${sentence()}`).join('\n'),
    ].join('\n\n'),
  ).join('\n\n');
/** `days` before today */
const dayAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

const t0 = performance.now();
if (!process.env.SESSION) {
  await login(env, 'signup', server, email);
  console.log(`signed up in ${Math.round(performance.now() - t0)} ms (home ${home})`);
}

await withEngine(env, async ({ engine }) => {
  const list = await createList(engine, { name: `Load ${count}`, order: orderBetween(null, null) });
  const all = [list];
  let listOrder: string | null = orderBetween(null, null);
  for (let i = 1; i < Number(process.env.LISTS ?? 1); i++) {
    listOrder = orderBetween(listOrder, null);
    all.push(
      await createList(engine, {
        name: sentence().split(' ').slice(0, 2).join(' '),
        order: listOrder,
      }),
    );
  }
  let areaOrder: string | null = null;
  const areas: string[] = [];
  for (let i = 0; i < Number(process.env.AREAS ?? 0); i++) {
    areaOrder = orderBetween(areaOrder, null);
    areas.push(await createArea(engine, { name: `Area ${i + 1}`, order: areaOrder }));
  }
  if (areas.length)
    for (const [i, id] of all.entries())
      await updateList(engine, id, { parent: areas[i % areas.length]! });
  if (process.env.BOARD) await updateList(engine, list, { layout: 'board' });
  /** Each list's sections, by list */
  const sections = new Map<string, string[]>();
  for (const id of all) {
    const own: string[] = [];
    let sectionOrder: string | null = null;
    for (let i = 0; i < Number(process.env.SECTIONS ?? 0); i++) {
      sectionOrder = orderBetween(sectionOrder, null);
      own.push(await createSection(engine, id, { name: `Section ${i + 1}`, order: sectionOrder }));
    }
    sections.set(id, own);
  }
  const t1 = performance.now();
  let order: string | null = null;
  const today = new Date();
  const first = Number(process.env.FIRST ?? 0);
  // (Counted apart: every second task in the first list would leave every second list empty.)
  const others = first && all.length > 1 ? all.slice(1) : all;
  let other = 0;
  const notes = Number(process.env.NOTES ?? 0);
  const open: string[] = [];
  /** How many tasks each list has: its sections and long notes go by that, so that each gets its share */
  const filled = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    order = orderBetween(order, null);
    const r = rand();
    const due =
      r < 0.25
        ? {
            date: new Date(today.getTime() + Math.floor((rand() - 0.3) * 60) * 86_400_000)
              .toISOString()
              .slice(0, 10),
            time: r < 0.08 ? '09:30' : null,
          }
        : null;
    // Every 1/FIRST-th task in the first list, the rest round the others.
    const inFirst = Math.floor((i + 1) * first) > Math.floor(i * first);
    const into = inFirst ? list : others[other++ % others.length]!;
    const own = sections.get(into) ?? [];
    const nth = filled.get(into) ?? 0;
    filled.set(into, nth + 1);
    const task = {
      title: sentence(),
      order,
      section: own.length ? own[nth % own.length]! : null,
      body:
        notes && nth % Math.round(1 / notes) === 0
          ? longNotes()
          : rand() < 0.3
            ? `${sentence()}. ${sentence()}. ${sentence()}.`
            : '',
      start: due,
      tags: rand() < 0.2 ? [pick(['work', 'home', 'errand', 'later'])] : [],
      priority: rand() < 0.1 ? 3 : 0,
      completedAt:
        rand() < Number(process.env.DONE ?? 0.33)
          ? new Date(
              Date.now() - Math.floor(rand() * Number(process.env.DONE_DAYS ?? 90) * 86_400_000),
            ).toISOString()
          : null,
    };
    const id = await createItem(engine, into, task);
    if (!task.completedAt) open.push(id);
    if ((i + 1) % 10_000 === 0) console.log(`  ${i + 1} written`);
  }
  const routines = Number(process.env.ROUTINES ?? 0);
  const checkins = Number(process.env.CHECKINS ?? 0);
  let habitOrder: string | null = null;
  for (let i = 0; i < routines; i++) {
    habitOrder = orderBetween(habitOrder, null);
    const each = Math.ceil(checkins / routines);
    const id = await createHabit(engine, {
      name: sentence().split(' ').slice(0, 3).join(' '),
      startDate: dayAgo(each * 2),
      order: habitOrder,
    });
    // Every other day or so, as people keep them.
    for (let n = 0; n < each; n++)
      await setCheckin(engine, id, dayAgo(n * 2 + (i % 2)), { count: 1 });
  }
  console.log(`wrote ${count} tasks locally in ${Math.round(performance.now() - t1)} ms`);
  const t2 = performance.now();
  await engine.sync();
  console.log(`pushed in ${Math.round(performance.now() - t2)} ms`);
  const files = Math.min(Number(process.env.FILES ?? 0), open.length);
  if (files) {
    const path = process.env.FILE;
    if (!path) throw new Error('FILES needs FILE, the file to attach');
    const file = { name: basename(path), type: 'image/png', data: readFileSync(path) };
    const t3 = performance.now();
    for (let i = 0; i < files; i++)
      await addAttachment(engine, open[Math.floor((i * open.length) / files)]!, file);
    await engine.sync();
    console.log(`attached ${files} files in ${Math.round(performance.now() - t3)} ms`);
  }
});
console.log(`total ${Math.round(performance.now() - t0)} ms`);
