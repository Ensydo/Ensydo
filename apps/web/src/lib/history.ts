import {
  HistoryIndex,
  type Due,
  type HistoryEvent,
  type HistoryKind,
  type LocalRecord,
  type RepeatRule,
} from '@ensydo/kernel';
import { dueLabel, repeatLabel } from './dates';
import { getLocale, m } from './i18n';
import { plainTitle } from './links';
import { priority } from './priority';

/** The local records as LocalData has them, with what each read changed */
export interface HistorySource {
  readonly records: LocalRecord[];
  readonly version: number;
  changesSince(version: number): { changed: LocalRecord[]; removed: string[] }[] | null;
}

/**
 * The activity history as the web shows it (core's history.ts), built once something shows it
 * and then kept up to date read by read: a change works out only the records it changed
 * (BEzRHnfq), not every record with its history.
 */
let cache: { source: HistorySource; key: string; version: number; index: HistoryIndex } | null =
  null;

/** The history's index now. `shared`: the lists others are in. */
export function historyIndex(source: HistorySource, me: string, shared: string[]): HistoryIndex {
  // (Read first: what has the callers' $derived work it out again when the records change.)
  const records = source.records;
  const key = `${me}|${shared.join(',')}`;
  if (cache?.source === source && cache.key === key) {
    const changes = cache.version === source.version ? [] : source.changesSince(cache.version);
    if (changes) {
      for (const c of changes) cache.index.update(c.changed, c.removed);
      cache.version = source.version;
      return cache.index;
    }
  }
  const set = new Set(shared);
  const index = new HistoryIndex({ me, shared: (id) => set.has(id) }).reset(records);
  cache = { source, key, version: source.version, index };
  return index;
}

/** Every event, newest first. `shared`: the lists others are in. */
export function allEvents(source: HistorySource, me: string, shared: string[]): HistoryEvent[] {
  return historyIndex(source, me, shared).events;
}

/** The kinds the timeline can be filtered by; "edited" takes in renaming, dates and the rest */
/**
 * The tasks these events are about that aren't in the view: those completed before the cold
 * cutoff (data.svelte.ts), which a timeline still names and opens (`LocalData.include` reads
 * them, by ID). Each asked for once (`asked`): one deleted for good stays missing.
 */
export function tasksToRead(
  events: readonly HistoryEvent[],
  has: (id: string) => boolean,
  asked: Set<string>,
): string[] {
  const out: string[] = [];
  for (const e of events)
    if (e.on !== 'list' && !has(e.item) && !asked.has(e.item)) {
      asked.add(e.item);
      out.push(e.item);
    }
  return out;
}

export const FILTER_KINDS = [
  'created',
  'completed',
  'edited',
  'assigned',
  'moved',
  'deleted',
  'comment',
] as const;
export type FilterKind = (typeof FILTER_KINDS)[number];

export const kindLabel = (k: FilterKind): string =>
  ({
    created: m.history_kind_created,
    completed: m.history_kind_completed,
    edited: m.history_kind_edited,
    assigned: m.history_kind_assigned,
    moved: m.history_kind_moved,
    deleted: m.history_kind_deleted,
    comment: m.history_kind_comment,
  })[k]();

/** The filter an event falls under */
export function filterKind(kind: HistoryKind): FilterKind {
  if (kind === 'reopened' || kind === 'cancelled') return 'completed';
  if (kind === 'restored') return 'deleted';
  if (kind === 'archived' || kind === 'unarchived') return 'edited';
  return kind;
}

export interface Describe {
  /** A list's name, or null when this user can't see it */
  listName: (id: string) => string | null;
  /** A person's name for "assigned to" (null: this user) */
  personName: (id: string) => string | null;
  /** A section's name, or null when it's gone (optional: then a section move only says it moved) */
  sectionName?: (id: string) => string | null;
  /** Whether a list is an area (optional: then it reads as a list) */
  isArea?: (id: string) => boolean;
  me: string | undefined;
}

/**
 * Leaves out areas being made: the app makes "Personal" itself, and a new area shows in the
 * sidebar anyway (what happens to an area later stays, as an area's).
 */
export const withoutAreasMade = (events: HistoryEvent[], isArea: (id: string) => boolean) =>
  events.filter((e) => !(e.on === 'list' && e.kind === 'created' && isArea(e.item)));

const quote = (s: string) => (getLocale() === 'de' ? `„${s}“` : `“${s}”`);
const dueText = (v: unknown) => (v ? dueLabel(v as Due) : m.history_none());

/** What an event says: its line, and the values changed (or null). */
export function describe(e: HistoryEvent, d: Describe): { action: string; detail: string | null } {
  const list = (id: string | undefined) => (id && d.listName(id)) || m.history_another_list();
  if (e.on === 'list') return listAction(e, !!d.isArea?.(e.item));
  switch (e.kind) {
    case 'created':
      return { action: m.history_created(), detail: null };
    case 'completed':
      return { action: m.history_completed(), detail: null };
    case 'cancelled':
      return { action: m.history_cancelled(), detail: null };
    case 'reopened':
      return { action: m.history_reopened(), detail: null };
    case 'deleted':
      return { action: m.history_deleted(), detail: null };
    case 'restored':
      return { action: m.history_restored(), detail: null };
    case 'archived':
    case 'unarchived':
      return listAction(e, false);
    case 'moved':
      return {
        action: e.to
          ? m.history_moved_to({ list: list(e.to) })
          : m.history_moved_from({ list: list(e.from) }),
        detail: null,
      };
    case 'comment':
      return { action: m.history_commented(), detail: null };
    case 'assigned': {
      const to = typeof e.new === 'string' ? e.new : null;
      if (!to) return { action: m.history_unassigned(), detail: null };
      if (to === d.me) return { action: m.history_assigned_you(), detail: null };
      return {
        action: m.history_assigned({ name: d.personName(to) || m.comment_someone() }),
        detail: null,
      };
    }
    case 'edited':
      return edited(e, d);
  }
}

/** What happened to a list itself (`area`: an area) */
function listAction(e: HistoryEvent, area: boolean): { action: string; detail: string | null } {
  switch (e.kind) {
    case 'created':
      return { action: area ? m.history_area_created() : m.history_list_created(), detail: null };
    case 'deleted':
      return { action: area ? m.history_area_deleted() : m.history_list_deleted(), detail: null };
    case 'restored':
      return { action: area ? m.history_area_restored() : m.history_list_restored(), detail: null };
    case 'archived':
      return { action: area ? m.history_area_archived() : m.history_list_archived(), detail: null };
    case 'unarchived':
      return {
        action: area ? m.history_area_unarchived() : m.history_list_unarchived(),
        detail: null,
      };
    case 'edited':
      if (e.field === 'name')
        return {
          action: area ? m.history_area_renamed() : m.history_list_renamed(),
          detail:
            'new' in e ? `${quote(String(e.old ?? ''))} → ${quote(String(e.new ?? ''))}` : null,
        };
      return { action: m.history_changed(), detail: null };
    default:
      return { action: m.history_changed(), detail: null };
  }
}

function edited(e: HistoryEvent, d: Describe): { action: string; detail: string | null } {
  const has = 'new' in e;
  const change = (show: (v: unknown) => string) => (has ? `${show(e.old)} → ${show(e.new)}` : null);
  switch (e.field) {
    case 'title':
      return {
        action: m.history_renamed(),
        detail: change((v) => quote(plainTitle(String(v ?? '')) || m.untitled())),
      };
    case 'body':
      return { action: m.history_set_body(), detail: null };
    // `due`: the start date's old name, in older history
    case 'start':
    case 'due':
      return { action: m.history_set_due(), detail: change(dueText) };
    case 'deadline':
      return { action: m.history_set_deadline(), detail: change(dueText) };
    case 'priority':
      return {
        action: m.history_set_priority(),
        detail: change((v) => priority(Number(v ?? 0)).label()),
      };
    case 'tags': {
      if (!has) return { action: m.history_set_tags(), detail: null };
      const before = new Set((e.old as string[] | null) ?? []);
      const after = new Set((e.new as string[] | null) ?? []);
      const added = [...after].filter((t) => !before.has(t)).map((t) => `+#${t}`);
      const removed = [...before].filter((t) => !after.has(t)).map((t) => `−#${t}`);
      return { action: m.history_set_tags(), detail: [...added, ...removed].join(' ') || null };
    }
    case 'repeat':
      return {
        action: m.history_set_repeat(),
        detail: has && e.new ? safeRepeat(e.new) : has ? m.history_none() : null,
      };
    case 'section': {
      // From one section to another (CCSkDpWw): "Moved from “Doing” → “Review”"
      const name = d.sectionName;
      if (!has || !name) return { action: m.history_set_section(), detail: null };
      const show = (v: unknown) => {
        if (typeof v !== 'string' || !v) return m.no_section();
        const n = name(v);
        return n === null ? m.history_section_gone() : quote(n || m.untitled());
      };
      return {
        action: m.history_section_moved({ from: show(e.old), to: show(e.new) }),
        detail: null,
      };
    }
    case 'parent':
      return { action: m.history_set_parent(), detail: null };
    case 'kind':
      return { action: e.new === 'note' ? m.history_to_note() : m.history_to_task(), detail: null };
    case 'someday':
      return { action: e.new ? m.history_to_someday() : m.history_from_someday(), detail: null };
    case 'checklist':
      return { action: m.history_set_checklist(), detail: null };
    case 'attachments':
      return { action: m.history_set_attachments(), detail: null };
    default:
      return { action: m.history_changed(), detail: null };
  }
}

function safeRepeat(v: unknown): string | null {
  try {
    return repeatLabel(v as RepeatRule);
  } catch {
    return null;
  }
}

/** Local day ("YYYY-MM-DD") of an event, for grouping by day */
export function dayOf(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** At most this long between two of one person's changes that share a line (ms; activity-feed.ts) */
export const RUN_GAP = 60 * 60_000;

/**
 * A run in one line, oldest first ("Renamed, moved to Review, commented"); the same action
 * twice or more says how often ("Description edited ×3").
 */
export function runSummary(actions: string[]): string {
  const counts = new Map<string, number>();
  for (const a of actions) counts.set(a, (counts.get(a) ?? 0) + 1);
  // English lowercases all but the first; German keeps its capitals (nouns).
  const lower = getLocale() === 'en';
  return [...counts]
    .map(([a, n], i) => {
      const s = i > 0 && lower ? a.charAt(0).toLowerCase() + a.slice(1) : a;
      return n > 1 ? `${s} ×${n}` : s;
    })
    .join(', ');
}
