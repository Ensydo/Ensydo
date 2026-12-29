import type { Line } from './proxy';
import type { Random } from './random';

/** A record as every client keeps it (packages/kernel: LocalRecord), as far as the test reads it */
export interface Rec {
  id: string;
  spaceId: string;
  payload: Payload | null;
  seq: number;
  dirty: boolean;
  pending: unknown;
}
export interface Payload {
  type: string;
  t: string;
  ts?: Record<string, string>;
  /** (A list's key has none) */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any record's fields
  fields?: Record<string, any>;
}
export interface Space {
  id: string;
  kind?: string;
  role: 'owner' | 'editor' | 'viewer';
  members?: number;
  link?: unknown;
  /** On the personal space: the list noted as the Inbox ("" none, "?" not known yet) */
  inbox?: string;
}
export interface View {
  records: Rec[];
  spaces: Space[];
  /** What it keeps because its place went: drafts */
  rescued: string;
  /** Originals of moved tasks that wait for their copies to arrive */
  purges: { id: string; copies?: string[] }[];
}

/** In everything the test writes: found on the server, it isn't encrypted there */
export const PLAIN = 'plainquokka';

export type Role = 'editor' | 'viewer';
/** One thing a person does; what each client can do of them, `can` says */
export type Act =
  | { do: 'add'; list: string; title: string; parent?: string; repeat?: boolean }
  /** Without saying where: into the Inbox. `cold`: as the app's first thing after a kill */
  | { do: 'quickAdd'; title: string; cold: boolean }
  /** A list marked as the Inbox, as a second device's own is */
  | { do: 'mark'; list: Rec; order: string }
  | { do: 'handOver'; list: string; email: string; user: string }
  | { do: 'title'; item: Rec; title: string }
  | { do: 'line'; item: Rec; line: string }
  | { do: 'check'; item: Rec; text: string }
  | { do: 'checkTick'; item: Rec; line: string; done: boolean }
  | { do: 'date'; item: Rec; date: string }
  | { do: 'priority'; item: Rec; priority: number }
  | { do: 'done' | 'reopen' | 'trash' | 'restore' | 'purge'; item: Rec }
  | { do: 'move'; item: Rec; list: string }
  | { do: 'toSection'; item: Rec; section: Rec }
  | { do: 'comment'; item: Rec; body: string }
  | { do: 'editComment'; comment: Rec; body: string }
  | { do: 'dropComment'; comment: Rec }
  | { do: 'attach'; item: Rec; name: string; bytes: Buffer }
  | { do: 'list'; name: string }
  | { do: 'nameList'; list: string; name: string }
  | { do: 'trashList' | 'restoreList'; list: string }
  | { do: 'area'; name: string }
  | { do: 'toArea'; list: string; area: string }
  | { do: 'section'; list: string; name: string }
  | { do: 'routine'; list: string | null; name: string }
  | { do: 'checkin'; routine: Rec; date: string }
  | { do: 'share'; list: string; email: string; role: Role }
  | { do: 'role'; list: string; email: string; user: string; role: Role }
  | { do: 'remove'; list: string; email: string; user: string }
  | { do: 'leave'; list: string }
  | { do: 'accept' };
export type Kind = Act['do'];

/** The screen didn't have it (any more): somebody else was quicker. Not a fault of the app. */
export class Missed extends Error {}

export interface Person {
  name: string;
  email: string;
  password: string;
  user: string;
  /** Somebody asked them into a list, and they haven't said yes since */
  invited?: boolean;
}

export interface Device {
  readonly name: string;
  readonly person: Person;
  readonly line: Line;
  /** How far its clock is off, ms */
  readonly off: number;
  readonly can: ReadonlySet<Kind>;
  /** Signs in and gets what's there */
  start(): Promise<void>;
  /** Does it, and returns once this device has it (not: the server) */
  act(a: Act): Promise<void>;
  view(): Promise<View>;
  /** The list it shows as this user's Inbox */
  inbox(): Promise<string | null>;
  /** The error, when it fails */
  sync(): Promise<string | null>;
  /** Starts its sync and doesn't wait for it, where one can go on using it meanwhile */
  startSync?(): void;
  /** The app is killed where it is, and started again */
  restart(): Promise<void>;
  /** What's wrong with it whatever its data say */
  problems(): string[];
  close(): Promise<void>;
  /** One of its attached files, downloaded and opened */
  file?(item: string, attachment: string, name: string): Promise<Buffer | null>;
}

export const field = (r: Rec, name: string): unknown => r.payload?.fields?.[name];
export const live = (r: Rec) => !field(r, 'deletedAt');
export const isOf = (type: string) => (r: Rec) => r.payload?.type === type;
/** When the field was written, '' when it never was (`time_of` in the simulation) */
export const timeOf = (p: Payload, name: string) =>
  p.fields?.[name] === undefined ? '' : (p.ts?.[name] ?? p.t);

/** What a task is called through all its changes and moves: `T12` of `T12 #3 …` */
export const keyOf = (r: Rec): string | null =>
  /^[TR]\d+(?= #)/.exec(String(field(r, 'title') ?? ''))?.[0] ?? null;
export const commentKey = (r: Rec): string | null =>
  /^c\d+(?= #)/.exec(String(field(r, 'body') ?? ''))?.[0] ?? null;

let tokens = 0;
export const token = () => ++tokens;

/** The task everybody has in hand for a moment, whatever their clocks and their screens say */
let inHand: string | null = null;

/** What `d` could do now, by what it shows: one of it */
export function choose(d: Device, view: View, random: Random, people: Person[]): Act | null {
  const role = new Map(view.spaces.map((s) => [s.id, s.role]));
  const lists = view.records.filter((r) => isOf('list')(r) && field(r, 'kind') !== 'area');
  const writable = lists.filter((l) => live(l) && role.get(l.spaceId) !== 'viewer');
  const shown = new Set(writable.map((l) => l.spaceId));
  const items = view.records.filter((r) => isOf('item')(r) && keyOf(r) && shown.has(r.spaceId));
  const open = items.filter(live);
  const trashed = items.filter((i) => !live(i));
  const mine = writable.filter((l) => role.get(l.spaceId) === 'owner' && !isInbox(l, d.person));
  // (Shared, handed over and marked: the Inbox like any other list.)
  const owned = writable.filter(
    (l) => role.get(l.spaceId) === 'owner' && l.spaceId !== d.person.user,
  );
  const other = random.one(people.filter((p) => p !== d.person));
  // People work on what they (or the others) just had in hand: that's where changes meet.
  const newest = () => open.sort((a, b) => (changed(a) < changed(b) ? 1 : -1)).slice(0, 3);
  const shared = random.chance(0.35) ? open.find((i) => keyOf(i) === inHand) : undefined;
  const item = shared ?? (open.length ? random.one(random.chance(0.4) ? newest() : open) : null);
  if (item && random.chance(0.15)) inHand = keyOf(item);
  const count = (id: string) => view.spaces.find((s) => s.id === id)?.members ?? 1;
  const say = (key: string) => `${key} #${token()} ${PLAIN}`;

  const make: { [K in Kind]?: () => Act | null } = {
    add: () => {
      const list = random.one(writable).spaceId;
      const repeat = random.chance(0.15);
      const parent = open.filter((i) => i.spaceId === list);
      return {
        do: 'add',
        list,
        title: say(`${repeat ? 'R' : 'T'}${token()}`),
        repeat,
        ...(!repeat && parent.length && random.chance(0.2)
          ? { parent: random.one(parent).id }
          : {}),
      };
    },
    quickAdd: () => ({
      do: 'quickAdd',
      title: say(`T${token()}`),
      cold: random.chance(0.25),
    }),
    mark: () => {
      const l = random.oneOf(writable.filter((l) => l.spaceId !== d.person.user));
      return l && { do: 'mark', list: l, order: random.one(['Zz', 'a0', 'a0V', 'a5', 'b00']) };
    },
    handOver: () => {
      const l = random.oneOf(owned.filter((l) => count(l.spaceId) > 1));
      return l && { do: 'handOver', list: l.spaceId, email: other.email, user: other.user };
    },
    title: () => item && { do: 'title', item, title: say(keyOf(item)!) },
    line: () => item && { do: 'line', item, line: `n${token()}. ${PLAIN}` },
    check: () => item && { do: 'check', item, text: `line${token()}. ${PLAIN}` },
    checkTick: () => {
      const lines = open.flatMap((i) =>
        Object.entries(checklist(i)).flatMap(([line, l]) =>
          l.fields.deletedAt ? [] : [{ item: i, line, done: !l.fields.done }],
        ),
      );
      return lines.length ? { do: 'checkTick', ...random.one(lines) } : null;
    },
    date: () => {
      const n = token();
      const date = `20${30 + (n % 60)}-0${1 + (n % 9)}-${10 + (n % 18)}`;
      return item && !field(item, 'repeat') ? { do: 'date', item, date } : null;
    },
    priority: () => item && { do: 'priority', item, priority: 1 + random.below(3) },
    done: () => (item && !field(item, 'completedAt') ? { do: 'done', item } : null),
    reopen: () => {
      const done = open.filter((i) => field(i, 'completedAt'));
      return done.length ? { do: 'reopen', item: random.one(done) } : null;
    },
    trash: () => item && { do: 'trash', item },
    restore: () => (trashed.length ? { do: 'restore', item: random.one(trashed) } : null),
    purge: () => (trashed.length ? { do: 'purge', item: random.one(trashed) } : null),
    move: () => {
      const to = writable.filter((l) => l.spaceId !== item?.spaceId);
      return item && to.length ? { do: 'move', item, list: random.one(to).spaceId } : null;
    },
    toSection: () => {
      const s = view.records.filter((r) => isOf('section')(r) && r.spaceId === item?.spaceId);
      return item && s.length ? { do: 'toSection', item, section: random.one(s) } : null;
    },
    comment: () => item && { do: 'comment', item, body: say(`c${token()}`) },
    editComment: () => {
      const c = random.oneOf(own());
      return c && { do: 'editComment', comment: c, body: say(commentKey(c)!) };
    },
    dropComment: () => {
      const c = random.oneOf(own());
      return c && { do: 'dropComment', comment: c };
    },
    attach: () => {
      const n = token();
      const bytes = Buffer.from(`${PLAIN} f${n}\n`.repeat(1 + random.below(20_000)));
      return item && { do: 'attach', item, name: `f${n}-${PLAIN}.txt`, bytes };
    },
    list: () => (writable.length < 9 ? { do: 'list', name: say(`L${token()}`) } : null),
    nameList: () => {
      const l = random.oneOf(writable.filter((l) => !isInbox(l, d.person)));
      const key = /^L\d+(?= #)/.exec(String(l && field(l, 'name')))?.[0];
      return l && key ? { do: 'nameList', list: l.spaceId, name: say(key) } : null;
    },
    trashList: () => (mine.length > 2 ? { do: 'trashList', list: random.one(mine).spaceId } : null),
    restoreList: () => {
      const gone = lists.filter((l) => !live(l) && role.get(l.spaceId) === 'owner');
      return gone.length ? { do: 'restoreList', list: random.one(gone).spaceId } : null;
    },
    area: () => ({ do: 'area', name: say(`A${token()}`) }),
    toArea: () => {
      const areas = view.records.filter(
        (r) => isOf('list')(r) && field(r, 'kind') === 'area' && live(r),
      );
      return areas.length && mine.length
        ? { do: 'toArea', list: random.one(mine).spaceId, area: random.one(areas).spaceId }
        : null;
    },
    section: () => {
      const l = random.oneOf(writable.filter((l) => !isInbox(l, d.person)));
      return l && { do: 'section', list: l.spaceId, name: say(`S${token()}`) };
    },
    routine: () => ({
      do: 'routine',
      list: random.chance(0.5) ? null : (random.oneOf(mine)?.spaceId ?? null),
      name: say(`H${token()}`),
    }),
    checkin: () => {
      const r = random.oneOf(
        view.records.filter((r) => isOf('habit')(r) && live(r) && role.get(r.spaceId) !== 'viewer'),
      );
      const date = new Date(Date.now() - random.below(5) * 86_400_000).toISOString().slice(0, 10);
      return r && { do: 'checkin', routine: r, date };
    },
    share: () => {
      const l = random.oneOf(owned);
      const role: Role = random.chance(0.2) ? 'viewer' : 'editor';
      return l && { do: 'share', list: l.spaceId, email: other.email, role };
    },
    role: () => {
      const l = random.oneOf(owned);
      const role: Role = random.chance(0.5) ? 'viewer' : 'editor';
      return l && { do: 'role', list: l.spaceId, email: other.email, user: other.user, role };
    },
    remove: () => {
      const l = random.oneOf(owned);
      return l && { do: 'remove', list: l.spaceId, email: other.email, user: other.user };
    },
    leave: () => {
      const theirs = lists.filter((l) => role.has(l.spaceId) && role.get(l.spaceId) !== 'owner');
      return theirs.length ? { do: 'leave', list: random.one(theirs).spaceId } : null;
    },
    accept: () => (d.person.invited ? { do: 'accept' } : null),
  };
  function own() {
    return view.records.filter(
      (r) =>
        isOf('comment')(r) &&
        live(r) &&
        commentKey(r) !== null &&
        field(r, 'author') === d.person.user &&
        open.some((i) => i.id === field(r, 'item')),
    );
  }
  if (!writable.length) return { do: 'accept' };
  const often = Object.fromEntries(
    Object.entries(OFTEN).filter(([k]) => d.can.has(k as Kind)),
  ) as Record<Kind, number>;
  return make[random.weighted(often)]?.() ?? null;
}

/** The time of a record's newest change */
const changed = (r: Rec) =>
  [r.payload!.t, ...Object.values(r.payload!.ts ?? {})].reduce((a, b) => (a > b ? a : b));

const OFTEN: Record<Kind, number> = {
  add: 10,
  quickAdd: 12,
  mark: 4,
  handOver: 2,
  title: 9,
  line: 6,
  check: 6,
  checkTick: 3,
  date: 3,
  priority: 3,
  done: 6,
  reopen: 2,
  trash: 3,
  restore: 3,
  purge: 1,
  move: 7,
  toSection: 2,
  comment: 5,
  editComment: 2,
  dropComment: 1,
  attach: 3,
  list: 3,
  nameList: 2,
  trashList: 1,
  restoreList: 2,
  area: 1,
  toArea: 2,
  section: 2,
  routine: 2,
  checkin: 4,
  share: 7,
  role: 2,
  remove: 3,
  leave: 1,
  accept: 8,
};

type Lines = Record<string, { fields: { text?: string; done?: string; deletedAt?: string } }>;
export const checklist = (r: Rec) => (field(r, 'checklist') ?? {}) as Lines;

export const files = (r: Rec) =>
  (field(r, 'attachments') ?? {}) as Record<
    string,
    { fields: { name: string; deletedAt?: string } }
  >;

/** (A person's personal space has their user ID; the Inbox lives there or says it is one.) */
export const isInbox = (l: Rec, p: Person) =>
  l.spaceId === p.user || !!field(l, 'inbox') || field(l, 'name') === 'Inbox';

/** The user's own Inboxes that nobody else is in: one of them has to be the one */
export const ownInboxes = (view: View): string[] => {
  const alone = new Set(
    view.spaces
      .filter((s) => s.kind === 'list' && s.role === 'owner' && (s.members ?? 1) <= 1 && !s.link)
      .map((s) => s.id),
  );
  return view.records
    .filter((r) => r.id === r.spaceId && isOf('list')(r) && live(r))
    .filter((r) => field(r, 'inbox') && alone.has(r.id))
    .map((r) => r.id);
};
/** The list the device noted as the Inbox, with the personal space ("" none, "?" not known yet) */
export const notedInbox = (view: View) =>
  view.spaces.find((s) => s.kind === 'personal')?.inbox || undefined;
/** Whether a sync noted which list is the Inbox, or that none is */
export const inboxNoted = (view: View) =>
  view.spaces.find((s) => s.kind === 'personal')?.inbox !== undefined;
/** The list the user's settings name as their Inbox, while it's theirs and not in the trash */
export const namedInbox = (view: View, person: Person, by: 'settings' | 'spaces' = 'settings') => {
  const settings = view.records.find((r) => r.spaceId === person.user && isOf('settings')(r));
  const id =
    by === 'spaces'
      ? notedInbox(view)
      : settings && (field(settings, 'inbox') as string | undefined);
  const list = view.records.find((r) => r.id === id && r.spaceId === id && isOf('list')(r));
  const own = view.spaces.some((s) => s.id === id && s.role === 'owner');
  return id && list && own && live(list) ? id : undefined;
};
/** Lists marked as an Inbox */
export const markedInboxes = (view: View): string[] =>
  view.records.filter((r) => isOf('list')(r) && field(r, 'inbox')).map((r) => r.id);
/** Whether the list is somebody else's, as far as the device knows */
export const notTheirs = (view: View, list: string) => {
  const s = view.spaces.find((s) => s.id === list);
  return !!s && s.role !== 'owner';
};

export const told = (a: Act): string => {
  const key = (r: Rec) => keyOf(r) ?? commentKey(r) ?? r.id.slice(0, 8);
  const out = Object.entries(a).map(([k, v]) => {
    if (k === 'do') return String(v);
    if (Buffer.isBuffer(v)) return `${v.length} bytes`;
    if (v && typeof v === 'object') return `${key(v as Rec)} (${(v as Rec).id.slice(0, 8)})`;
    return `${k} ${String(v).replace(` ${PLAIN}`, '').slice(0, 40)}`;
  });
  return out.join(', ');
};
