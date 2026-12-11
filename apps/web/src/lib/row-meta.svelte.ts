import type { Task } from './tasks.js';

/** Which of a row's details was clicked: what its menu edits */
export type RowMetaPart = 'start' | 'deadline' | 'tags' | 'assignee' | 'list';

export interface OpenRowMeta {
  task: Task;
  part: RowMetaPart;
  /** The detail it opens at */
  at: HTMLElement;
}

/**
 * The menu a click on a row's detail opens on desktop (V0Tfz1RQ): its date, tags, assignee or
 * list, each with its own editor (RowMetaMenu.svelte, one in MainApp for every row, like the
 * right-click menu).
 */
export const rowMeta = $state<{ current: OpenRowMeta | null }>({ current: null });
