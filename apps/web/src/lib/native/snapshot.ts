import { compareDue, dueLabel, localDate, timeLabel } from '../dates';
import { getLocale, m } from '../i18n';
import { plainTitle, titleParts } from '../links';
import {
  areaGroups,
  DEFAULT_AREA,
  inboxIdOf,
  listLabels,
  SHARED_WITH_YOU,
  type AreaList,
  type SpaceInfo,
  type Due,
  type LocalRecord,
} from '@ensydo/kernel';

/**
 * What the browser extension's popup shows without opening the app (extension.ts). Plaintext
 * titles, kept in the extension's own storage in the browser's profile; it never leaves the
 * device.
 */
export interface Snapshot {
  v: 1;
  locale: string;
  /** Today's and overdue tasks (`occ`: the start date, which occurrence a tick is for). */
  today: {
    id: string;
    title: string;
    due: string;
    late: boolean;
    priority: number;
    occ: string;
  }[];
  /**
   * Open lists to save to, the Inbox first, then each area's lists in the sidebar's order;
   * never an area (it holds no tasks). `area`: the name of the area it's in, where the app shows
   * that (more than one area), so lists of the same name can be told apart ("Personal ›
   * Groceries").
   */
  lists: { id: string; name: string; inbox: boolean; area?: string }[];
  /**
   * Open tasks whose title links to a page, by its link, so the popup says a page is saved
   * already instead of saving it twice. Older stored snapshots may lack it.
   */
  links?: Record<string, string>;
}

const MAX_TODAY = 60;

export function buildSnapshot(
  records: LocalRecord[],
  {
    now = Date.now(),
    spaces = [],
  }: {
    now?: number;
    /** The last sync's lists (roles, members): which lists are the user's own, which shared */
    spaces?: SpaceInfo[];
  } = {},
): Snapshot {
  const closed = new Set<string>();
  const inboxId = inboxIdOf(records, spaces);
  const open: (AreaList & { sharedParent: string | null })[] = [];
  /** Where this user put each list (placements; of several, the largest record ID counts) */
  const placed = new Map<string, { id: string; parent: string | null }>();
  for (const r of records) {
    const p = r.payload;
    if (p?.type === 'placement') {
      const had = placed.get(p.fields.list);
      if (!had || r.id > had.id)
        placed.set(p.fields.list, { id: r.id, parent: p.fields.parent ?? null });
      continue;
    }
    if (p?.type !== 'list' || r.id !== r.spaceId) continue;
    const f = p.fields;
    // A list made for a routine is never offered as a list (its tasks: none)
    if (f.forRoutine) continue;
    if (f.deletedAt || f.archivedAt) {
      closed.add(r.id);
      continue;
    }
    open.push({
      id: r.id,
      name: r.id === inboxId ? m.list_inbox() : f.name,
      inbox: r.id === inboxId,
      order: f.order,
      parent: null,
      sharedParent: f.parent ?? null,
      kind: f.kind ?? 'list',
      archivedAt: null,
      deletedAt: null,
    });
  }
  // In its area as the app shows it (core's view): the shared parent, else the user's placement.
  const there = (id: string | null, self: string) =>
    !!id && id !== self && open.some((l) => l.id === id);
  for (const l of open) {
    const mine = placed.get(l.id)?.parent ?? null;
    l.parent = there(l.sharedParent, l.id) ? l.sharedParent : there(mine, l.id) ? mine : null;
  }
  const space = (id: string) => spaces.find((s) => s.id === id);
  const groups = areaGroups(
    open,
    (id) => (space(id)?.role ?? 'owner') === 'owner',
    (id) => (space(id)?.members ?? 1) > 1,
  );
  const labels = listLabels(groups);
  const areaName = (key: string | null | undefined) =>
    !key
      ? undefined
      : key === SHARED_WITH_YOU
        ? m.area_shared_with_you()
        : key === DEFAULT_AREA
          ? m.area_default()
          : key;
  const lists: Snapshot['lists'] = [
    ...open.filter((l) => l.inbox).map((l) => ({ id: l.id, name: l.name, inbox: true })),
    ...groups.flatMap((g) =>
      g.lists.map(({ list, name }) => {
        const area = areaName(labels.get(list.id)?.area);
        return { id: list.id, name, inbox: false, ...(area ? { area } : {}) };
      }),
    ),
  ];

  const linked: Record<string, string> = {};
  for (const r of records) {
    const p = r.payload;
    if (p?.type !== 'item' || closed.has(r.spaceId)) continue;
    const f = p.fields;
    if (f.completedAt || f.deletedAt) continue;
    const href = titleParts(f.title ?? '').find((t) => t.href)?.href;
    if (href) linked[href] = r.id;
  }

  const today = localDate(new Date(now));
  const rows: (Snapshot['today'][number] & { when: Due; order: string })[] = [];
  for (const r of records) {
    const p = r.payload;
    if (p?.type !== 'item' || closed.has(r.spaceId)) continue;
    const f = p.fields;
    if ((f.kind ?? 'task') !== 'task' || f.completedAt || f.deletedAt || f.someday) continue;
    // Whichever comes first of the start date and the deadline: today or before is Today's.
    const when = [f.start, f.deadline].filter((d): d is Due => !!d).sort(compareDue)[0];
    if (!when || when.date > today) continue;
    const late = when.date < today;
    rows.push({
      id: r.id,
      title: plainTitle(f.title ?? ''),
      due: late ? dueLabel(when, today) : when.time ? timeLabel(when.time) : '',
      late,
      priority: f.priority ?? 0,
      occ: f.start?.date ?? '',
      when,
      order: f.order ?? '',
    });
  }
  rows.sort(
    (a, b) => compareDue(a.when, b.when) || b.priority - a.priority || (a.order < b.order ? -1 : 1),
  );

  return {
    v: 1,
    locale: getLocale(),
    today: rows.slice(0, MAX_TODAY).map(({ when: _w, order: _o, ...row }) => row),
    lists,
    links: linked,
  };
}
