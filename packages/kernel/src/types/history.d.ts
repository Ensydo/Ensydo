import { HISTORY_HOLD_MS, HISTORY_MAX_ENTRIES } from '../data/history';
export { HISTORY_HOLD_MS, HISTORY_MAX_ENTRIES };
import type { LogEntry, LogPayload, Payload, Via } from './schema';
import type { LocalRecord } from './sync/storage';
/**
 * The history entries of one local write of an item record (before: undefined when new). Moves
 * come out as "created" with `formerIds`; the engine turns them into moved/movedOut.
 */
export declare function itemEntries(
  id: string,
  before: Payload | null | undefined,
  after: Payload,
  at: number,
): LogEntry[];
/** The history entries of one local write of a list record (before: undefined when new). */
export declare function listEntries(
  id: string,
  before: Payload | null | undefined,
  after: Payload,
  at: number,
): LogEntry[];
/** The entries marked as coming through `via` (SyncEngineOptions.via); as they are without one. */
export declare const withVia: (entries: LogEntry[], via: Via | undefined) => LogEntry[];
/**
 * Turns entries that cancel out or repeat into fewer: what a chunk keeps. Only entries that came
 * the same way (`via`) fold together, so an AI app's change never hides inside the person's own
 * (a chunk is one engine's, and `via` is set per engine, so today they never meet; per entry so
 * it stays right if chunks are ever shared).
 */
export declare function appendEntries(entries: LogEntry[], add: LogEntry[]): LogEntry[];
/** Whether a chunk not pushed yet should go with the next push. */
export declare function chunkRipe(p: LogPayload, now: number, holdMs?: number): boolean;
/** Whether a chunk can take more entries (else a new one is started). */
export declare function chunkOpen(p: LogPayload): boolean;
export type HistoryKind =
  | 'created'
  | 'completed'
  | 'cancelled'
  | 'reopened'
  | 'deleted'
  | 'restored'
  | 'archived'
  | 'unarchived'
  | 'moved'
  | 'edited'
  | 'assigned'
  | 'comment';
/** One thing that happened, as the timeline shows it */
export interface HistoryEvent {
  /** Unique and stable, for keyed lists */
  key: string;
  /** Epoch ms */
  at: number;
  /** The user who did it; null when that isn't known (older tasks in shared lists) */
  by: string | null;
  /** The list it happened in */
  list: string;
  /** The task's ID now (a moved task's newest ID), or the list's for `on: 'list'` */
  item: string;
  /** Set when it happened to the list itself, not to a task in it */
  on?: 'list';
  kind: HistoryKind;
  /** edited: which field; with `old` and `new` when they were kept */
  field?: string;
  old?: unknown;
  new?: unknown;
  /** The title (a list's name) back then, if the entry kept it (deleted and moved tasks) */
  title?: string;
  /** moved: the list it came from, or went to */
  from?: string;
  to?: string;
  /** comment: the comment's ID */
  comment?: string;
  /** What it came through, when not the person's own hand (Via: 'mcp', an AI app) */
  via?: string;
}
export interface HistoryOptions {
  /** This user's ID: who did what happened in lists nobody else is in */
  me: string;
  /** Whether a list is shared (then older changes without an author are nobody's) */
  shared: (listId: string) => boolean;
}
/**
 * Everything that happened, newest first: the log chunks, the comments, and what tasks say about
 * themselves where no chunk tells it (from before history was kept).
 */
export declare function historyEvents(
  records: Iterable<LocalRecord>,
  opts: HistoryOptions,
): HistoryEvent[];
/**
 * `historyEvents`, kept up to date change by change (BEzRHnfq): a change works out again only the
 * records that changed (and the tasks whose own events a changed chunk now tells, or no longer
 * does), not every record with its history. `events` and each task's `of(id)` stay the same
 * arrays until something in them changes.
 */
export declare class HistoryIndex {
  #private;
  /** Records whose events were worked out, all told (for tests and benches) */
  built: number;
  constructor(opts: HistoryOptions);
  /** Every event, newest first */
  get events(): HistoryEvent[];
  /** A task's (or list's) events, newest first */
  of(item: string): HistoryEvent[];
  /** Starts over with these records */
  reset(records: Iterable<LocalRecord>): this;
  /** These records changed (or came), those went */
  update(changed: Iterable<LocalRecord>, removed?: Iterable<string>): this;
}
