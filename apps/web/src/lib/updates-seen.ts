import { parseHlc, type HistoryEvent, type LocalRecord } from '@ensydo/kernel';

/**
 * For you's New and Earlier (ahGdoORs): whether others' events in
 * the timeline were looked at in For you on some device (looked marks, PBzt9wJM: not the seen
 * marks, which any use of the app moves, so news was seen before For you ever showed it). Marks
 * are sync positions per space, but a timeline event only knows its record, and a record's seq
 * moves with its newest change: an older event in a task changed since would look new again. So
 * an event counts as seen when its record is at or before the space's mark, or when it happened
 * before that mark was set (an event from a device that was offline a long time may then count
 * as seen; it's still listed).
 */
export interface SeenSnapshot {
  /** Up to which seq each space was seen */
  marks: ReadonlyMap<string, number>;
  /** When each space's mark was last moved (ms) */
  times: ReadonlyMap<string, number>;
  /** Records by ID, for the events' seqs */
  byId: ReadonlyMap<string, LocalRecord>;
}

/** The looked state now, taken once when For you opens so rows don't move while it's read. */
export function seenSnapshot(
  records: readonly LocalRecord[],
  marks: ReadonlyMap<string, number>,
): SeenSnapshot {
  const times = new Map<string, number>();
  const byId = new Map<string, LocalRecord>();
  for (const r of records) {
    byId.set(r.id, r);
    const p = r.payload;
    if (p?.type !== 'looked') continue;
    const stamp = p.ts?.seq ?? p.t;
    const wall = parseHlc(stamp).wall;
    if (wall > (times.get(p.fields.space) ?? 0)) times.set(p.fields.space, wall);
  }
  return { marks: new Map(marks), times, byId };
}

export function eventSeen(e: HistoryEvent, s: SeenSnapshot): boolean {
  const r = s.byId.get(e.comment ?? e.item);
  const space = r?.spaceId ?? e.list;
  if (r && r.seq > 0 && r.seq <= (s.marks.get(space) ?? 0)) return true;
  return e.at <= (s.times.get(space) ?? 0);
}

/** The space an event's record is in */
const spaceOf = (e: HistoryEvent, byId: ReadonlyMap<string, LocalRecord>) =>
  byId.get(e.comment ?? e.item)?.spaceId ?? e.list;

/**
 * The looked marks that cover what For you shows as New: where this device has synced (`at`),
 * for the spaces of those events. Nothing for other spaces, so a look writes (and syncs) only
 * marks that cover something.
 */
export function lookedMarks(
  fresh: readonly HistoryEvent[],
  byId: ReadonlyMap<string, LocalRecord>,
  at: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of fresh) {
    const space = spaceOf(e, byId);
    if (at[space]) out[space] = at[space];
  }
  return out;
}

/** How long For you is in view before what it shows as New counts as looked at */
export const LOOK_MS = 3000;

/**
 * When For you's New counts as looked at (PBzt9wJM): once it has been in view LOOK_MS, or when it's left (another tab or page, the app
 * hidden), whichever comes first. Rows don't move meanwhile: the page keeps the state it took
 * when it opened. After the delay only leaving looks again (news that came in while it showed),
 * so a screen left on For you while nobody is there doesn't take new news as seen.
 */
export class Look {
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** In view now, since the last look or since it showed */
  #showing = false;

  constructor(
    private readonly look: () => void,
    private readonly delay = LOOK_MS,
  ) {}

  /** For you is in view (opened, or the app came back to it). */
  show = () => {
    if (this.#showing) return;
    this.#showing = true;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.look();
    }, this.delay);
  };

  /** For you went out of view (left, or the app hidden): what it showed is looked at. */
  hide = () => {
    if (!this.#showing) return;
    this.#showing = false;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.look();
  };
}
