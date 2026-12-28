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

/**
 * A list's look with the view type the user picked on any of their devices (6zRmgfRH, the
 * `listLayout` record) over this device's own: the type's layout and, where it changes the type,
 * its defaults (presetLook). Grouping, sorting and the rest stay this device's.
 */
export function withViewType(
  own: ListLook | undefined,
  synced: Preset | undefined,
): ListLook | undefined {
  if (!synced) return own;
  if (synced === 'notebook') return own?.notebook ? own : { ...own, ...presetLook(synced, own) };
  if (!own?.notebook && own?.layout === synced) return own;
  return { ...own, ...presetLook(synced, own) };
}

/**
 * `looks` as this device shows them: each list's synced view type (`view.listLayouts`) over
 * what was chosen here. Only the lists with one are touched.
 */
export function syncedLooks(looks: ListLooks, synced: ReadonlyMap<string, Preset>): ListLooks {
  if (!synced.size) return looks;
  const out = { ...looks };
  for (const [id, type] of synced) {
    const look = withViewType(looks[id], type);
    if (look) out[id] = look;
  }
  return out;
}

/** The saved view types with those just picked here, still being saved, over them (ViewTypePicks) */
export function withPicks(
  saved: ReadonlyMap<string, Preset>,
  picks: ReadonlyMap<string, { type: Preset }>,
): ReadonlyMap<string, Preset> {
  if (!picks.size) return saved;
  const out = new Map(saved);
  for (const [id, { type }] of picks) out.set(id, type);
  return out;
}

/**
 * The view types this device chose before they synced (`ensydo:list-looks`), to carry over once
 * (moveListLayouts): a notebook, else a layout chosen here. Smart views' looks (`view:…`) aren't
 * lists'.
 */
export function viewTypesToMove(looks: ListLooks): Record<string, Preset> {
  const out: Record<string, Preset> = {};
  for (const [id, look] of Object.entries(looks)) {
    if (id.startsWith('view:')) continue;
    const type = look.notebook ? 'notebook' : look.layout;
    if (type) out[id] = type;
  }
  return out;
}
