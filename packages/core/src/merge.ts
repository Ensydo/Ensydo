import { diff3Merge } from 'node-diff3';
import { canonicalJson } from './canonical';
import type { FieldPayload, ItemPayload, Payload, Stamped } from './schema';

type Strategy = 'lww' | 'entries' | 'text' | 'max';

/**
 * Merge strategy per field. Mostly last-write-wins; `entries` merges entry by entry (checklist
 * lines, attachments, check-ins), `text` line by line (an item's body), `max` keeps the larger
 * number (a mark that only moves forward, whichever device wrote last).
 */
export const MERGE_STRATEGIES: Record<FieldPayload['type'], Record<string, Strategy>> = {
  list: {
    name: 'lww',
    inbox: 'lww',
    order: 'lww',
    deletedAt: 'lww',
    color: 'lww',
    icon: 'lww',
    tint: 'lww',
    layout: 'lww',
    archivedAt: 'lww',
    parent: 'lww',
    kind: 'lww',
    view: 'lww',
    description: 'text',
  },
  item: {
    kind: 'lww',
    title: 'lww',
    body: 'text',
    completedAt: 'lww',
    order: 'lww',
    deletedAt: 'lww',
    start: 'lww',
    due: 'lww',
    reminders: 'lww',
    snoozedUntil: 'lww',
    repeat: 'lww',
    repeatEnd: 'lww',
    priority: 'lww',
    tags: 'lww',
    section: 'lww',
    parent: 'lww',
    checklistMode: 'lww',
    checklist: 'entries',
    pinnedAt: 'lww',
    assignee: 'lww',
    attachments: 'entries',
    formerIds: 'lww',
    duration: 'lww',
    evening: 'lww',
    createdBy: 'lww',
    assignedBy: 'lww',
    completedBy: 'lww',
    occurrence: 'lww',
  },
  section: { name: 'lww', order: 'lww', deletedAt: 'lww' },
  settings: {
    accent: 'lww',
    tagColors: 'lww',
    timeFormat: 'lww',
    dateFormat: 'lww',
    weekStart: 'lww',
    showCounts: 'lww',
    showProgress: 'lww',
    swipeRight: 'lww',
    swipeLeft: 'lww',
    showDone: 'lww',
    doneSection: 'lww',
    notifyAssigned: 'lww',
    notifyComments: 'lww',
    notifyCompleted: 'lww',
    notifyAll: 'lww',
    notifyOwnDevices: 'lww',
    linkTitles: 'lww',
    defaultReminder: 'lww',
    ownAvatar: 'lww',
    providerAvatar: 'lww',
    detailActions: 'lww',
    tips: 'lww',
    tipsSeen: 'lww',
    showcases: 'lww',
    started: 'lww',
    calendarHidden: 'lww',
    planHours: 'lww',
    habitsHidden: 'lww',
    lightBackground: 'lww',
    darkBackground: 'lww',
  },
  contact: {
    userId: 'lww',
    email: 'lww',
    publicKey: 'lww',
    kemPublicKey: 'lww',
    verified: 'lww',
    profile: 'lww',
    keyEpoch: 'lww',
    profileApart: 'lww',
  },
  profile: {
    name: 'lww',
    initials: 'lww',
    color: 'lww',
    avatar: 'lww',
    nameFromOidc: 'lww',
    avatarFromOidc: 'lww',
    avatarHash: 'lww',
  },
  placement: { list: 'lww', parent: 'lww' },
  owner: { list: 'lww', user: 'lww', next: 'lww', prior: 'lww' },
  invited: { list: 'lww', email: 'lww', at: 'lww', done: 'lww' },
  expected: { list: 'lww', from: 'lww', publicKey: 'lww', at: 'lww', done: 'lww' },
  viewLink: {
    list: 'lww',
    link: 'lww',
    token: 'lww',
    secret: 'lww',
    expiresAt: 'lww',
    off: 'lww',
    rekeyed: 'lww',
  },
  member: {
    user: 'lww',
    publicKey: 'lww',
    removed: 'lww',
    keyVersion: 'max',
    keyEpoch: 'lww',
  },
  agent: { agentId: 'lww', name: 'lww', key: 'lww', deletedAt: 'lww' },
  comment: {
    item: 'lww',
    body: 'lww',
    author: 'lww',
    createdAt: 'lww',
    editedAt: 'lww',
    deletedAt: 'lww',
    attachments: 'entries',
  },
  read: { item: 'lww', at: 'lww' },
  follow: { item: 'lww', on: 'lww' },
  notify: { list: 'lww', level: 'lww' },
  seen: { space: 'lww', seq: 'max' },
  looked: { space: 'lww', seq: 'max' },
  reminderSeen: { item: 'lww', at: 'max' },
  device: { device: 'lww', ua: 'lww' },
  habit: {
    name: 'lww',
    description: 'lww',
    icon: 'lww',
    color: 'lww',
    goal: 'lww',
    reminders: 'lww',
    order: 'lww',
    startDate: 'lww',
    archivedAt: 'lww',
    deletedAt: 'lww',
    checkins: 'entries',
    category: 'lww',
    mode: 'lww',
    joined: 'entries',
    kind: 'lww',
    often: 'lww',
    amount: 'lww',
    who: 'lww',
  },
  habitLog: { habit: 'lww', user: 'lww', year: 'lww', days: 'entries' },
  habitPrefs: {
    habit: 'lww',
    reminders: 'lww',
    order: 'lww',
    category: 'lww',
    archivedAt: 'lww',
  },
  habitCategory: { name: 'lww', order: 'lww', deletedAt: 'lww' },
  calendar: {
    name: 'lww',
    color: 'lww',
    source: 'lww',
    hidden: 'lww',
    inToday: 'lww',
    viaServer: 'lww',
    order: 'lww',
    deletedAt: 'lww',
  },
  filter: { name: 'lww', icon: 'lww', order: 'lww', rules: 'lww', deletedAt: 'lww' },
  template: { name: 'lww', icon: 'lww', order: 'lww', content: 'lww', deletedAt: 'lww' },
};

/**
 * Sets an own property: defined, not assigned, so a key named `__proto__` (a field a record may
 * carry, kept as unknown) stays data instead of setting the object's prototype (crypto review Y-H).
 */
function put(o: Record<string, unknown>, name: string, value: unknown): void {
  Object.defineProperty(o, name, { value, enumerable: true, writable: true, configurable: true });
}

/** The time of a value: `ts` or the record's `t`; '' for one never set, which loses to any. */
export function timeOf(s: Stamped, name: string): string {
  return Object.hasOwn(s.fields, name) ? (own(s.ts, name) ?? s.t) : '';
}

/**
 * The profile space a contact record names the old way (YfK36e1f): by an app from before profile
 * keys were stored apart, whose key may then be with the list keys (SyncEngine.profileSourced).
 * One this app named also says so in `profileApart`, set with `profile` at the same time; an
 * older app sets `profile` alone, also over a space named so before (keeping `profileApart`), so
 * the times tell them apart too. Null: it names none, or one whose key was stored apart.
 */
export function oldProfileName(
  p: Stamped & { fields: { profile?: string | null; profileApart?: string | null } },
): string | null {
  const { profile, profileApart } = p.fields;
  if (!profile) return null;
  return profile === profileApart && timeOf(p, 'profile') === timeOf(p, 'profileApart')
    ? null
    : profile;
}

/** An own property's value: never one from the prototype (`__proto__`, `constructor`, …). */
function own<T>(o: Record<string, T> | undefined, name: string): T | undefined {
  return o && Object.hasOwn(o, name) ? o[name] : undefined;
}

/**
 * The stamped form of values with their times (`entries` fields have none of their own): `t`
 * is the most common time (the newest of those), `ts` holds the others. A function of the values
 * and times alone, so equal content always looks the same (payloadsEqual) however it was made.
 */
function stamp(
  fields: Record<string, unknown>,
  times: Record<string, string>,
  fallback: string,
): Stamped {
  const counts = new Map<string, number>();
  for (const time of Object.values(times)) counts.set(time, (counts.get(time) ?? 0) + 1);
  let t = '';
  let most = 0;
  for (const [time, n] of counts) if (n > most || (n === most && time > t)) [t, most] = [time, n];
  if (!t) t = fallback;
  const ts: Record<string, string> = {};
  for (const [name, time] of Object.entries(times)) if (time !== t) put(ts, name, time);
  return Object.keys(ts).length ? { t, ts, fields } : { t, fields };
}

const isEntries = (strategies: Record<string, Strategy>, name: string) =>
  strategies[name] === 'entries';

/** Brings a record or entry into its stamped form (see stamp), entries included. */
function normalizeStamped(s: Stamped, strategies: Record<string, Strategy>): Stamped {
  const fields: Record<string, unknown> = {};
  const times: Record<string, string> = {};
  for (const [name, value] of Object.entries(s.fields)) {
    if (value === undefined) continue;
    if (isEntries(strategies, name)) {
      put(
        fields,
        name,
        Object.fromEntries(
          Object.entries(value as Record<string, Stamped>).map(([id, e]) => [
            id,
            normalizeStamped(e, {}),
          ]),
        ),
      );
    } else {
      put(fields, name, value);
      put(times, name, timeOf(s, name));
    }
  }
  return stamp(fields, times, s.t);
}

/**
 * An item's start date from either of its names (docs/decisions.md): `start`, or
 * `due` (its name until then, which older records and clients have)
 * when that was written later. `due` is folded into `start` and left out, so it isn't written
 * anymore. A last-write-wins maximum like merging, so folding and merging can
 * come in any order. Equal times come from one write, where `start` is what was meant.
 */
function foldStart(s: Stamped): Stamped {
  if (s.fields.due === undefined) return s;
  const { due: value, ...fields } = s.fields;
  const { due: time = s.t, ...ts } = s.ts ?? {};
  if (fields.start !== undefined && time <= timeOf(s, 'start')) return { t: s.t, ts, fields };
  return { t: s.t, ts: { ...ts, start: time }, fields: { ...fields, start: value } };
}

/**
 * A template's tasks with `start` only. Its content is one value written whole, so a `due` there
 * comes from an older client, which changed that one: `due` wins.
 */
function foldTemplateStarts(fields: Record<string, unknown>): Record<string, unknown> {
  const content = fields.content as { tasks?: { fields: Record<string, unknown> }[] } | undefined;
  if (!content?.tasks?.some((task) => task.fields.due !== undefined)) return fields;
  const tasks = content.tasks.map((task) => {
    if (task.fields.due === undefined) return task;
    const { due: start, ...rest } = task.fields;
    return { ...task, fields: { ...rest, start } };
  });
  return { ...fields, content: { ...content, tasks } };
}

/** A payload in its stamped form; writes and merges always produce it. */
export function normalize<P extends Payload>(p: P): P {
  if (p.type === 'key' || p.type === 'log') return p;
  let s = p as Stamped;
  if (p.type === 'item') s = foldStart(s);
  else if (p.type === 'template') s = { ...s, fields: foldTemplateStarts(s.fields) };
  const { t, ts, fields } = normalizeStamped(s, MERGE_STRATEGIES[p.type]);
  const { ts: _, ...rest } = p as P & Stamped;
  return (ts ? { ...rest, t, ts, fields } : { ...rest, t, fields }) as P;
}

type Timed = { value: unknown; time: string };

/** Deterministic tiebreak for equal timestamps, so every device picks the same value. */
function lww(a: Timed, b: Timed): Timed {
  if (a.time !== b.time) return a.time > b.time ? a : b;
  return canonicalJson(a.value) >= canonicalJson(b.value) ? a : b;
}

/** The larger number; equal ones (or anything else) as last-write-wins. */
function max(a: Timed, b: Timed): Timed {
  if (typeof a.value === 'number' && typeof b.value === 'number' && a.value !== b.value)
    return a.value > b.value ? a : b;
  return lww(a, b);
}

/**
 * Three-way merge of a text field against the last synced version (without it, last write
 * wins). If both sides changed it, the edits merge line by line (`mergeText`).
 */
function text(a: Timed, b: Timed, base: unknown): Timed {
  if (a.value === b.value || typeof base !== 'string') return lww(a, b);
  // One side unchanged: the other's change, unless it's older (an old version brought back, e.g.
  // a replayed record: it must not undo what's here; crypto review Y-B).
  if (a.value === base) return b.time >= a.time ? b : a;
  if (b.value === base) return a.time >= b.time ? a : b;
  if (typeof a.value !== 'string' || typeof b.value !== 'string') return lww(a, b);
  const newer = lww(a, b);
  const [first, second] = newer === b ? [a, b] : [b, a];
  return {
    value: mergeText(first.value as string, base, second.value as string),
    time: newer.time,
  };
}

/**
 * Two versions of a text both changed from `base`, merged line by line like git (node-diff3):
 * each side's edits are kept; where both changed the same lines, both versions are, the older
 * first. Also for text being typed while a change came in (the web app's task details).
 */
export function mergeText(older: string, base: string, newer: string): string {
  if (older === newer || older === base) return newer;
  if (newer === base) return older;
  const lines: string[] = [];
  for (const block of diff3Merge(older.split('\n'), base.split('\n'), newer.split('\n'))) {
    if (block.ok) lines.push(...block.ok);
    else if (block.conflict) lines.push(...block.conflict.a, ...block.conflict.b);
  }
  return lines.join('\n');
}

/**
 * Merges two versions of a record or entry value by value; `entries` values (checklist lines,
 * attachments, check-ins) entry by entry, each property last-write-wins.
 */
function mergeStamped(
  a: Stamped,
  b: Stamped,
  strategies: Record<string, Strategy>,
  base?: Record<string, unknown>,
): Stamped {
  const fields: Record<string, unknown> = {};
  const times: Record<string, string> = {};
  for (const name of new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])) {
    const inA = own(a.fields, name) !== undefined;
    const inB = own(b.fields, name) !== undefined;
    const strategy = strategies[name] ?? 'lww';
    if (strategy === 'entries') {
      const ea = (inA ? a.fields[name] : {}) as Record<string, Stamped>;
      const eb = (inB ? b.fields[name] : {}) as Record<string, Stamped>;
      const merged: Record<string, Stamped> = {};
      for (const id of new Set([...Object.keys(ea), ...Object.keys(eb)])) {
        const x = own(ea, id);
        const y = own(eb, id);
        put(merged, id, x && y ? mergeStamped(x, y, {}) : normalizeStamped((x ?? y)!, {}));
      }
      put(fields, name, merged);
      continue;
    }
    const x = { value: own(a.fields, name), time: timeOf(a, name) };
    const y = { value: own(b.fields, name), time: timeOf(b, name) };
    // A text field missing from the synced base was never set there: it had its default, ''
    // (defaults are left out), so two first edits still merge instead of one being lost.
    const was = base && (own(base, name) ?? '');
    const won = !inA
      ? y
      : !inB
        ? x
        : strategy === 'text'
          ? text(x, y, was)
          : strategy === 'max'
            ? max(x, y)
            : lww(x, y);
    put(fields, name, won.value);
    put(times, name, won.time);
  }
  return stamp(fields, times, a.t > b.t ? a.t : b.t);
}

/** Merges two versions of an entry (a checklist line, an attachment), property by property. */
export const mergeEntry = <S extends Stamped>(a: S, b: S): S => mergeStamped(a, b, {}) as S;

/** The newest HLC timestamp in a payload. */
export function maxT(p: Payload): string {
  if (p.type === 'key' || p.type === 'log') return p.t;
  const strategies = MERGE_STRATEGIES[p.type];
  const newest = (s: Stamped, entries: Record<string, Strategy>) => {
    let max = s.t;
    for (const time of Object.values(s.ts ?? {})) if (time > max) max = time;
    for (const [name, value] of Object.entries(s.fields))
      if (isEntries(entries, name) && value)
        for (const e of Object.values(value as Record<string, Stamped>)) {
          const m = newest(e, {});
          if (m > max) max = m;
        }
    return max;
  };
  return newest(p as Stamped, strategies);
}

/**
 * Merges two versions of a record field by field. Commutative, associative and idempotent, so
 * devices converge in any order. `base` is the version both started from (for `text` fields).
 */
export function mergePayloads<P extends Payload>(a: P, b: P, base?: Payload | null): P {
  if (a.type !== b.type) throw new Error('Cannot merge records of different types');
  // Key and log records never change once pushed; two copies can only differ if something is
  // broken (or a log chunk was appended to while its push was on the way). Pick one
  // deterministically: the longer log, else by content.
  if (a.type === 'log' && b.type === 'log' && a.entries.length !== b.entries.length)
    return a.entries.length > b.entries.length ? a : b;
  if (a.type === 'key' || a.type === 'log') return canonicalJson(a) >= canonicalJson(b) ? a : b;
  const baseFields = base?.type === a.type ? (base as Stamped).fields : undefined;
  let merged = mergeStamped(
    a as Stamped,
    b as unknown as Stamped,
    MERGE_STRATEGIES[a.type],
    baseFields,
  );
  if (a.type === 'contact') merged = verifiedWithKey(merged, a, b as unknown as Stamped);
  const { t, ts, fields } = merged;
  // Top-level properties (type, schema) aren't edited. If they ever differ, take them from the
  // version with the newest field, with a deterministic tiebreak.
  const ta = maxT(a);
  const tb = maxT(b);
  const top = ta !== tb ? (ta > tb ? a : b) : canonicalJson(a) >= canonicalJson(b) ? a : b;
  const { ts: _, ...rest } = top as P & Stamped;
  // In the form every opened record has (normalize). An older stored copy still has
  // `due` next to `start`, which opened records never do: kept by the merge, it made the result
  // differ from what came in, so two such devices pushed the same record back and forth for good
  // (hsgzrtg8).
  return normalize((ts ? { ...rest, t, ts, fields } : { ...rest, t, fields }) as P);
}

/**
 * A contact's `verified` belongs to the key it was set for (crypto review Y-F): when the two
 * sides hold different keys, it comes from the side whose key won, not from the other one by its
 * own time (a newer key from elsewhere would otherwise show as verified).
 */
function verifiedWithKey(merged: Stamped, a: Stamped, b: Stamped): Stamped {
  if (a.fields.publicKey === b.fields.publicKey) return merged;
  const from = merged.fields.publicKey === a.fields.publicKey ? a : b;
  const fields: Record<string, unknown> = { ...merged.fields };
  const times: Record<string, string> = {};
  for (const name of Object.keys(fields)) times[name] = timeOf(merged, name);
  if (from.fields.verified === undefined) {
    delete fields.verified;
    delete times.verified;
  } else {
    fields.verified = from.fields.verified;
    times.verified = timeOf(from, 'verified');
  }
  return stamp(fields, times, merged.t);
}

/**
 * A repeating task's values that move on to the next occurrence together, with `occurrence`, how
 * often it moved on (completeItem, skipItem).
 */
const MOVES_ON = ['occurrence', 'start', 'deadline', 'repeatEnd'] as const;

/**
 * After merging two versions of a repeating task (`merged`, from `a` and `b`): if one had moved on
 * further (a larger `occurrence`) but the other's values won, because a device that was behind
 * moved on from an earlier occurrence later, they're set back to those of the one further on,
 * stamped newer (`clock`, editClock), so the task doesn't go back to an occurrence already done.
 * A fresh write rather than a merge rule, so clients that merge these fields last-write-wins (all
 * older ones) end up with the same values: a merge rule they don't know would have
 * the two kinds of client push their results back and forth. Equal counts change nothing.
 */
export function keepMovedOn<P extends Payload>(
  merged: P,
  a: P,
  b: P,
  clock: () => (previous: string) => string,
): P {
  const x: Payload = a;
  const y: Payload = b;
  if (merged.type !== 'item' || x.type !== 'item' || y.type !== 'item') return merged;
  const ca = x.fields.occurrence ?? 0;
  const cb = y.fields.occurrence ?? 0;
  if (ca === cb) return merged;
  const ahead = (ca > cb ? x : y).fields as Record<string, unknown>;
  const fields = (merged as ItemPayload).fields as Record<string, unknown>;
  const back = MOVES_ON.filter(
    (name) =>
      ahead[name] !== undefined && canonicalJson(ahead[name]) !== canonicalJson(fields[name]),
  );
  const changes: Record<string, unknown> = Object.fromEntries(
    back.map((name) => [name, ahead[name]]),
  );
  // The rule's day of month moves on with the date (repeat.ts advance), but other edits of the
  // rule on the device that's behind still count, so only that key comes back.
  const rule = (r: unknown) => (r && typeof r === 'object' ? (r as { day?: number }) : null);
  const [aheadRule, mergedRule] = [rule(ahead.repeat), rule(fields.repeat)];
  if (aheadRule && mergedRule && aheadRule.day !== mergedRule.day) {
    const { day: _a, ...aRest } = aheadRule;
    const { day: _m, ...mRest } = mergedRule;
    if (canonicalJson(aRest) === canonicalJson(mRest)) changes.repeat = aheadRule;
  }
  if (!Object.keys(changes).length) return merged;
  return setFields(merged as ItemPayload, changes, clock()) as P;
}

function setStamped<S extends Stamped>(
  s: S,
  changes: Record<string, unknown>,
  next: (previous: string) => string,
  strategies: Record<string, Strategy>,
): S {
  const fields = { ...s.fields } as Record<string, unknown>;
  const changed: Record<string, string> = {};
  for (const [name, value] of Object.entries(changes)) {
    if (canonicalJson(fields[name]) === canonicalJson(value)) continue;
    if (!isEntries(strategies, name)) put(changed, name, next(timeOf(s, name)));
    if (value === undefined) delete fields[name];
    else put(fields, name, value);
  }
  const times: Record<string, string> = {};
  for (const name of Object.keys(fields))
    if (!isEntries(strategies, name)) put(times, name, own(changed, name) ?? timeOf(s, name));
  const { ts: _, ...rest } = s;
  return { ...rest, ...stamp(fields, times, s.t) } as S;
}

/**
 * Sets values of a record with fresh timestamps from `next` (given the value's previous time,
 * '' if it had none); unchanged values are skipped. `entries` values (checklist, ...) are set as
 * they are: their entries carry the timestamps (setEntry). `undefined` removes a value, only
 * right for one that was never set elsewhere (see FIELD_DEFAULTS).
 */
export const setFields = <P extends FieldPayload>(
  p: P,
  changes: Record<string, unknown>,
  next: (previous: string) => string,
): P => setStamped(p as P & Stamped, changes, next, MERGE_STRATEGIES[p.type]);

/** `setFields` for an entry (a checklist line, an attachment, a day's check-ins). */
export const setEntry = <S extends Stamped>(
  e: S,
  changes: Record<string, unknown>,
  next: (previous: string) => string,
): S => setStamped(e, changes, next, {});

/**
 * What a record keeps of its last synced version: only what three-way merges read (its `text`
 * fields), not a second copy of the whole record, and as `t` the newest time in it, which any
 * change made here since is newer than (what a move's merge tells local changes by: repo/moved.ts).
 */
export function mergeBase(p: Payload): Payload {
  if (p.type === 'key' || p.type === 'log') return p;
  const strategies = MERGE_STRATEGIES[p.type];
  const fields = Object.fromEntries(
    Object.entries(p.fields as Record<string, unknown>).filter(([k]) => strategies[k] === 'text'),
  );
  const { ts: _, ...rest } = p as Payload & Stamped;
  return { ...rest, t: maxT(p), fields } as Payload;
}

export function payloadsEqual(a: Payload, b: Payload): boolean {
  return canonicalJson(a) === canonicalJson(b);
}
