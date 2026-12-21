import type { ListView, Task } from '@ensydo/kernel';
import type { ListLook, ListLooks } from './list-looks.js';

/**
 * Notebooks (1Gbh2nbZ): a list shown with the Notebook
 * preset holds only notes. List, Board and Notebook are views of the same content, picked in View
 * options and in New.
 */
export type Preset = 'list' | 'board' | 'notebook';

/** A notebook's view: no grouping, the last edited first (pinned ones above them anyway) */
// ('changed' ascending is newest first: arrange's sortTasks)
export const NOTEBOOK_VIEW: ListView = { group: 'none', sort: 'changed', dir: 'asc' };

/** Whether the list `id` is a notebook on this device (its look) */
export const isNotebook = (looks: ListLooks, id: string | null | undefined): boolean =>
  !!id && looks[id]?.notebook === true;

/** The preset a list shows with on this device: a notebook, else its layout */
export function presetOf(looks: ListLooks, list: { id: string; layout: 'list' | 'board' }): Preset {
  if (isNotebook(looks, list.id)) return 'notebook';
  return looks[list.id]?.layout ?? list.layout;
}

/**
 * The look a preset sets: its layout and its defaults. A notebook is a list sorted by last edit;
 * leaving it gives the list its own view back (the record's, or what was chosen before).
 */
export function presetLook(preset: Preset, was: ListLook | undefined): ListLook {
  if (preset === 'notebook') return { layout: 'list', notebook: true, view: NOTEBOOK_VIEW };
  return {
    layout: preset,
    notebook: false,
    ...(was?.notebook ? { view: undefined } : {}),
  };
}

/**
 * What an item moved into a list becomes: a task moved into a notebook turns into a note. Its dates stay in the record, so turning it back into a task restores them.
 */
export function intoNotebook(task: Pick<Task, 'kind'>, notebook: boolean): { kind: 'note' } | null {
  return notebook && task.kind !== 'note' ? { kind: 'note' } : null;
}
