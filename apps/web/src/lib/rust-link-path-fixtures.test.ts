import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { LinkIndex, linkCode, shortId } from '@ensydo/kernel';
import { parsePath } from './routes';

/**
 * Vectors for the Rust core's links (`crates/ensydo-core/src/screens/link.rs`,
 * `tests/screens_link.rs`): the web's real `parsePath` on every path shape, over a few lists,
 * tasks (one moved) and a saved filter. `/history` is left out: it's the tab this device showed
 * last, the shell's to pick.
 *
 * After changing it: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-link-path` in `apps/web`, then
 * `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/link-paths.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const inbox = '00000000-0000-4000-8000-0000000000aa';
const list = '6d025c95-96c4-4679-847a-13b7daf514cb';
const t1 = '948e89d0-aee6-49b8-81aa-401967918d78';
const t2 = '1f0c2a4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b';
const filter = '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d';
const old = '2b3c4d5e-6f70-4182-93a4-b5c6d7e8f901';
/** In the trash, with a task */
const gone = '3c4d5e6f-7081-4293-a4b5-c6d7e8f90a1b';
const t3 = '4d5e6f70-8192-43a4-b5c6-d7e8f90a1b2c';
const tasks = [
  { id: t1, listId: list, formerIds: [old] },
  { id: t2, listId: inbox, formerIds: [] },
  { id: t3, listId: gone, formerIds: [] },
];

const l = linkCode(list);
const t = linkCode(t1);
const f = linkCode(filter);
const PATHS = [
  '/',
  '/today',
  '/today/',
  '/upcoming',
  '/anytime',
  '/someday',
  '/routines',
  '/habits',
  '/calendar',
  '/assigned',
  '/notes',
  '/updates',
  '/reminders',
  '/activity',
  '/drafts',
  '/completed',
  '/wontdo',
  '/week',
  '/archive',
  '/trash',
  `/l/${l}`,
  `/l/${linkCode(inbox)}`,
  `/l/${shortId(list)}`,
  `/l/${list}`,
  `/l/${l}/b`,
  `/f/${f}`,
  '/tag/Work%20stuff',
  '/tag/a%2Fb',
  `/t/${t}`,
  `/t/${linkCode(t2)}`,
  `/t/${linkCode(old)}`,
  `/t/${shortId(t1)}`,
  `/t/${linkCode(t3)}`,
  `/today/t/${linkCode(t3)}`,
  `/upcoming/t/${t}`,
  `/l/${linkCode(inbox)}/t/${t}`,
  `/f/${f}/t/${t}`,
  `/tag/a%2Fb/t/${t}`,
  '/t/AAAAAAAA',
  '/today/t/AAAAAAAA',
  '/l/AAAAAAAA',
  '/f/AAAAAAAA',
  `/l/AAAAAAAA/t/${t}`,
  '/settings',
  '/settings/appearance',
  '/settings/a/b',
  `/settings/t/${t}`,
  '/nope',
  '/search',
  '/join',
  `/list/${list}/task/${t1}`,
];

describe('link paths for the Rust core', () => {
  it('match the fixture', () => {
    const links = new LinkIndex(
      tasks,
      [{ id: inbox }, { id: list }, { id: gone }],
      [{ id: filter }],
    );
    const now = {
      inbox,
      lists: [inbox, list, gone],
      deleted: [gone],
      tasks,
      filters: [filter],
      paths: PATHS.map((path) => ({ path, place: parsePath(path, links, (id) => id === gone) })),
    };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
