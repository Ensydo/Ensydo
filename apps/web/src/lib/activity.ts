import {
  activityFrom,
  activityPrefs,
  isSeen,
  project,
  type Activity,
  type LocalRecord,
  type Received,
  type SettingsFields,
  type Task,
  type View,
} from '@ensydo/kernel';
import { m } from './i18n';
import { inParts } from './in-parts';
import { plainTitle } from './links';
import { queueOwn } from './own-edits';
import { displayName } from './people';

/**
 * Activity notifications on the web (docs/decisions.md): what a sync brought in is
 * worked out here (core's activityFrom) once the view has it. Each event is told once per device,
 * by one tab; only while a tab is open (no server push for these).
 *
 * Seen on any device, seen everywhere (EeMGj2fw): where the user was really there
 * (input in the app, a tap or swipe on a notification), the device writes how far it had synced
 * each space (seen records, lib/seen.ts). Events up to that mark aren't told on other devices,
 * and notifications of them that are on screen go away. What's left is told as before while it's
 * live (every device online gets it); older news from a catch-up is one quiet summary.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * How old news the Android app's background sync still tells: the phone may not have reached
 * the server for days (out of its reach, no network, Android holding back background work).
 */
export const BACKGROUND_NEWS_DAYS = 7;
/** A record whose task the view doesn't have yet waits this long, then it's dropped */
const WAIT_MS = 60_000;
/** How many event keys a device remembers */
const SEEN_MAX = 500;

/** Records from syncs, not looked at yet */
let queue: { r: Received; since: number }[] = [];

/** The engine's onReceived: keeps tasks and comments for the next view (and own-edits.ts). */
export function received(records: Received[]) {
  const now = Date.now();
  queueOwn(records, now);
  for (const r of records)
    if (r.after.type === 'item' || r.after.type === 'comment') queue.push({ r, since: now });
}

/** Whether the view has what a record is about yet */
function inView(view: View, r: Received): boolean {
  if (r.after.type === 'comment') {
    const task = view.tasks.get(r.after.fields.item);
    return !!task?.comments.some((c) => c.id === r.id);
  }
  return view.tasks.has(r.id);
}

const seenKey = (me: string) => `ensydo:activity-seen:${me}`;
const sinceKey = (me: string) => `ensydo:activity-since:${me}`;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // No storage: an event may be told again after a reload.
  }
}

/** The events not told on this device yet, marked as told (one tab at a time). */
async function unseen<T extends { key: string }>(me: string, events: T[]): Promise<T[]> {
  const pick = () => {
    const seen = new Set(read<string[]>(seenKey(me), []));
    const fresh = events.filter((e) => !seen.has(e.key));
    if (fresh.length) write(seenKey(me), [...seen, ...fresh.map((e) => e.key)].slice(-SEEN_MAX));
    return fresh;
  };
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('ensydo-activity', pick) : pick();
}

/**
 * With the view after a change: the events in what came in that this user wants to hear about
 * and this device hasn't told yet. Records the view doesn't have yet wait for a later one.
 */
export async function drain(
  view: View,
  me: string,
  settings: Parameters<typeof activityPrefs>[0],
): Promise<Activity[]> {
  const now = Date.now();
  // Old news isn't worth telling: nothing from before this device first looked (the first view
  // after the app opened here), or the last day.
  let first = read<number | null>(sinceKey(me), null);
  if (first === null) {
    first = now;
    write(sinceKey(me), first);
  }
  if (!queue.length) return [];
  const ready: Received[] = [];
  queue = queue.filter((q) => {
    if (!inView(view, q.r)) return now - q.since < WAIT_MS;
    ready.push(q.r);
    return false;
  });
  if (!ready.length) return [];
  const prefs = activityPrefs(settings);
  const since = Math.max(first, now - DAY_MS);
  const events = (
    await inParts(ready, (part) => activityFrom(part, view, me, prefs, since))
  ).filter((e) => !isSeen(e, view.seen));
  if (!events.length) return [];
  const fresh = await unseen(me, events);
  noteTold(me, fresh);
  return fresh;
}

/**
 * How every activity notification reads (AxHUfgYP): the title is who did what and nothing else
 * ("Ana commented"), short and fixed, so the verb is never cut off whatever the language's word
 * order; what it's about (the task or list, then a comment's first line) follows in the body,
 * where a long title only cuts off its own end. The task or list is in quotes (DX1tcZJk), so
 * it reads as a name and can't run into the comment after it.
 */
const SUBJECT_MAX = 40;

/** A task's or list's name in the language's quotes. */
const quoted = (text: string) => m.activity_quoted({ text });

/** The body: the subject, then a detail (shortening the subject so the detail shows). */
function about(subject: string, detail = ''): string {
  if (!detail) return quoted(subject);
  const short =
    subject.length > SUBJECT_MAX ? `${subject.slice(0, SUBJECT_MAX - 1).trimEnd()}…` : subject;
  return `${quoted(short)}: ${detail}`;
}

/** What an event says: a headline (who did what) and what it's about. */
export function describe(
  e: Activity,
  task: Task | undefined,
  name: string,
): { title: string; body: string } {
  const what = plainTitle(task?.title ?? '') || m.untitled();
  const who = name || m.activity_someone();
  switch (e.kind) {
    case 'assigned':
      return { title: m.activity_assigned({ name: who }), body: about(what) };
    case 'completed':
      return {
        title: (e.cancelled ? m.activity_wontdo : m.activity_completed)({ name: who }),
        body: about(what),
      };
    case 'added':
      return { title: m.activity_added({ name: who }), body: about(what) };
    case 'comment': {
      const text = task?.comments.find((c) => c.id === e.commentId)?.body ?? '';
      const line = text.split('\n').find((l) => l.trim()) ?? '';
      return {
        title: m.activity_comment({ name: who }),
        body: about(what, line.length > 160 ? `${line.slice(0, 159)}…` : line),
      };
    }
  }
}

/** Someone joined or left a list: the same shape, the list as what it's about. */
export function describeNews(
  kind: MemberNews['kind'],
  name: string,
  list: string,
): { title: string; body: string } {
  const who = name || m.activity_someone();
  return {
    title:
      kind === 'owner'
        ? m.activity_owner()
        : kind === 'joined'
          ? m.activity_joined({ name: who })
          : m.activity_left({ name: who }),
    body: about(list || m.untitled()),
  };
}

/**
 * Several events at once as one card (cards don't stack: each would take the last one's place,
 * so of a sync bringing three, only the last was seen). The same person doing the same thing:
 * "Ana completed 3 tasks", the tasks below; else how many, with each event's headline. It
 * leads to the list when they're all in one, its tasks lit.
 */
export function summarize(
  events: Activity[],
  tasks: (id: string) => Task | undefined,
  nameOf: (e: Activity) => string,
): {
  title: string;
  body: string;
  /** Everyone's: who did it all, if one person */
  by: string | null;
  to: { listId: string; taskId: string; others: string[] } | null;
} {
  const count = events.length;
  const titles = events.map((e) =>
    quoted(plainTitle(tasks(e.itemId)?.title ?? '') || m.untitled()),
  );
  const first = events[0]!;
  const same =
    first.kind !== 'comment' &&
    // (Won't do has no "… 3 tasks" line: said one by one.)
    events.every((e) => e.kind === first.kind && !e.cancelled && nameOf(e) === nameOf(first));
  let title: string;
  let body: string;
  if (same) {
    const name = nameOf(first) || m.activity_someone();
    title =
      first.kind === 'assigned'
        ? m.activity_assigned_many({ name, count })
        : first.kind === 'added'
          ? m.activity_added_many({ name, count })
          : m.activity_completed_many({ name, count });
    body = titles.join(', ');
  } else {
    title = m.activity_many({ count });
    body = events.map((e) => describe(e, tasks(e.itemId), nameOf(e)).title).join(' · ');
  }
  const ids = [...new Set(events.map((e) => e.itemId))];
  const oneList = events.every((e) => e.listId === first.listId);
  const oneBy = events.every((e) => e.by === first.by) ? first.by : null;
  return {
    title,
    body,
    by: oneBy,
    to: oneList ? { listId: first.listId, taskId: ids[0]!, others: ids.slice(1) } : null,
  };
}

/**
 * Someone joined or left a list this user owns (from the members the app fetches), or this user
 * became its owner (`owner`, userId = this user).
 */
export interface MemberNews {
  key: string;
  kind: 'joined' | 'left' | 'owner';
  listId: string;
  userId: string;
  email: string | null;
}

/**
 * Members this user removed on this device lately (by user ID, when), from a list and the lists
 * inside it: not news to them.
 */
export const removedHere = new Map<string, number>();
const REMOVED_MS = 10 * 60 * 1000;

/**
 * Who joined or left between two fetches of a list's members (`before` undefined: never fetched
 * on this device, so nothing to compare with). Not this user, not someone they removed here.
 */
export function memberNews(
  listId: string,
  before: readonly { id: string; email: string | null }[] | undefined,
  after: readonly { id: string; email: string | null }[],
  me: string,
  now = Date.now(),
): MemberNews[] {
  if (!before) return [];
  // The same change seen by two tabs (or twice in a day) is told once.
  const day = new Date(now).toISOString().slice(0, 10);
  const had = new Set(before.map((u) => u.id));
  const has = new Set(after.map((u) => u.id));
  const out: MemberNews[] = [];
  for (const u of after)
    if (u.id !== me && !had.has(u.id))
      out.push({
        key: `joined:${listId}:${u.id}:${day}`,
        kind: 'joined',
        listId,
        userId: u.id,
        email: u.email,
      });
  for (const u of before)
    if (u.id !== me && !has.has(u.id) && !((removedHere.get(u.id) ?? 0) > now - REMOVED_MS))
      out.push({
        key: `left:${listId}:${u.id}:${day}`,
        kind: 'left',
        listId,
        userId: u.id,
        email: u.email,
      });
  return out;
}

/**
 * Lists this user became the owner of between two syncs (someone handed them over): `before` and
 * `after` are roles by list ID; lists new here aren't news.
 */
export function ownerNews(
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>,
  me: string,
  now = Date.now(),
): MemberNews[] {
  const day = new Date(now).toISOString().slice(0, 10);
  return Object.entries(after)
    .filter(([id, role]) => role === 'owner' && before[id] && before[id] !== 'owner')
    .map(([listId]) => ({
      key: `owner:${listId}:${day}`,
      kind: 'owner',
      listId,
      userId: me,
      email: null,
    }));
}

/** Member news not told on this device yet, marked as told. */
export const unseenNews = (me: string, news: MemberNews[]) => unseen(me, news);

/** A notification about others' activity, ready to show */
export interface Notice {
  key: string;
  title: string;
  body: string;
  itemId: string;
  listId: string;
  /** What it tells, to take it back once seen elsewhere */
  told: Told | null;
}

/**
 * The Android app's background sync (native/background.ts): the events in what it brought in,
 * not seen on any device nor told on this one yet (by the app or an earlier run), marked as
 * told. Live ones as notices of their own; ones a catch-up brought late as one quiet summary,
 * with what the summary told before. Works from the records alone: the view, the settings
 * record and the members the app kept for offline starts (`fetchMembers` for a list with none).
 */
export async function backgroundNotices(
  received: Received[],
  records: LocalRecord[],
  me: string,
  settings: Partial<SettingsFields> | undefined,
  cached: Record<string, { id: string; email: string | null }[]>,
  fetchMembers: (listId: string) => Promise<{ id: string; email: string | null }[]> = () =>
    Promise.resolve([]),
  now = Date.now(),
): Promise<{ notices: Notice[]; late: Told[] }> {
  const none = { notices: [], late: [] };
  const relevant = received.filter((r) => r.after.type === 'item' || r.after.type === 'comment');
  if (!relevant.length) return none;
  const first = read<number | null>(sinceKey(me), null);
  if (first === null) {
    // Never looked on this device: from now on.
    write(sinceKey(me), now);
    return none;
  }
  const view = project(records);
  const events = activityFrom(
    relevant,
    view,
    me,
    activityPrefs(settings),
    Math.max(first, now - BACKGROUND_NEWS_DAYS * DAY_MS),
  ).filter((e) => !isSeen(e, view.seen));
  if (!events.length) return none;
  const members = { ...cached };
  const nameOf = (listId: string, id: string | null) => {
    if (!id) return '';
    const space = view.profileSpaces.get(id);
    const profile = space ? view.profiles.get(space) : undefined;
    const email = members[listId]?.find((u) => u.id === id)?.email;
    return profile?.name || (email ? displayName(email) : '');
  };
  const fresh = await unseen(me, events);
  noteTold(me, fresh);
  // A list shared while the app was closed: no members cached and no profile yet, so ask the
  // server who's in it rather than say "Someone" (0mn7OSZk).
  const nameless = new Set(
    fresh.filter((e) => e.by && !nameOf(e.listId, e.by)).map((e) => e.listId),
  );
  for (const listId of nameless)
    members[listId] = await fetchMembers(listId).catch(() => members[listId] ?? []);
  const { live, late } = splitLive(fresh, now);
  const said = (e: Activity) => describe(e, view.tasks.get(e.itemId), nameOf(e.listId, e.by));
  return {
    notices: live.map((e) => ({
      key: e.itemId,
      ...said(e),
      itemId: e.itemId,
      listId: e.listId,
      told: toldOf(e),
    })),
    late: late.flatMap((e) => toldOf(e, said(e).title) ?? []),
  };
}

/** News this fresh is told on every device online, each by itself; older is caught up on quietly */
export const LIVE_MS = 10 * 60 * 1000;

/** The events still live, and those a catch-up brought late. */
export function splitLive<T extends Pick<Activity, 'at'>>(events: T[], now = Date.now()) {
  const live = events.filter((e) => now - e.at < LIVE_MS);
  return { live, late: events.filter((e) => !live.includes(e)) };
}

/** What a notification told, to take it back once it's seen elsewhere: event key, space, seq, headline */
export interface Told {
  k: string;
  s: string;
  q: number;
  h?: string;
}

export const toldOf = (e: Activity, headline?: string): Told | null =>
  e.space && e.seq
    ? { k: e.key, s: e.space, q: e.seq, ...(headline !== undefined ? { h: headline } : {}) }
    : null;

/** `told` and then `more`, each event once */
export const joinTold = (told: Told[], more: Told[]) => [
  ...told.filter((t) => !more.some((n) => n.k === t.k)),
  ...more,
];

/** The events of `told` not seen on any device yet */
export const stillUnseen = (told: Told[], seen: ReadonlyMap<string, number>) =>
  told.filter((t) => t.q > (seen.get(t.s) ?? 0));

/** The `[space, seq]` pairs a notification's swipe marks as seen (ActivityNotice.kt) */
export const seenPairs = (told: Told[]) => JSON.stringify(told.map((t) => [t.s, t.q]));

const toldKey = (me: string) => `ensydo:activity-told:${me}`;

/**
 * Notes how far this device has told (or had in view) each space's activity: a seen mark only
 * needs writing where there's something to cover (lib/seen.ts), not after every own edit.
 */
export function noteTold(me: string, events: Activity[]) {
  if (!events.length) return;
  const told = read<Record<string, number>>(toldKey(me), {});
  let changed = false;
  for (const e of events)
    if (e.space && e.seq && e.seq > (told[e.space] ?? 0)) {
      told[e.space] = e.seq;
      changed = true;
    }
  if (changed) write(toldKey(me), told);
}

/**
 * The seen marks to write: where this device had synced when the user was last there (`at`),
 * for spaces with told activity past the marks known. Nothing else, so a mark that wouldn't
 * cover anything isn't written (or synced).
 */
export function marksToWrite(
  me: string,
  at: Record<string, number>,
  seen: ReadonlyMap<string, number>,
): Record<string, number> {
  const told = read<Record<string, number>>(toldKey(me), {});
  const out: Record<string, number> = {};
  for (const [space, seq] of Object.entries(told)) {
    const mark = seen.get(space) ?? 0;
    const there = at[space] ?? 0;
    if (seq > mark && there > mark) out[space] = there;
  }
  return out;
}

/** The catch-up summary: how many, and the latest few headlines. */
export function awaySummary(told: Told[]): { title: string; body: string } {
  return {
    title: told.length === 1 ? m.activity_away_one() : m.activity_away({ count: told.length }),
    body: told
      .slice(-3)
      .reverse()
      .flatMap((t) => (t.h ? [t.h] : []))
      .join(' · '),
  };
}

/** The key of the catch-up summary, on Android and as a web notification's tag */
export const AWAY_KEY = 'activity:away';

const postedKey = (me: string) => `ensydo:activity-posted:${me}`;
const POSTED_MAX = 100;

/** Android: what the notice with this key tells (added to what it told before: it replaced it). */
export function notePosted(me: string, key: string, told: Told[], replace = false): Told[] {
  const posted = read<Record<string, Told[]>>(postedKey(me), {});
  const all = joinTold(replace ? [] : (posted[key] ?? []), told);
  delete posted[key];
  posted[key] = all;
  // Ones never seen (in a list left since) don't pile up: the oldest go.
  const keys = Object.keys(posted);
  for (const k of keys.slice(0, Math.max(0, keys.length - POSTED_MAX))) delete posted[k];
  write(postedKey(me), posted);
  return all;
}

const ownKey = (me: string) => `ensydo:activity-own:${me}`;

/**
 * Android: seen marks this device wrote itself (the app opened or used, a notice swiped away).
 * They tell other devices, but don't take this device's other notices away: tapping one notice
 * opened the app and so marked everything seen, which cleared them all (l2nJEgMT).
 */
export function noteOwnMarks(me: string, marks: Record<string, number>) {
  const own = read<Record<string, number>>(ownKey(me), {});
  let changed = false;
  for (const [space, seq] of Object.entries(marks)) {
    if (seq > (own[space] ?? 0)) {
      own[space] = seq;
      changed = true;
    }
  }
  if (changed) write(ownKey(me), own);
}

/**
 * The marks seen on other devices: a space's mark no higher than this device's own covers
 * nothing (what it covered below that was retracted when it came in, or never told).
 */
function seenElsewhere(me: string, seen: ReadonlyMap<string, number>): Map<string, number> {
  const own = read<Record<string, number>>(ownKey(me), {});
  const out = new Map<string, number>();
  for (const [space, seq] of seen) if (seq > (own[space] ?? 0)) out.set(space, seq);
  return out;
}

/** Android: forgets the notice with this key (the task was opened here); whether it was posted. */
export function dropPosted(me: string, key: string): boolean {
  const posted = read<Record<string, Told[]>>(postedKey(me), {});
  if (!(key in posted)) return false;
  delete posted[key];
  write(postedKey(me), posted);
  return true;
}

/**
 * Android: the notices on screen now seen elsewhere, to cancel, and what the catch-up summary
 * still tells if that changed (it's shown again with the new count). Marks of this device's own
 * don't count (`noteOwnMarks`): a notice here goes when it's tapped, swiped away, or its task
 * opened (`dropPosted`).
 */
export function retractPosted(
  me: string,
  marks: ReadonlyMap<string, number>,
): { cancel: string[]; away: Told[] | null } {
  const posted = read<Record<string, Told[]>>(postedKey(me), {});
  const seen = seenElsewhere(me, marks);
  const cancel: string[] = [];
  let away: Told[] | null = null;
  let changed = false;
  for (const [key, told] of Object.entries(posted)) {
    const left = stillUnseen(told, seen);
    if (left.length === told.length) continue;
    changed = true;
    if (!left.length) {
      cancel.push(key);
      delete posted[key];
    } else {
      posted[key] = left;
      if (key === AWAY_KEY) away = left;
    }
  }
  if (changed) write(postedKey(me), posted);
  return { cancel, away };
}

/** For tests */
export const _reset = () => (queue = []);
