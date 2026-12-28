import { beforeEach, expect, test, vi } from 'vitest';

const core = vi.hoisted(() => ({
  inviteToList: vi.fn(),
  leaveList: vi.fn(),
  makeOwner: vi.fn(),
  removeFromList: vi.fn(),
  setRole: vi.fn(),
  stillInLists: vi.fn(),
  sublistsDeep: vi.fn(),
}));
vi.mock('@ensydo/kernel', () => core);
vi.mock('./api', () => ({ sharing: {} }));
vi.mock('./app.svelte', () => ({ app: { engine: {}, me: { id: 'me' }, changed: vi.fn() } }));
vi.mock('./i18n', () => ({ m: {} }));

import {
  inviteToList,
  leaveList,
  makeOwner,
  removeFromList,
  setRole,
  stillInLists,
} from './nesting';
import type { List, View } from './tasks';

const list = (id: string) => ({ id, name: `The ${id}` }) as List;
const view = {
  lists: [list('area'), list('active')],
  archivedLists: [list('archived')],
  trashedLists: [list('trashed')],
} as unknown as View;
/** The lists a flow was given. */
const given = (flow: ReturnType<typeof vi.fn>) =>
  (flow.mock.calls[0]![1] as List[]).map((l) => l.id);
const every = ['area', 'active', 'archived', 'trashed'];

beforeEach(() => vi.clearAllMocks());

test('the flows about people walk every list, those put away too', async () => {
  await removeFromList(view, list('area'), 'bob');
  await setRole(view, list('area'), 'bob', 'viewer');
  await makeOwner(view, list('area'), 'bob');
  await leaveList(view, list('area'));
  for (const flow of [core.removeFromList, core.setRole, core.makeOwner, core.leaveList])
    expect(given(flow)).toEqual(every);
});

test('sharing along takes the active lists only', async () => {
  await inviteToList(view, list('area'), {} as Parameters<typeof inviteToList>[2]);
  expect(given(core.inviteToList)).toEqual(['area', 'active']);
});

test('the lists someone is still in come with their names, those put away too', async () => {
  const owner = { id: 'cy', email: 'cy@example.org' };
  core.stillInLists.mockResolvedValue([{ list: 'archived', owner }]);
  expect(await stillInLists(view, list('area'), 'bob')).toEqual([{ name: 'The archived', owner }]);
  expect(given(core.stillInLists)).toEqual(every);
});
