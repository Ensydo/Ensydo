// The ported functions the tests call that no entry point exports (their modules' internals).
import { port } from '#runtime';
import type * as $match from '../src/types/match';
import type * as $picks from '../src/types/picks';
import type * as $rekey from '../src/types/rekey';
import type * as $repo_moved from '../src/types/repo/moved';
import type * as $repo_write from '../src/types/repo/write';
import type * as $task_tree from '../src/types/task-tree';

export const countHits: typeof $match.countHits = port('match.ts', 'countHits');
export const fold: typeof $match.fold = port('match.ts', 'fold');
export const foldUmlauts: typeof $match.foldUmlauts = port('match.ts', 'foldUmlauts');
export const folded: typeof $match.folded = port('match.ts', 'folded');
export const hasAll: typeof $match.hasAll = port('match.ts', 'hasAll');
export const oneEdit: typeof $match.oneEdit = port('match.ts', 'oneEdit');
export const queryWords: typeof $match.queryWords = port('match.ts', 'queryWords');
export const ranges: typeof $match.ranges = port('match.ts', 'ranges');
export const withTypos: typeof $match.withTypos = port('match.ts', 'withTypos');
export const Picks: typeof $picks.Picks = port('picks.ts', 'Picks');
export const canonicalId: typeof $rekey.canonicalId = port('rekey.ts', 'canonicalId');
export const mayNeedRekey: typeof $rekey.mayNeedRekey = port('rekey.ts', 'mayNeedRekey');
export const mergeIntoMoved: typeof $repo_moved.mergeIntoMoved = port(
  'repo/moved.ts',
  'mergeIntoMoved',
);
export const movedIds: typeof $repo_moved.movedIds = port('repo/moved.ts', 'movedIds');
export const withChanges: typeof $repo_write.withChanges = port('repo/write.ts', 'withChanges');
export const shownParent: typeof $task_tree.shownParent = port('task-tree.ts', 'shownParent');
export const subtasksOf: typeof $task_tree.subtasksOf = port('task-tree.ts', 'subtasksOf');
export const validParent: typeof $task_tree.validParent = port('task-tree.ts', 'validParent');
