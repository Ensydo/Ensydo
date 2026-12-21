import { SUBTASK_SECTIONS_SINCE } from '../../data/repo/subtask-sections';
export { SUBTASK_SECTIONS_SINCE };
import type { SyncEngine } from '../sync/engine';
import type { LocalRecord } from '../sync/storage';
/**
 * Gives open subtasks of open tasks their parent's section where it differs and their own was
 * set before SUBTASK_SECTIONS_SINCE (with the ones that were with them: what's under a subtask
 * moved along goes along, as a move does: items.ts `withSubtasksAlong`). Only in lists this user
 * may write. Returns how many it changed.
 */
export declare function alignSubtaskSections(
  engine: SyncEngine,
  records?: readonly LocalRecord[],
): Promise<number>;
