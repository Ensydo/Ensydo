import { formatHlc, maxT, MERGE_STRATEGIES, parseHlc, type FieldPayload } from '@ensydo/kernel';

import {
  checklist,
  commentKey,
  field,
  files,
  isOf,
  keyOf,
  live,
  notTheirs,
  inboxNoted,
  namedInbox,
  notedInbox,
  ownInboxes,
  timeOf,
  type Act,
  type Device,
  type Payload,
  type Person,
  type Rec,
  type View,
} from './device';

/** A value some device had saved */
interface Seen {
  stamp: string;
  value: string;
  /** What it was about, for the report */
  on: string;
  space: string;
  person: Person;
  device: string;
  /** Known to have left the device it was made on: another one had it, or it was pushed */
  out: boolean;
  /** Where a device last had it, and when */
  last: string;
}

/** Each device's own to trim */
const OWN = new Set(['log']);
const text = (v: unknown) => canonical(v ?? null);

/**
 * A record as the merge reads it: each field it has with its own time, those of a checklist line, a
 * day or a file too, the newest time it names (merge.rs, `max_t`: when a task was last touched), and
 * everything else as it is. How `t` and `ts` put those times down says nothing beyond that
 * (`time_of`): the kernel writes them anew with every write and as it opens a record. A time in `ts`
 * of a field that isn't there goes then, so it doesn't count for the record itself.
 */
function read(p: Payload | null | undefined, piece = false) {
  if (!p?.fields) return p;
  const strategies: Record<string, Record<string, string>> = MERGE_STRATEGIES;
  const { t, ts, fields, ...rest } = p;
  const ofEntries = (name: string) => strategies[p.type]?.[name] === 'entries';
  const own = Object.keys(fields).filter((name) => !ofEntries(name));
  const times = Object.entries(ts ?? {}).filter(([name]) => piece || name in fields);
  return {
    ...rest,
    newest: [t, ...times.map(([, time]) => time)].reduce((a, b) => (b > a ? b : a)),
    fields: Object.fromEntries(own.map((name) => [name, [timeOf(p, name), fields[name]]])),
    entries: Object.fromEntries(
      Object.entries(fields)
        .filter(([name]) => ofEntries(name))
        .map(([name, value]) => [name, [ts?.[name], eachEntry(value)]]),
    ),
  };
}
const eachEntry = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).map(([id, e]) => [id, isPiece(e) ? read(e as Payload, true) : e]),
      )
    : value;

/** What a move sets for the copy, so that changes to it in the original stay there (moved.rs) */
const SET_BY_MOVE = new Set(['section', 'parent', 'order', 'formerIds', 'assignee', 'assignedBy']);
/** One step after a time, by the device that wrote at `by` (moved.rs, `brought_at`) */
const oneAfter = (time: string, by: string) => {
  const { wall, counter } = parseHlc(time);
  return formatHlc({ wall, counter: counter + 1, device: parseHlc(by).device });
};

/** Values as text, whatever the order of their keys */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/** What a person did, from when until when */
export interface Did {
  act: Act;
  from: number;
  until: number;
}

/** What a device has */
export interface Held {
  device: Device;
  view: View;
}

/**
 * What must hold at the end, learned from what the devices had: everything a device ever showed
 * as saved was read from its own store at the time, so nothing here depends on what an action was
 * meant to do. The rules are the simulation's (crates/ensydo-sync-e2e, convergence/lists.rs),
 * and so is what may be missing: a change that hadn't left the device when its user lost the
 * right to write there, and what was deleted for good.
 */
export class Oracle {
  /** The newest value of each field of each record, by `id field` */
  readonly #fields = new Map<string, Seen>();
  /** The same as it was before the first backup was restored: nothing a restore wrote itself */
  #beforeBackups: ReadonlyMap<string, Seen> | null = null;
  /** Lines of notes and checklists and comments, by their token */
  readonly #lines = new Map<string, Seen & { key: string }>();
  /** The records each task was, a move making another */
  readonly #ids = new Map<string, Set<string>>();
  readonly #keys = new Map<string, string>();
  readonly #parents = new Map<string, Set<string>>();
  readonly #spaces = new Map<string, Set<string>>();
  /** The lists each record was in, by its ID */
  readonly #places = new Map<string, Set<string>>();
  readonly #purged = new Set<string>();
  /** `user list`: who lost the right to write there, at some time */
  readonly #shutOut = new Set<string>();
  /** When somebody left each list, or was taken out of it */
  readonly #left = new Map<string, number[]>();
  /** `user list`: since when they may not write there */
  readonly #noWriting = new Map<string, number>();
  /** When each person said yes to an invitation */
  readonly #accepted = new Map<Person, number[]>();
  /** Lists each person ever had, or was invited to */
  readonly #allowed = new Map<Person, Set<string>>();
  /** `user list`: how often they were invited there */
  readonly #invites = new Map<string, number>();
  /** `user list`: who was asked to be taken out, and not invited again since; what said so before */
  readonly #removed = new Map<string, string>();
  /** Those of them who are out: a device noted it, which it does once the server did it */
  readonly #out = new Set<string>();
  /** `user list`: the newest stamp of whether they're out */
  readonly #noted = new Map<string, string>();
  /** `list file`: files that stayed behind when their task was moved ({@link copied}) */
  readonly #unreachable = new Set<string>();
  readonly problems: string[] = [];
  seen = 0;

  constructor(
    readonly people: Person[],
    /** The time as the log has it */
    readonly time: () => string,
  ) {
    for (const p of people) this.#allowed.set(p, new Set());
  }

  invited(email: string, list: string) {
    const p = this.people.find((p) => p.email === email)!;
    this.#allowed.get(p)!.add(list);
    const at = `${p.user} ${list}`;
    this.#invites.set(at, (this.#invites.get(at) ?? 0) + 1);
    this.#back(at);
  }
  /** (An invitation from before they were taken out may be what they say yes to.) */
  accepts(p: Person) {
    this.#accepted.set(p, [...(this.#accepted.get(p) ?? []), Date.now()]);
    for (const at of this.#removed.keys())
      if (at.startsWith(`${p.user} `) && this.#invites.get(at)! > 1) this.#back(at);
  }
  /**
   * A file's copy for a task that was moved. Refused to somebody just taken out of the list it was
   * in, their moved task goes on without it (and says so); so does any copy made of that one.
   */
  copied(p: Person, { from, to, status }: { from: string; to: string; status: number }) {
    const out = this.#shutOut.has(`${p.user} ${from.split(' ')[0]}`);
    if (status < 300) this.#unreachable.delete(to);
    else if (status === 404 && (out || this.#unreachable.has(from))) this.#unreachable.add(to);
  }
  leftBehind(space: string, file: string) {
    return this.#unreachable.has(`${space} ${file}`);
  }
  /** Whether a task was moved out of one of these lists */
  cameFrom(r: Rec, lists: ReadonlySet<string>) {
    const former: unknown = field(r, 'formerIds');
    return (
      Array.isArray(former) &&
      former.some((id: string) => [...(this.#places.get(id) ?? [])].some((l) => lists.has(l)))
    );
  }
  #back(at: string) {
    this.#removed.delete(at);
    this.#out.delete(at);
  }
  removed(user: string, list: string) {
    this.shutOut(user, list);
    const at = `${user} ${list}`;
    if (!this.#removed.has(at)) this.#removed.set(at, this.#noted.get(at) ?? '');
  }
  shutOut(user: string, list: string) {
    this.#shutOut.add(`${user} ${list}`);
  }
  /** Somebody leaves the list now, or is taken out */
  leaves(list: string) {
    this.#left.set(list, [...(this.#left.get(list) ?? []), Date.now()]);
  }
  /** From now on they may write there, or not any more */
  mayWrite(user: string, list: string, may: boolean) {
    const at = `${user} ${list}`;
    if (may) this.#noWriting.delete(at);
    else if (!this.#noWriting.has(at)) this.#noWriting.set(at, Date.now());
  }
  /**
   * What the log says of a move refused since its mover may not write in that list: from when on,
   * and when they said yes to an invitation after that (to which list, they don't say).
   */
  refusedMove(p: Person, error: string, at: (ms: number) => string, did?: Did) {
    if (did?.act.do !== 'move' || !/`edit` ended with 1: [^]*HTTP 403 no_access\s*$/.test(error))
      return null;
    const { list } = did.act;
    const since = this.#noWriting.get(`${p.user} ${list}`) ?? Infinity;
    if (since > did.until) return null;
    const accepted = (this.#accepted.get(p) ?? []).filter((at) => at >= since && at <= did.until);
    return `move to ${list} refused (403) by ${at(did.until)}: ${p.name} may not write there since ${at(since)}, and accepted invitations after that at ${accepted.map(at).join(', ') || 'no time'}`;
  }
  /**
   * An error the app may show: what somebody asked for was about a list they had just been taken
   * out of, or a task that was there or was deleted for good. With what they did, from when until
   * when: a list handed over while somebody left it.
   */
  rightlyRefused(p: Person, error: string, did?: Did) {
    if (did?.act.do === 'handOver') {
      const { list } = did.act;
      if (
        error.includes(`\`owner\` ended with 1: `) &&
        error.trimEnd().endsWith(`POST /spaces/${list}/shares: HTTP 409`)
      )
        return !!this.#left.get(list)?.some((at) => at >= did.from && at <= did.until);
    }
    const [, kind, id] = /Error: No (list|item) ([0-9a-f-]{36})\b/.exec(error) ?? [];
    if (!id) return false;
    const out = (list: string) => this.#shutOut.has(`${p.user} ${list}`);
    if (kind === 'list') return out(id);
    const key = this.#keys.get(id);
    return !!key && (this.#purged.has(key) || [...this.#spaces.get(key)!].some(out));
  }
  shutOutEmail(email: string, list: string) {
    this.shutOut(this.people.find((p) => p.email === email)!.user, list);
  }
  purged(item: Rec) {
    const go = (key: string) => {
      if (this.#purged.has(key)) return;
      this.#purged.add(key);
      for (const [child, parents] of this.#parents)
        if ([...parents].some((p) => this.#keys.get(p) === key)) go(child);
    };
    go(keyOf(item)!);
  }

  look(d: Device, view: View) {
    const roles = new Map(view.spaces.map((s) => [s.id, s.role]));
    const allowed = this.#allowed.get(d.person)!;
    // A list nobody knew is new, and its maker's.
    const known = (list: string) => [...this.#allowed.values()].some((has) => has.has(list));
    for (const id of [...view.spaces.map((s) => s.id), ...view.records.map((r) => r.spaceId)])
      if (!known(id)) allowed.add(id);
    for (const s of view.spaces) {
      // (What somebody calls themselves and looks like: for everybody they share with.)
      if (s.kind === 'profile') allowed.add(s.id);
      if (!allowed.has(s.id))
        this.problems.push(`${d.name} has the list ${s.id}, which nobody shared with them`);
    }
    for (const r of view.records) {
      const p = r.payload;
      if (!p || OWN.has(p.type)) continue;
      if (!allowed.has(r.spaceId))
        this.problems.push(`${d.name} has ${describe(r)} of a list that's not theirs`);
      if (isOf('member')(r)) this.#noteMember(r, p);
      if (roles.get(r.spaceId) === 'viewer' && r.dirty) continue;
      this.seen++;
      this.#remember(d, r, p);
    }
  }

  /** Backups are restored from here on: what they may bring is what was seen until now */
  backupsComeBack() {
    this.#beforeBackups = new Map(this.#fields);
    this.#commentsBefore = new Map([...this.#comment].map(([at, s]) => [at, s.last]));
  }

  /** What's wrong with the Inbox it shows, with what it had before and after (its own copy) */
  inboxWrong(d: Device, before: View, id: string | null, after: View) {
    if (id && notTheirs(before, id) && notTheirs(after, id))
      return `${d.name}'s Inbox is ${id}, somebody else's list`;
    const area = (v: View) => v.records.some((r) => r.id === id && field(r, 'kind') === 'area');
    if (id && area(before) && area(after)) return `${d.name}'s Inbox is ${id}, an area`;
    // Once the settings name one, no other that others are in is it, whatever its mark says.
    const others = (v: View) => {
      const s = v.spaces.find((s) => s.id === id);
      const noted = notedInbox(v);
      return !!noted && noted !== '?' && noted !== id && !!s && ((s.members ?? 1) > 1 || s.link);
    };
    if (id && others(before) && others(after))
      return `${d.name}'s Inbox is ${id}, which others are in and the settings don't name`;
    const [was, is] = [
      namedInbox(before, d.person, 'spaces'),
      namedInbox(after, d.person, 'spaces'),
    ];
    if (was && was === is)
      return id === is ? null : `${d.name}'s Inbox is ${id}, though the settings name ${is}`;
    if (was || is) return null;
    // Once a sync noted one (or that there's none), the marks don't say it any more: a tab that went
    // offline before the new one came waits for it (view/inbox.rs `the_one`).
    if (inboxNoted(before) || inboxNoted(after)) return null;
    const [a, b] = [ownInboxes(before), ownInboxes(after)];
    if (a.some((i) => b.includes(i)) && !(id && (a.includes(id) || b.includes(id))))
      return `${d.name}'s Inbox is ${id}, though it has one of its own nobody else is in: ${b.join(', ')}`;
    return null;
  }
  /** Added without a list, and the app didn't say it couldn't */
  quickAdded(key: string, d: Device) {
    this.#quick.set(key, d.name);
  }
  readonly #quick = new Map<string, string>();
  get quick() {
    return this.#quick.size;
  }

  #noteMember(r: Rec, p: Payload) {
    const at = `${String(field(r, 'user'))} ${r.spaceId}`;
    const stamp = timeOf(p, 'removed');
    const since = this.#removed.get(at);
    if (since !== undefined && field(r, 'removed') === true && stamp > since) this.#out.add(at);
    if (stamp > (this.#noted.get(at) ?? '')) this.#noted.set(at, stamp);
  }

  #remember(d: Device, r: Rec, p: Payload) {
    const key = isOf('item')(r) ? keyOf(r) : null;
    const base = {
      space: r.spaceId,
      person: d.person,
      device: d.name,
      out: !r.dirty && r.seq > 0,
      on: describe(r),
      last: this.#where(d, r),
    };
    if (key) {
      set(this.#ids, key).add(r.id);
      set(this.#spaces, key).add(r.spaceId);
      set(this.#places, r.id).add(r.spaceId);
      this.#keys.set(r.id, key);
      const parent = field(r, 'parent');
      if (typeof parent === 'string') set(this.#parents, key).add(parent);
    }
    for (const [name, stamp, value] of pieces(p)) {
      const at = `${r.id} ${name}`;
      const was = this.#fields.get(at);
      if (!was || outdone(p, name, was, { stamp, value }))
        this.#fields.set(at, { ...base, stamp, value });
      else if (stamp === was.stamp) {
        was.out ||= base.out || d.name !== was.device;
        if (value === was.value) was.last = base.last;
      }
    }
    if (!key) return;
    const line = (token: string, stamp: string) => {
      const was = this.#lines.get(token);
      if (!was) this.#lines.set(token, { ...base, stamp, value: token, key });
      else {
        was.out ||= base.out || d.name !== was.device;
        was.last = base.last;
      }
    };
    for (const l of String(field(r, 'body') ?? '').match(/\bn\d+\./g) ?? [])
      line(l, timeOf(p, 'body'));
    for (const l of Object.values(checklist(r)))
      if (l.fields.text) line(l.fields.text.split(' ')[0]!, timeOf(p, 'checklist'));
    for (const a of Object.values(files(r))) line(a.fields.name, timeOf(p, 'attachments'));
  }

  /** For the report */
  #where = (d: Device, r: Rec) =>
    `last seen in ${r.id} of the list ${r.spaceId} on ${d.name} at ${this.time()}${r.dirty ? ', not sent' : ''}`;

  /** A change that hadn't left its device when its user lost the right to write there */
  #excused = (s: Seen) => !s.out && this.#shutOut.has(`${s.person.user} ${s.space}`);

  /** `all`: every device and a fresh sign-in of each person, once nothing changes any more */
  check(all: Held[]) {
    this.#complete(all, this.agree(all));
    return this.problems;
  }

  /** The records whose mover may only view where they went, and their originals, which wait for them */
  stuck(all: Held[]) {
    const stuck = new Set<string>();
    for (const { view } of all) {
      const watched = new Set(view.spaces.filter((s) => s.role === 'viewer').map((s) => s.id));
      for (const r of view.records) if (r.dirty && watched.has(r.spaceId)) stuck.add(r.id);
    }
    for (let before = -1; before !== stuck.size;) {
      before = stuck.size;
      for (const { view } of all)
        for (const p of view.purges) if (p.copies?.some((c) => stuck.has(c))) stuck.add(p.id);
    }
    return stuck;
  }

  /**
   * Whether a task is gone from its list on this device alone: moved there to where its user may
   * only view since, and still in the list on each of their other devices.
   */
  movedHereOnly(id: string, list: string, here: Held, all: Held[]) {
    const others = all.filter(
      (h) => h.device !== here.device && h.device.person === here.device.person,
    );
    return (
      this.stuck([here]).has(id) &&
      others.length > 0 &&
      others.every(({ view }) =>
        view.records.some((r) => r.id === id && r.spaceId === list && live(r)),
      )
    );
  }

  /** Every device shows the same, and the server has it; the {@link stuck} ones */
  agree(all: Held[]) {
    const problems = this.problems;
    const stuck = this.stuck(all);
    // Taken out by one device and invited again by another that hadn't heard of it: the list goes
    // on saying they're out (known, see the simulation).
    const away = new Set<string>();
    for (const { view } of all)
      for (const r of view.records)
        if (isOf('member')(r) && field(r, 'removed') === true)
          away.add(`${String(field(r, 'user'))} ${r.spaceId}`);
    const isAway = (d: Device, space: string) => away.has(`${d.person.user} ${space}`);
    for (const { device, view } of all)
      for (const s of view.spaces)
        if (this.#out.has(`${device.person.user} ${s.id}`))
          problems.push(`${device.name} still has the list ${s.id}, which they were taken out of`);

    const shown = all.map(({ device, view }) => {
      const mine = new Map<string, Rec>();
      for (const r of view.records) {
        if (stuck.has(r.id) || isAway(device, r.spaceId) || OWN.has(r.payload?.type ?? ''))
          continue;
        if (r.dirty) problems.push(`${device.name}: ${describe(r)} never got to the server`);
        if (!r.payload || r.pending)
          problems.push(`${device.name}: ${describe(r)} can't be opened`);
        if (r.payload) mine.set(r.id, r);
      }
      return { device, records: mine };
    });
    for (const [i, a] of shown.entries())
      for (const b of shown.slice(0, i)) {
        const same = a.device.person === b.device.person;
        const spaces = (x: typeof a) => new Set([...x.records.values()].map((r) => r.spaceId));
        const [ofA, ofB] = [spaces(a), spaces(b)];
        for (const id of new Set([...a.records.keys(), ...b.records.keys()])) {
          const [x, y] = [a.records.get(id), b.records.get(id)];
          const space = (x ?? y)!.spaceId;
          if (!same && (!ofA.has(space) || !ofB.has(space))) continue;
          if (text(read(x?.payload)) !== text(read(y?.payload)))
            problems.push(
              `${b.device.name} and ${a.device.name} differ on ${describe((x ?? y)!)}:\n  ${text(y?.payload)}\n  ${text(x?.payload)}`,
            );
        }
      }

    return stuck;
  }

  /**
   * Each device has what it had, as it was: nobody changed anything since. (A backup may bring a
   * task back that was deleted for good. It comes under a new ID, and a subtask or a comment that
   * outlived it goes back to it: `name_revived` in the kernel's revived.rs. Or it brings a change to
   * a task that was moved on two devices, which only one of the copies had: #broughtOver.)
   */
  unchanged(when: string, before: Held[], after: Held[]) {
    for (const { device, view } of before) {
      const now = after.find((a) => a.device === device)!.view;
      const records = new Map(now.records.map((r) => [r.id, r]));
      const had = new Set(view.records.filter((r) => r.payload).map((r) => r.id));
      const cameBack = (was: unknown, is: unknown) => {
        if (typeof was !== 'string' || typeof is !== 'string' || had.has(was) || had.has(is))
          return false;
        const task = records.get(is);
        const key = this.#keys.get(was);
        if (!task?.payload || !key || !this.#purged.has(key) || keyOf(task) !== key) return false;
        const former = field(task, 'formerIds');
        return Array.isArray(former) && former.includes(was);
      };
      for (const r of view.records) {
        const is = records.get(r.id);
        if (!r.payload || !is?.payload || !(isOf('item')(r) || isOf('comment')(r))) continue;
        const values = new Map(pieces(is.payload).map(([name, ...rest]) => [name, rest]));
        // What names the task it belongs to
        const owner = isOf('comment')(r) ? 'item' : 'parent';
        for (const [name, stamp, value] of pieces(r.payload)) {
          const [newer, now] = values.get(name) ?? [];
          if (now === value) continue;
          const to = field(is, owner);
          if (
            name === owner &&
            cameBack(field(r, owner), to) &&
            // A comment is always in its task's list
            (owner === 'parent' || records.get(to as string)?.spaceId === is.spaceId)
          )
            continue;
          const gone = (id: string) => !had.has(id) && !records.has(id);
          if (this.#broughtOver(r, is, name, gone)) continue;
          this.problems.push(
            `${when}, ${device.name}: ${describe(r)}: ${name} was ${value} (${stamp}), and is ${newer ? `${now} (${newer})` : 'gone'}` +
              this.#otherCopies(view, r, name) +
              this.#commentBefore(is, name, newer) +
              this.#whereAndKept(before, after, r, is, now ?? value),
          );
        }
      }
    }
  }

  /**
   * Whether a task's value is a newer one that, before the backups, was last seen under the ID of an
   * original that's gone (nightly seed 964894): a backup still had that, and what was changed in it goes to where it
   * moved (moved.rs, `merge_into_moved`). Written over one, a value gets a new time even if it's the
   * older, so this goes by when it was written there, and by the kernel's own note of that.
   */
  #broughtOver(r: Rec, is: Rec, name: string, gone: (id: string) => boolean) {
    const strategies: Record<string, string> = MERGE_STRATEGIES.item;
    if (!isOf('item')(r) || strategies[name] !== 'lww' || SET_BY_MOVE.has(name)) return false;
    const was = timeOf(r.payload!, name);
    const now = timeOf(is.payload!, name);
    const former: unknown = field(is, 'formerIds');
    const had: unknown = field(r, 'formerIds');
    const newest = maxT(r.payload as unknown as FieldPayload);
    return (
      Array.isArray(had) &&
      Array.isArray(former) &&
      had.some((id: string) => {
        const seen = this.#beforeBackups?.get(`${id} ${name}`);
        if (!former.includes(id) || this.#keys.get(id) !== keyOf(r)) return false;
        if (!gone(id) || seen?.value !== text(field(is, name)) || seen.stamp <= was) return false;
        const note = { t: now, fields: { at: seen.stamp } };
        return (
          now === oneAfter(seen.stamp > newest ? seen.stamp : newest, seen.stamp) &&
          text((field(is, 'broughtAt') as Record<string, unknown> | undefined)?.[name]) ===
            text(note)
        );
      })
    );
  }

  /**
   * What the other copies of a moved task had there, and when it was written: whose value came.
   * One this device no longer has: what was last seen of it on any device.
   */
  #otherCopies(view: View, r: Rec, name: string) {
    const key = isOf('item')(r) && keyOf(r);
    if (!key) return '';
    const here = new Map(view.records.map((c) => [c.id, c]));
    return [...new Set([...(this.#ids.get(key) ?? []), ...here.keys()])]
      .filter((id) => id !== r.id)
      .map((id) => {
        const c = here.get(id);
        if (c?.payload) {
          if (!isOf('item')(c) || keyOf(c) !== key) return '';
          const [, stamp, value] = pieces(c.payload).find(([n]) => n === name) ?? [];
          return `\n  its copy ${id} in the list ${c.spaceId} had ${stamp ? `${value} (${stamp})` : 'none'}`;
        }
        const seen = this.#fields.get(`${id} ${name}`);
        if (!this.#ids.get(key)?.has(id)) return '';
        return `\n  its copy ${id}, no longer here, last had ${seen ? `${seen.value} (${seen.stamp}) in the list ${seen.space}` : 'none'}`;
      })
      .join('');
  }

  /** Where the text a comment has now was before the backups */
  #commentBefore(is: Rec, name: string, stamp?: string) {
    const key = isOf('comment')(is) && commentKey(is);
    if (!key || name !== 'body' || !stamp) return '';
    return `\n  that text: ${this.#commentsBefore.get(stamp + key) ?? 'not seen'} before the backups`;
  }

  /**
   * The list a record is in, each device's role there, and which devices had kept the value it has
   * now when its place went (`rescued`): that one wasn't lost, it came back from there.
   */
  #whereAndKept(before: Held[], after: Held[], r: Rec, is: Rec, value: string) {
    // (A text only: a number or null is in there anyway.)
    const kept = (view: View) =>
      /^"./.test(value) && value !== '""' && view.rescued.includes(value);
    const at = (when: string, all: Held[], list: string) =>
      `\n  ${when} in the list ${list}: ` +
      all
        .map(({ device, view }) => {
          const role = view.spaces.find((s) => s.id === list)?.role ?? 'not in it';
          return `${device.name} ${role}${kept(view) ? ', kept that value' : ''}`;
        })
        .join('; ');
    return at('before', before, r.spaceId) + at('now', after, is.spaceId);
  }

  /** Nothing written may be missing */
  #complete(all: Held[], stuck: Set<string>) {
    const problems = this.problems;
    const everything = new Map<string, Rec>();
    for (const { view } of all)
      for (const r of view.records) if (r.payload) everything.set(r.id, r);
    const kept = all.map(({ view }) => view.rescued).join('\n');
    const copies = new Map<string, Rec[]>();
    for (const r of everything.values()) {
      const key = isOf('item')(r) && keyOf(r);
      if (key) copies.set(key, [...(copies.get(key) ?? []), r]);
    }
    for (const [key, by] of this.#quick)
      if (!this.#ids.has(key)) problems.push(`${key}, quick-added on ${by}, never came up`);
    const moved = (key: string) => this.#ids.get(key)!.size > 1;

    for (const [key, ids] of this.#ids) {
      if (this.#purged.has(key)) continue;
      const there = copies.get(key) ?? [];
      if (!there.length) {
        const writes = [...this.#fields].filter(([at]) => ids.has(at.split(' ')[0]!));
        const lost = writes.filter(([, s]) => !this.#excused(s)).map(([, s]) => s.last);
        if (lost.length && !kept.includes(`"${key} #`))
          problems.push(
            `${key} is gone, and nobody deleted it for good; ${[...new Set(lost)].join('; ')}`,
          );
      } else if (there.length > 1 && ids.size === there.length && !key.startsWith('R'))
        // (Moved on two devices at once, both copies stay: known. Each move but one took its
        // original away, or waits where its mover may only view.)
        if (ids.size === 2 && !there.some((r) => stuck.has(r.id)) && !this.#lostSomewhere(ids))
          problems.push(`${key} is there twice, after one move: ${there.map(describe).join(', ')}`);
    }

    for (const [at, s] of this.#fields) {
      const [id, name] = at.split(' ') as [string, string];
      const key = this.#keys.get(id);
      if (key && (this.#purged.has(key) || moved(key))) continue;
      if (this.#excused(s) || kept.includes(id)) continue;
      const now = everything.get(id);
      if (!now) {
        // (A comment goes along with its task, under another ID, and what a list holds goes with
        // the right to see it.)
        if (key || s.on.startsWith('comment') || !this.#still(all, s.space)) continue;
        problems.push(`${s.on} is gone: ${name} ${s.value} (by ${s.device}), ${s.last}`);
        continue;
      }
      const [, stamp, value] = pieces(now.payload!).find(([n]) => n === name) ?? [name, '', ''];
      if (outdone(now.payload!, name, { stamp, value }, s))
        problems.push(
          `${s.on}: lost ${name} = ${s.value} (${s.stamp}, ${s.device}), it's ${value} (${stamp}); ${s.last}`,
        );
      else if (stamp === s.stamp && !MERGED.has(name) && value !== s.value)
        problems.push(`${s.on}: ${name} was ${s.value}, and is ${value} without a newer time`);
    }

    const lines = new Map<string, string>();
    for (const [key, all] of copies) lines.set(key, all.map((r) => text(r.payload)).join('\n'));
    for (const [token, s] of this.#lines) {
      if (this.#purged.has(s.key) || this.#excused(s) || kept.includes(token)) continue;
      const task = lines.get(s.key);
      if (task !== undefined && !task.includes(token))
        problems.push(`${s.key}: lost "${token}", written on ${s.device} (${s.stamp}), ${s.last}`);
    }
    this.#comments(everything, copies, kept);
  }

  /** Comments go along with a moved task under a new ID: told by their token */
  #comments(everything: Map<string, Rec>, copies: Map<string, Rec[]>, kept: string) {
    const there = new Map<string, Rec[]>();
    for (const r of everything.values()) {
      const key = isOf('comment')(r) && commentKey(r);
      if (key) there.set(key, [...(there.get(key) ?? []), r]);
    }
    const last = new Map<string, Seen>();
    for (const s of this.#comment.values())
      if (!this.#excused(s) && s.stamp > (last.get(s.on)?.stamp ?? '')) last.set(s.on, s);
    for (const [key, s] of last) {
      const task = this.#keys.get(this.#commentOn.get(key)!);
      if (!task || this.#purged.has(task) || !copies.has(task) || kept.includes(`"${key} #`))
        continue;
      const now = there.get(key) ?? [];
      if (!now.length)
        this.problems.push(`${task}: the comment ${key} is gone (${s.device}), ${s.last}`);
      else if (!now.some((r) => timeOf(r.payload!, 'body') >= s.stamp))
        this.problems.push(`${task}: lost the comment ${s.value} (${s.device}), ${s.last}`);
    }
  }
  readonly #comment = new Map<string, Seen>();
  /** Where each text of a comment was last seen before the first backup was restored */
  #commentsBefore: ReadonlyMap<string, string> = new Map();
  readonly #commentOn = new Map<string, string>();
  /** Comments, noted apart from `look`'s records */
  lookAtComments(d: Device, view: View) {
    const viewer = new Set(view.spaces.filter((s) => s.role === 'viewer').map((s) => s.id));
    for (const r of view.records) {
      const key = isOf('comment')(r) && live(r) && commentKey(r);
      if (!key || (r.dirty && viewer.has(r.spaceId))) continue;
      this.#commentOn.set(key, String(field(r, 'item')));
      const stamp = timeOf(r.payload!, 'body');
      const out = !r.dirty && r.seq > 0;
      const was = this.#comment.get(stamp + key);
      if (was) {
        was.out ||= out || was.device !== d.name;
        was.last = this.#where(d, r);
      } else
        this.#comment.set(stamp + key, {
          stamp,
          value: String(field(r, 'body')),
          on: key,
          space: r.spaceId,
          person: d.person,
          device: d.name,
          out,
          last: this.#where(d, r),
        });
    }
  }

  #still = (all: { view: View }[], space: string) =>
    all.some(({ view }) => view.spaces.some((s) => s.id === space));
  /** Whether somebody lost their right to write in one of the lists these were in */
  #lostSomewhere = (ids: Set<string>) =>
    [...ids].some((id) => {
      const s = [...this.#fields].find(([at]) => at.startsWith(id))?.[1];
      return s && [...this.#shutOut].some((x) => x.endsWith(s.space));
    });

  get counts() {
    return `${this.#ids.size} tasks, ${this.#lines.size} lines and files, ${this.#comment.size} comments' texts, ${this.#fields.size} values`;
  }
}

/** Texts of both may be put together under one time: their lines are checked by token */
const MERGED = new Set(['body', 'broughtAt', 'formerIds']);

/**
 * Whether `b` is the one that stays of a field's two values: the newer one, but the larger one
 * where the merge keeps that, whichever was written last. Only two numbers have a larger one
 * (merge.rs, `max`).
 */
function outdone(
  p: Payload,
  name: string,
  a: { stamp: string; value: string },
  b: { stamp: string; value: string },
) {
  const strategies: Record<string, Record<string, string>> = MERGE_STRATEGIES;
  if (strategies[p.type]?.[name] === 'max') {
    const [x, y] = [a, b].map(({ value }) => (value === '' ? NaN : Number(value))) as [
      number,
      number,
    ];
    if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return x < y;
  }
  return a.stamp < b.stamp;
}

/** What has a time of its own in a record: a field, or one of a checklist line, a day, a file */
function pieces(p: Payload): [name: string, stamp: string, value: string][] {
  return Object.entries(p.fields ?? {}).flatMap(([name, value]) => {
    const entries = value && typeof value === 'object' ? Object.entries(value as object) : [];
    if (entries.length && entries.every(([, e]) => isPiece(e)))
      return entries.flatMap(([id, e]) =>
        pieces(e as Payload).map(([n, stamp, v]): [string, string, string] => [
          `${name}/${id}/${n}`,
          stamp,
          v,
        ]),
      );
    return [[name, timeOf(p, name), text(value)]];
  });
}
const isPiece = (e: unknown) => !!e && typeof e === 'object' && 'fields' in e && 't' in e;

const set = (of: Map<string, Set<string>>, key: string) => {
  let s = of.get(key);
  if (!s) of.set(key, (s = new Set()));
  return s;
};

export function describe(r: Rec) {
  const name = field(r, 'title') ?? field(r, 'name') ?? field(r, 'body');
  const say = typeof name === 'string' ? ` "${name.slice(0, 24)}"` : '';
  return `${r.payload?.type ?? 'record'}${say} ${r.id}`;
}
