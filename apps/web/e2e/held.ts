import type { Page } from '@playwright/test';
import type { LocalRecord } from '@ensydo/kernel';
import { localRecords } from './helpers';

/** A task as the core holds it, in the words a person would use */
export interface HeldTask {
  title: string;
  /** Its list's name */
  list: string;
  section: string | null;
  /** The title of the task it's a subtask of */
  parent: string | null;
  /** A note, not a task to tick */
  note: boolean;
  done: boolean;
  notes: string;
  priority: number;
  /** The day it's for (YYYY-MM-DD) */
  day: string | null;
  /** Lines as `[x] text` or `[ ] text`, sorted */
  checklist: string[];
  /** Sorted */
  comments: string[];
  /** How many files move with it: its own, its comments', a deleted (restorable) comment's too */
  files: number;
}

export interface Held {
  /** Not the ones in the trash; sorted by title */
  tasks: HeldTask[];
  trash: string[];
  /** The lists' names, sorted */
  lists: string[];
  /** `list / section`, sorted */
  sections: string[];
  /** The areas' names, sorted */
  areas: string[];
}

type Fields = Record<string, unknown>;

/**
 * What the core holds, from its records: what's on the screen can be right while this is wrong,
 * and the other way round. Two tasks of the same title are both in it, so something doubled shows.
 */
export function heldIn(records: Pick<LocalRecord, 'id' | 'spaceId' | 'payload'>[]): Held {
  const of = (type: string) =>
    records.flatMap((r) =>
      r.payload?.type === type
        ? [
            {
              id: r.id,
              space: r.spaceId,
              fields: (r.payload as unknown as { fields: Fields }).fields,
            },
          ]
        : [],
    );
  const live = (r: { fields: Fields }) => !r.fields.deletedAt;
  const filesOf = (f: Fields) =>
    Object.values((f.attachments ?? {}) as Record<string, { fields?: Fields } | null>).filter(
      (a) => a && !a.fields?.deletedAt,
    ).length;
  // (An area is a list record too.)
  const all = of('list').filter(live);
  const lists = all.filter((r) => r.fields.kind !== 'area');
  const sections = of('section').filter(live);
  const items = of('item');
  const comments = of('comment').filter(live);
  const name = (space: string) =>
    (lists.find((l) => l.space === space)?.fields.name as string | undefined) ?? '(no list)';
  const tasks = items.filter(live).map(({ id, space, fields: f }): HeldTask => {
    // (Each line on its own `{ t, fields }`, merged by itself.)
    const lines = Object.values((f.checklist ?? {}) as Record<string, { fields: Fields }>);
    const section = sections.find((s) => s.id === f.section && s.space === space);
    const parent = items.find((i) => i.id === f.parent);
    return {
      title: f.title as string,
      list: name(space),
      section: section ? (section.fields.name as string) : null,
      parent: parent ? (parent.fields.title as string) : null,
      note: f.kind === 'note',
      done: !!f.completedAt,
      notes: ((f.body as string | undefined) ?? '').trim(),
      priority: (f.priority as number | undefined) ?? 0,
      day: (f.start as { date: string } | null | undefined)?.date ?? null,
      checklist: lines
        .filter((l) => !l.fields.deletedAt)
        .map((l) => `[${l.fields.done ? 'x' : ' '}] ${String(l.fields.text)}`)
        .sort(),
      comments: comments
        .filter((c) => c.fields.item === id)
        .map((c) => (c.fields.body as string).trim())
        .sort(),
      files: [f, ...of('comment').flatMap((c) => (c.fields.item === id ? [c.fields] : []))]
        .map(filesOf)
        .reduce((a, b) => a + b, 0),
    };
  });
  return {
    tasks: tasks.sort((a, b) => (a.title < b.title ? -1 : 1)),
    trash: items
      .filter((i) => !live(i))
      .map((i) => i.fields.title as string)
      .sort(),
    lists: lists.map((l) => l.fields.name as string).sort(),
    sections: sections.map((s) => `${name(s.space)} / ${s.fields.name as string}`).sort(),
    areas: all
      .filter((r) => r.fields.kind === 'area')
      .map((r) => r.fields.name as string)
      .sort(),
  };
}

/** What the core holds on `page`'s device */
export const held = async (page: Page) => heldIn(await localRecords(page));

/** Where the core puts the open tasks among their list's, by title: only those with a place of their own */
export const placesOn = async (page: Page) =>
  new Map(
    (await localRecords(page)).flatMap((r) => {
      if (r.payload?.type !== 'item') return [];
      const f = (r.payload as unknown as { fields: Fields }).fields;
      if (f.deletedAt || f.completedAt || f.parent || f.pinnedAt) return [];
      const among = `${r.spaceId} ${(f.section as string | null | undefined) ?? ''}`;
      return [[f.title as string, { among, order: f.order as string }] as const];
    }),
  );
