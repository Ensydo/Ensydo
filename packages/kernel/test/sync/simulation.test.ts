/**
 * A randomized simulation of one user's devices working on the same lists and syncing through a
 * server (FakeServer), to find what hand-written cases miss: orders of edits, syncs, moves and
 * purges nobody thought of. Each run plays a seeded sequence of operations (tasks created, titles
 * and descriptions edited, checklist lines and comments added, comments edited and deleted, tasks
 * completed, nested, moved, trashed, restored and deleted for good, syncs started while others run,
 * devices going offline, clocks off by minutes), then lets every device sync until nothing changes
 * and checks:
 * - every device ends up with the same records, nothing dirty or pending;
 * - nothing the user did is lost: a task that wasn't deleted for good is still there (where it
 *   was moved to), with every line added to its description, every checklist line and every
 *   comment, and a title somebody gave it (for a task never moved, the last one by HLC time); a
 *   comment doesn't go back to a text somebody replaced, and a deleted one stays deleted;
 * - walks down every task's subtasks end, whatever loops concurrent nesting made;
 * - every list's records are under the newest version of its key, after rotations and
 *   re-encryption (YVQr8X52) mid-run, with devices offline or syncing at the time.
 *
 * CI runs SEEDS, and SKEWED_SEEDS with clocks off; .github/workflows/nightly.yml 500 random
 * ones nightly, with and without skew.
 * More: `SYNC_SIM_RUNS=200 pnpm --filter @ensydo/kernel exec vitest run
 * src/sync/simulation.test.ts` (random seeds; a failure prints its seed); one seed again:
 * `SYNC_SIM_SEED=<seed>`, which replays exactly. `SYNC_SIM_LISTS=1` with either: lists are deleted
 * and brought back too, and tasks restored from deleted ones to the Inbox (Y4PC6e3H), as for
 * LIST_SEEDS. `SYNC_SIM_SHOPPING=1` with either: two lists are turned into shopping lists and back,
 * things are added to them and moved between their groups on devices of both languages, and one
 * device's app doesn't know them (MwduwHc4), as for SHOPPING_SEEDS. Then also: where a person put
 * something holds, every group is there once (unless the list was turned on again), and nothing open is left without one.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '@ensydo/kernel';
import { newId } from '@ensydo/kernel';
import { generateKey } from '@ensydo/kernel';
import { timeOf } from '@ensydo/kernel';
import {
  createComment,
  createItem,
  createList,
  deleteComment,
  descendantIds,
  editComment,
  moveTree,
  project,
  purgeItems,
  restoreItem,
  setShoppingWords,
  sortShopping,
  trashTree,
  turnOffShopping,
  turnOnShopping,
  undoShoppingOff,
  undoShoppingOn,
  updateChecklist,
  updateItem,
  updateList,
} from '@ensydo/kernel';
import type { CommentPayload, ItemPayload } from '../../src/types/schema';
import { setHost } from '../../src/shell/host';
import { withChanges } from '../internal';
import { rotateSpaceKey } from '@ensydo/kernel';
import { parseKeyId, SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import type { LocalRecord } from '../../src/types/sync/storage';
import type { Transport } from '../../src/types/sync/transport';

/** Core has no Node types; vitest runs in Node */
const env =
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** Seeds every CI run plays */
const SEEDS = [
  1, 2, 3, 4, 5, 6, 7, 8,
  // Two comments of one time: a move mixed them up, and one text replaced the other (3YMPFhue).
  404121131, 942504266, 2046879192,
  // A description line lost once (PRGjCC2M), when IDs still came from the host: kept as a seed.
  1544614340,
  // A comment's deletion undone: its task was moved on two devices, the comment on the copy the
  // deletion didn't name (BN754RI5).
  400203,
  // An edited comment's old text back: its task was moved on during the sync that brought the
  // comment over, which looked for it on live tasks only (BN754RI5).
  404643,
  // Two copies in one list, rightly: the first was in the trash when the second's device heard of
  // it, once as its original had been put there, once as the copy was made of a trashed task.
  942303575, 1331696986,
];
/**
 * Seeds found before the simulation edited and deleted comments: played without, since with it
 * they'd play something else and no longer show what they were kept for.
 */
const WITHOUT_COMMENT_EDITS = new Set([
  404121131, 942504266, 2046879192, 1544614340, 705524310, 2048878878, 1707654212,
]);
/** Seeds every CI run plays with clocks off by up to 5 minutes: ones the nightly found red */
const SKEWED_SEEDS = [
  // A subtask followed its moved parent on two devices; the later copy undid an edit (iTyjV347).
  705524310,
  // Two comments of one time, as in SEEDS.
  2048878878,
  // Two devices brought a description over with a time each; the next line, written on the one
  // whose clock was behind, was lost (PRGjCC2M).
  1707654212,
  // The second of two edits of a comment, the first brought over to the moved task before it, was
  // lost (BN754RI5).
  692121114,
  // Two copies in one list: a push heard that the old task was gone while the move that made one
  // of them ran, so the move had nothing left to delete (BN754RI5).
  145506218,
];
/**
 * Seeds every CI run plays with lists deleted and brought back too: a switch, as the others would
 * play something else with it.
 */
const LIST_SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
/** Seeds every CI run plays with shopping lists: a switch too, for the same reason */
const SHOPPING_SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const STEPS = 160;
const DEVICES = 3;
/** How far devices' clocks are off at most (SYNC_SIM_SKEW) */
const SKEW_MINUTES = Number(env.SYNC_SIM_SKEW ?? 0);
/** Whether seeds given by hand delete lists (SYNC_SIM_LISTS) */
const DELETE_LISTS = env.SYNC_SIM_LISTS === '1';
/** Whether seeds given by hand have shopping lists (SYNC_SIM_SHOPPING) */
const SHOPPING = env.SYNC_SIM_SHOPPING === '1';
const WORDS = readFileSync(
  new URL('../../../../crates/ensydo-kernel/data/shopping-words.txt', import.meta.url),
  'utf8',
);
/** Things to buy: of several groups, one of them twice, and one no list knows */
const THINGS = ['Milch', 'Butter', '2 apples', 'Brot', 'Hafermilch', 'Batteries', 'Zorgblatt'];

/** mulberry32: small, seedable, good enough to pick operations */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick<T>(xs: readonly T[]): T | undefined {
      return xs.length ? xs[Math.floor(next() * xs.length)] : undefined;
    },
    chance: (p: number) => next() < p,
  };
}

interface Device {
  name: string;
  engine: SyncEngine;
  storage: MemoryStorage;
  online: boolean;
  /** A sync started and not awaited yet */
  syncing: Promise<void> | null;
}

/** What the user did to one comment, wherever it went */
interface Comment {
  /** Every text it was given, the first one first */
  texts: string[];
  /** The ones somebody saw and wrote another over */
  replaced: Set<string>;
  deleted: boolean;
}

/** What the user did to one task, wherever it went (keyed by the ID it was created with) */
interface Task {
  origin: string;
  list: string;
  titles: { token: string; t: string }[];
  lines: string[];
  entries: string[];
  /** The sections people put it into */
  places: { section: string; t: string }[];
  comments: Comment[];
  moved: boolean;
  purged: boolean;
}

/** A task in the trace: the ID it was created with, and the record's where that differs */
const at = (x: { task: { origin: string }; record: { id: string } }) =>
  x.record.id === x.task.origin
    ? x.task.origin.slice(0, 6)
    : `${x.task.origin.slice(0, 6)}@${x.record.id.slice(0, 6)}`;

const item = (r: LocalRecord | undefined) =>
  r?.payload?.type === 'item' ? (r.payload as ItemPayload) : null;

class Simulation {
  readonly rand;
  /** Virtual time; each device's clock is this plus its skew */
  now = Date.UTC(2026, 10, 4, 9);
  readonly server = new FakeServer(40);
  readonly devices: Device[] = [];
  readonly lists: string[] = [];
  readonly tasks: Task[] = [];
  /** Every ID a task had, to the ID it was created with */
  readonly alias = new Map<string, string>();
  readonly trace: string[] = [];
  /** Tasks that ended up with two copies (moved to different lists at once) */
  readonly duplicates: string[] = [];
  /** How many tasks were restored to the Inbox, their list being deleted */
  toInbox = 0;
  /** Of these, the ones in one list that nothing could join (`whyTwice`) */
  readonly inOneList: string[] = [];
  /**
   * When a record got to the server, and of the device it came from then: what it had last pulled
   * (both as server seqs), and the tasks it had had in the trash
   */
  readonly arrived = new Map<string, { seq: number; pulled: number; trashed: Set<string> }>();
  /** The copies of a task a list had when the user moved the task there once more, by the new ID */
  readonly besides = new Map<string, Set<string>>();
  /** Lists whose turning on was undone */
  readonly undone = new Set<string>();
  /** How many tasks are where a person put them, checked */
  placed = 0;
  /** What the last turning on or off of a shopping list did, to undo it */
  private turned: { d: Device; list: string; undo: () => Promise<void> } | null = null;
  /** Lists turned on more than once: a device that didn't know may have left groups of before */
  readonly again = new Set<string>();
  private tokens = 0;

  constructor(
    readonly seed: number,
    readonly skewMinutes: number,
    readonly deleteLists: boolean,
    readonly shopping = false,
    readonly commentEdits = !WITHOUT_COMMENT_EDITS.has(seed),
  ) {
    this.rand = random(seed);
    // With and without a sync epoch: a new device's first pull goes on differently (first_pull).
    if (seed % 2) this.server.epoch = 'epoch-1';
  }

  token(kind: string) {
    return `${kind}-${++this.tokens}`;
  }

  /** The server's transport, noting what each device had heard when a record of it arrived */
  private transport(trashed: Set<string>): Transport {
    const inner = this.server.transport();
    let pulled = 0;
    return {
      ...inner,
      // (Its own promises, not awaited ones: a tick more would make every seed play differently.)
      pull: (cursors) => {
        const seq = this.server.seq;
        const answer = inner.pull(cursors);
        void answer.then((res) => {
          if (!res.more) pulled = seq;
        });
        return answer;
      },
      push: (req) => {
        const answer = inner.push(req);
        void answer.then((res) => {
          for (const r of res.accepted)
            if (!this.arrived.has(r.id))
              this.arrived.set(r.id, { seq: r.seq, pulled, trashed: new Set(trashed) });
        });
        return answer;
      },
    };
  }

  /**
   * Why the device that sent the later of two copies couldn't join it into the other one before:
   * it hadn't heard of that, one of them was in the trash there (and was restored since, which
   * no join may undo), or that was in the list already when the user moved the task there. Null
   * when it could have.
   */
  whyTwice(a: string, b: string): 'at once' | 'trashed' | 'there already' | null {
    const [first, second] = [a, b]
      .map((id) => ({ id, at: this.arrived.get(id) }))
      .sort((x, y) => (x.at?.seq ?? 0) - (y.at?.seq ?? 0));
    if (!first?.at || !second?.at) return null;
    if (second.at.pulled < first.at.seq) return 'at once';
    if ([first.id, second.id].some((id) => second.at!.trashed.has(id))) return 'trashed';
    return this.besides.get(second.id)?.has(first.id) ? 'there already' : null;
  }

  async setup() {
    const masterKey = await generateKey();
    for (let i = 0; i < DEVICES; i++) {
      const storage = new MemoryStorage();
      const trashed = new Set<string>();
      // Whoever put it there: the user here, one elsewhere, a parent's trash. Synchronously, as an
      // await more would make every seed play differently.
      const { records } = storage as unknown as { records: Map<string, LocalRecord> };
      const set = records.set.bind(records);
      records.set = (key, r) => {
        if (item(r)?.fields.deletedAt) trashed.add(r.id);
        return set(key, r);
      };
      // Clocks off by up to ±SKEW_MINUTES, as phones and laptops are.
      const skew = i === 0 ? 0 : (this.rand.next() - 0.5) * 2 * this.skewMinutes * 60_000;
      const engine = await SyncEngine.create({
        storage,
        transport: this.transport(trashed),
        userId: FAKE_USER_ID,
        masterKey,
        clock: () => Math.round(this.now + skew),
        historyHoldMs: 0,
      });
      // The last device's app doesn't know shopping lists; the others' speak a language each.
      if (this.shopping && i < DEVICES - 1) setShoppingWords(engine, WORDS, i === 1);
      this.devices.push({ name: `d${i}`, engine, storage, online: true, syncing: null });
    }
    const first = this.devices[0]!.engine;
    this.lists.push(await createList(first, { name: 'Inbox', order: 'a0', inbox: true }));
    this.lists.push(await createList(first, { name: 'Work', order: 'a1' }));
    this.lists.push(await createList(first, { name: 'Home', order: 'a2' }));
    for (const d of this.devices) await d.engine.sync();
  }

  /** The device's records, learning the IDs moves gave tasks there */
  async records(d: Device): Promise<Map<string, LocalRecord>> {
    const all = await d.storage.all();
    for (const r of all) {
      const p = item(r);
      if (!p || this.alias.has(r.id)) continue;
      const from = (p.fields.formerIds ?? []).find((id) => this.alias.has(id));
      if (!from) continue;
      // Moved by rejoinMoved (a subtask or comment whose task moved elsewhere)
      const origin = this.alias.get(from)!;
      this.alias.set(r.id, origin);
      const t = this.tasks.find((t) => t.origin === origin);
      if (t) t.moved = true;
    }
    return new Map(all.map((r) => [r.id, r]));
  }

  /** The device's live record of each task it has, in the order they were created */
  async local(d: Device) {
    const records = await this.records(d);
    const byOrigin = new Map<string, LocalRecord>();
    for (const r of records.values()) {
      const origin = this.alias.get(r.id);
      const p = item(r);
      if (origin && p) byOrigin.set(origin, r);
    }
    return this.tasks
      .filter((t) => byOrigin.has(t.origin))
      .map((t) => ({
        task: t,
        record: byOrigin.get(t.origin)!,
        payload: item(byOrigin.get(t.origin))!,
      }));
  }

  private log(d: Device, what: string) {
    this.trace.push(`${this.now - Date.UTC(2026, 10, 4, 9)} ${d.name} ${what}`);
  }

  private async titleOf(d: Device, id: string, t: Task, token: string) {
    const p = item((await d.storage.get(id)) ?? undefined);
    // Moved away by a sync running meanwhile (the title goes to the copy): any title given counts.
    if (!p) t.moved = true;
    t.titles.push({ token, t: p ? timeOf(p, 'title') : '' });
  }

  async step() {
    this.now += 1 + this.rand.int(3000);
    const d = this.rand.pick(this.devices)!;
    try {
      await this.act(d);
    } catch (err) {
      // A sync left running took the task away meanwhile (moved or deleted for good elsewhere),
      // as when someone edits a task that just went: the edit isn't made.
      if (!(err instanceof Error && /^No (item|comment|record) /.test(err.message))) throw err;
      this.log(d, `gone meanwhile: ${err.message.slice(-36, -30)}`);
    }
  }

  /** Notes the tasks a move takes along, and says which in `moved` */
  private follow(d: Device, to: string, moved: string[]) {
    return (from: string, copy: string) => {
      // Read synchronously: an await here would make every seed play differently.
      const { records } = d.storage as unknown as { records: Map<string, LocalRecord> };
      const there = [...records.values()].filter(
        (r) => r.id !== copy && r.spaceId === to && item(r)?.fields.formerIds?.at(-1) === from,
      );
      this.besides.set(copy, new Set(there.map((r) => r.id)));
      const origin = this.alias.get(from);
      if (!origin) return;
      this.alias.set(copy, origin);
      const t = this.tasks.find((t) => t.origin === origin)!;
      t.moved = true;
      t.list = to;
      moved.push(`${origin.slice(0, 6)}@${from.slice(0, 6)}->${copy.slice(0, 6)}`);
    };
  }

  /** Deletes a list or brings it back, or restores a task of a deleted one, now and then */
  private async actOnLists(d: Device, trashed: Awaited<ReturnType<Simulation['local']>>) {
    if (!this.rand.chance(0.1)) return false;
    const deleted = new Set<string>();
    for (const r of await d.storage.all())
      if (r.payload?.type === 'list' && r.payload.fields.deletedAt) deleted.add(r.spaceId);
    const x = this.rand.pick(trashed.filter((x) => deleted.has(x.record.spaceId)));
    if (x && this.rand.chance(0.6)) {
      await this.restore(d, x);
      return true;
    }
    const list = this.rand.pick(this.lists.slice(1))!;
    const deletedAt = deleted.has(list) ? null : new Date(this.now).toISOString();
    await updateList(d.engine, list, { deletedAt });
    this.log(d, `${deletedAt ? 'delete' : 'bring back'} list ${this.lists.indexOf(list)}`);
    return true;
  }

  private async restore(d: Device, x: { task: Task; record: LocalRecord }) {
    const moved: string[] = [];
    const inbox = this.lists[0]!;
    const res = await restoreItem(d.engine, x.record.id, this.follow(d, inbox, moved));
    if (res?.inbox) {
      expect(res.inbox).toBe(inbox);
      this.toInbox++;
    }
    this.log(d, `restore ${at(x)}${moved.length ? ` to the Inbox: ${moved.join(',')}` : ''}`);
  }

  /** Turns a shopping list on or off, undoes that, or adds or moves something in one */
  private async shop(d: Device, open: Awaited<ReturnType<Simulation['local']>>) {
    if (!this.rand.chance(0.35)) return false;
    const list = this.rand.pick(this.lists.slice(1))!;
    const n = this.lists.indexOf(list);
    const knows = d !== this.devices.at(-1);
    const roll = this.rand.int(100);
    if (roll < 18) {
      if (!knows) return false;
      const on = project(await d.storage.all()).lists.find((l) => l.id === list)?.shopping;
      if (!on) {
        const done = await turnOnShopping(d.engine, list);
        const { fields } = (await d.storage.get(list))!.payload as {
          fields: { shopping?: unknown };
        };
        if ((fields.shopping as { round: number }).round > 1) this.again.add(list);
        this.turned = {
          d,
          list,
          undo: () => (this.undone.add(list), undoShoppingOn(d.engine, list, done, this.now)),
        };
      } else {
        const done = await turnOffShopping(d.engine, list, this.now);
        this.turned = { d, list, undo: () => undoShoppingOff(d.engine, list, done) };
      }
      this.log(d, `shopping ${on ? 'off' : 'on'} ${n}`);
    } else if (roll < 24) {
      const last = this.turned;
      if (!last) return false;
      this.turned = null;
      await last.undo();
      this.log(last.d, `undo shopping ${this.lists.indexOf(last.list)}`);
    } else if (roll < 34) {
      if (!knows) return false;
      this.log(d, `sort: ${await sortShopping(d.engine)}`);
    } else if (roll < 65) {
      const token = `${this.rand.pick(THINGS)!} (${this.token('title')})`;
      await this.create(d, list, token);
    } else {
      const view = project(await d.storage.all());
      const x = this.rand.pick(open.filter((x) => x.record.spaceId === list));
      const to = this.rand.pick(view.lists.find((l) => l.id === list)?.sections ?? []);
      if (!x || !to || to.id === x.payload.fields.section) return false;
      await updateItem(d.engine, x.record.id, { section: to.id });
      const p = item((await d.storage.get(x.record.id)) ?? undefined);
      if (p) x.task.places.push({ section: to.id, t: timeOf(p, 'section') });
      else x.task.moved = true;
      this.log(d, `put ${at(x)} under ${to.name}`);
    }
    return true;
  }

  private async create(
    d: Device,
    list: string,
    token: string,
    parent?: { id: string; of?: string },
  ) {
    const id = await createItem(d.engine, list, {
      title: token,
      order: 'a0',
      ...(parent ? { parent: parent.id } : {}),
    });
    const t: Task = {
      origin: id,
      list,
      titles: [],
      lines: [],
      entries: [],
      places: [],
      comments: [],
      moved: false,
      purged: false,
    };
    this.tasks.push(t);
    this.alias.set(id, id);
    await this.titleOf(d, id, t, token);
    this.log(d, `create ${token} ${id.slice(0, 6)}${parent ? ` under ${parent.of}` : ''}`);
  }

  private async act(d: Device) {
    const local = await this.local(d);
    const open = local.filter((x) => !x.payload.fields.deletedAt);
    const trashed = local.filter((x) => x.payload.fields.deletedAt);
    const pickOpen = () => this.rand.pick(open);
    if (this.deleteLists && (await this.actOnLists(d, trashed))) return;
    if (this.shopping && (await this.shop(d, open))) return;
    const roll = this.rand.int(100);

    if (roll < 14) {
      // A new task, sometimes a subtask of one in the same list
      const list = this.rand.pick(this.lists)!;
      const parent = this.rand.chance(0.3)
        ? this.rand.pick(open.filter((x) => x.record.spaceId === list))
        : undefined;
      await this.create(
        d,
        list,
        this.token('title'),
        parent && { id: parent.record.id, of: parent.task.titles[0]?.token },
      );
    } else if (roll < 26) {
      const x = pickOpen();
      if (!x) return;
      const token = this.token('title');
      await updateItem(d.engine, x.record.id, { title: token });
      await this.titleOf(d, x.record.id, x.task, token);
      this.log(d, `title ${at(x)} = ${token}`);
    } else if (roll < 36) {
      const x = pickOpen();
      if (!x) return;
      const token = this.token('line');
      // Appended to the text as it is when written: a sync running meanwhile may have merged in
      // lines from elsewhere, which writing back an older read would delete (as typing over it).
      const keyId = (await d.engine.currentKeyId(x.record.spaceId)) ?? x.record.keyId;
      const clock = d.engine.editClock();
      await d.engine.write({ spaceId: x.record.spaceId, id: x.record.id, keyId }, (cur) => {
        if (cur?.type !== 'item') throw new Error(`No item ${x.record.id}`);
        const p = cur;
        const body = p.fields.body ? `${p.fields.body}\n${token}` : token;
        return withChanges(d.engine, p, { body }, clock);
      });
      x.task.lines.push(token);
      this.log(d, `body ${at(x)} += ${token}`);
    } else if (roll < 42) {
      const x = pickOpen();
      if (!x) return;
      const token = this.token('entry');
      await updateChecklist(d.engine, x.record.id, {
        [await newId()]: { text: token, order: 'a0' },
      });
      x.task.entries.push(token);
      this.log(d, `checklist ${at(x)} + ${token}`);
    } else if (roll < 48) {
      const x = pickOpen();
      if (!x) return;
      if (this.commentEdits && (await this.changeComment(d, x))) return;
      const token = this.token('comment');
      await createComment(d.engine, x.record.id, { body: token, author: FAKE_USER_ID });
      x.task.comments.push({ texts: [token], replaced: new Set(), deleted: false });
      this.log(d, `comment ${at(x)} + ${token}`);
    } else if (roll < 53) {
      const x = pickOpen();
      if (!x) return;
      const completedAt = x.payload.fields.completedAt ? null : new Date(this.now).toISOString();
      await updateItem(d.engine, x.record.id, { completedAt });
      this.log(d, `${completedAt ? 'complete' : 'reopen'} ${at(x)}`);
    } else if (roll < 57) {
      const x = pickOpen();
      if (!x) return;
      await trashTree(d.engine, x.record.id);
      this.log(d, `trash ${at(x)}`);
    } else if (roll < 60) {
      const x = this.rand.pick(trashed);
      if (!x) return;
      if (this.deleteLists) return this.restore(d, x);
      await updateItem(d.engine, x.record.id, { deletedAt: null });
      this.log(d, `restore ${at(x)}`);
    } else if (roll < 62) {
      // Empty trash: everything in it, deleted for good
      if (!trashed.length) return;
      await purgeItems(
        d.engine,
        trashed.map((x) => x.record.id),
      );
      for (const x of trashed) x.task.purged = true;
      this.log(d, `empty trash ${trashed.map(at).join(',')}`);
    } else if (roll < 67) {
      const x = pickOpen();
      const to = this.rand.pick(this.lists.filter((l) => l !== x?.record.spaceId));
      if (!x || !to) return;
      const moved: string[] = [];
      await moveTree(d.engine, x.record.id, to, null, this.follow(d, to, moved));
      this.log(d, `move ${moved.join(',')} to ${this.lists.indexOf(to)}`);
    } else if (roll < 71) {
      // Make it a subtask of another task in its list (not of its own subtasks), or top-level again
      const x = pickOpen();
      if (!x) return;
      if (x.payload.fields.parent && this.rand.chance(0.4)) {
        await updateItem(d.engine, x.record.id, { parent: null });
        this.log(d, `unnest ${x.task.origin.slice(0, 6)}`);
        return;
      }
      const below = new Set(await descendantIds(d.engine, x.record.id));
      const parent = this.rand.pick(
        open.filter(
          (y) => y.record.spaceId === x.record.spaceId && y !== x && !below.has(y.record.id),
        ),
      );
      if (!parent) return;
      await updateItem(d.engine, x.record.id, { parent: parent.record.id });
      this.log(d, `nest ${x.task.origin.slice(0, 6)} under ${parent.task.origin.slice(0, 6)}`);
    } else if (roll < 73) {
      d.online = !d.online;
      this.log(d, d.online ? 'online' : 'offline');
    } else if (roll < 74) {
      // A new key for a list (someone was removed), made while other syncs may be running
      if (!d.online) return;
      const list = this.rand.pick(this.lists)!;
      const version = await rotateSpaceKey(d.engine, list);
      this.log(d, `rotate ${this.lists.indexOf(list)} to v${version}`);
    } else if (roll < 76) {
      // What's still under an older key goes under the newest at the next sync (a step of it)
      const list = this.rand.pick(this.lists)!;
      const n = await d.engine.reencrypt(list, 1 + this.rand.int(20));
      this.log(d, `reencrypt ${this.lists.indexOf(list)}: ${n}`);
    } else if (roll < 88) {
      // A sync, left running while the next operations happen (as an app does)
      if (!d.online || d.syncing) return;
      d.syncing = d.engine.sync().finally(() => (d.syncing = null));
      this.log(d, 'sync started');
    } else {
      if (!d.syncing) return;
      await d.syncing;
      this.log(d, 'sync done');
    }
  }

  /** Edits or deletes one of the task's comments, half of the time where it has one here */
  private async changeComment(
    d: Device,
    x: { task: Task; record: { id: string } },
  ): Promise<boolean> {
    const here = (await d.storage.all()).flatMap((r) => {
      const f = r.payload?.type === 'comment' ? (r.payload as CommentPayload).fields : null;
      const comment = x.task.comments.find((c) => f && c.texts.includes(f.body));
      return f?.item === x.record.id && !f.deletedAt && comment
        ? [{ id: r.id, body: f.body, comment }]
        : [];
    });
    const c = this.rand.chance(0.5) ? this.rand.pick(here) : undefined;
    if (!c) return false;
    if (this.rand.chance(0.25)) {
      await deleteComment(d.engine, c.id, new Date(this.now).toISOString());
      c.comment.deleted = true;
      this.log(d, `delete comment ${at(x)} ${c.body}`);
      return true;
    }
    const token = this.token('comment');
    await editComment(d.engine, c.id, token);
    c.comment.texts.push(token);
    c.comment.replaced.add(c.body);
    this.log(d, `edit comment ${at(x)} ${c.body} = ${token}`);
    return true;
  }

  /** Every device online, syncing until a whole round changes nothing; how many rounds it took */
  async settle(): Promise<number> {
    for (const d of this.devices) {
      d.online = true;
      await d.syncing;
    }
    for (let round = 1; round <= 8; round++) {
      const seq = this.server.seq;
      for (const d of this.devices) {
        // The owner's re-encryption after each sync (nesting.ts reencryptLists)
        for (const list of this.lists) await d.engine.reencrypt(list);
        await d.engine.sync();
        // What an app does after a sync that brought something
        if (this.shopping && d !== this.devices.at(-1)) await sortShopping(d.engine);
      }
      const dirty = (await Promise.all(this.devices.map((d) => d.storage.dirty()))).flat();
      if (this.server.seq === seq && !dirty.length) return round;
    }
    return Infinity;
  }
}

/** What has to hold once every device synced; failures as readable lines */
async function check(sim: Simulation): Promise<string[]> {
  const problems: string[] = [];
  const views = await Promise.all(sim.devices.map((d) => sim.records(d)));
  const shown = (m: Map<string, LocalRecord>) =>
    new Map(
      [...m.values()]
        .filter((r) => r.payload && r.payload.type !== 'log')
        .map((r) => [r.id, canonicalJson(r.payload)]),
    );

  // The same records everywhere, nothing left to push or to open
  const first = shown(views[0]!);
  views.forEach((m, i) => {
    const records = [...m.values()];
    const dirty = records.filter((r) => r.dirty).length;
    const pending = records.filter((r) => r.pending).length;
    if (dirty || pending) problems.push(`d${i}: ${dirty} dirty, ${pending} pending after settling`);
    if (i === 0) return;
    const other = shown(m);
    for (const [id, json] of first)
      if (other.get(id) !== json)
        problems.push(
          `d${i} differs from d0 on ${id.slice(0, 6)}: ${other.has(id) ? 'payload' : 'missing'}`,
        );
    for (const id of other.keys())
      if (!first.has(id)) problems.push(`d${i} has ${id.slice(0, 6)}, d0 not`);
  });

  // Nothing the user did is lost
  const records = views[0]!;
  // A task moved on two devices before either heard of the other's move is copied twice. In
  // different lists both copies stay (nothing is lost), so what was done to it is looked for in all
  // of them. In the same list they have to become one (BN754RI5), unless both had to get to the
  // server: then someone may already have deleted one of them as one too many, and joining them
  // would lose the task.
  const copied = new Map<string, string[]>();
  for (const r of records.values()) {
    const f = item(r)?.fields;
    const from = f?.formerIds?.at(-1);
    if (!from || f!.deletedAt) continue;
    const key = `${r.spaceId} ${from}`;
    for (const other of copied.get(key) ?? []) {
      const both = `${other.slice(0, 6)} and ${r.id.slice(0, 6)}`;
      const why = sim.whyTwice(other, r.id);
      if (why) sim.inOneList.push(`${both}: ${why}`);
      else problems.push(`${both} are one task in one list`);
    }
    copied.set(key, [...(copied.get(key) ?? []), r.id]);
  }
  const live = new Map<string, LocalRecord[]>();
  for (const r of records.values()) {
    const origin = sim.alias.get(r.id);
    if (origin && item(r)) live.set(origin, [...(live.get(origin) ?? []), r]);
  }
  const comments = [...records.values()]
    .filter((r) => r.payload?.type === 'comment')
    .map((r) => (r.payload as CommentPayload).fields);
  for (const t of sim.tasks) {
    if (t.purged) continue;
    const copies = live.get(t.origin) ?? [];
    const name = `task ${t.origin.slice(0, 6)} (${t.titles[0]!.token})`;
    if (!copies.length) {
      problems.push(`${name} is gone, but nobody deleted it for good`);
      continue;
    }
    if (copies.length > 1) sim.duplicates.push(name);
    const fields = copies.map((r) => item(r)!.fields);
    const tokens = t.titles.map((x) => x.token);
    const last = t.titles.reduce((a, b) => (b.t > a.t ? b : a));
    for (const f of fields)
      if (!tokens.includes(f.title)) problems.push(`${name}: title "${f.title}" nobody gave it`);
      else if (!t.moved && f.title !== last.token)
        problems.push(`${name}: title "${f.title}", but the last one written was "${last.token}"`);
    // Where the last person put it, whatever the lists' own sorting did meanwhile. (Not a subtask,
    // which goes where its task goes; nor where someone turned the shopping list off and its
    // section went, back or not: turned on again meanwhile, what was there is sorted anew.)
    const nested = 'parent' in fields[0]! || 'parent' in (item(copies[0])!.ts ?? {});
    if (t.places.length && !t.moved && !nested) {
      const place = t.places.reduce((a, b) => (b.t > a.t ? b : a)).section;
      const section = records.get(place)?.payload?.fields;
      if (section && !('deletedAt' in section)) {
        sim.placed++;
        // The same group of another turning on is the same place; and the Undo of turning on takes
        // an item out of the group it chose, though a person chose that one too.
        const is = records.get(fields[0]!.section ?? '')?.payload?.fields as { group?: string };
        const same = is?.group && is.group === (section as { group?: string }).group;
        const undone = !fields[0]!.section && sim.undone.has(copies[0]!.spaceId);
        if (fields[0]!.section !== place && !same && !undone)
          problems.push(
            `${name}: in ${fields[0]!.section}, but the last one to move it chose ${place}`,
          );
      }
    }
    const lines = new Set(fields.flatMap((f) => (f.body ?? '').split('\n')));
    for (const line of t.lines)
      if (!lines.has(line)) problems.push(`${name}: lost the description line ${line}`);
    const entries = new Set(
      fields.flatMap((f) =>
        Object.values(f.checklist ?? {})
          .filter((e) => !e.fields.deletedAt)
          .map((e) => e.fields.text),
      ),
    );
    for (const e of t.entries)
      if (!entries.has(e)) problems.push(`${name}: lost the checklist line ${e}`);
    for (const c of t.comments) {
      const what = `comment ${c.texts[0]}`;
      const found = comments.filter((x) => c.texts.includes(x.body));
      const on = found.filter((x) => sim.alias.get(x.item) === t.origin);
      if (!found.length) problems.push(`${name}: lost the ${what}`);
      else if (!on.length)
        problems.push(`${name}: its ${what} is on ${found[0]!.item.slice(0, 6)}`);
      else if (c.deleted && !on.some((x) => x.deletedAt))
        problems.push(`${name}: its ${what} was deleted, and is back`);
      else if (!c.deleted && on.every((x) => c.replaced.has(x.body)))
        problems.push(`${name}: its ${what} says "${on[0]!.body}" again, which was replaced`);
      else if (!c.deleted && on.some((x) => x.deletedAt))
        problems.push(`${name}: its ${what} is deleted, and nobody did that`);
    }
  }

  if (sim.shopping)
    for (const l of project([...records.values()]).lists) {
      const groups = l.sections.flatMap((s) => (s.group ? [s.group] : []));
      if (!sim.again.has(l.id) && new Set(groups).size !== groups.length)
        problems.push(`list ${sim.lists.indexOf(l.id)} has a group twice: ${groups.join(', ')}`);
      if (!l.shopping || l.deletedAt) continue;
      for (const r of records.values()) {
        const f = r.spaceId === l.id ? item(r)?.fields : undefined;
        if (f && !f.section && !f.parent && !f.deletedAt && !f.completedAt)
          problems.push(`${f.title} is under no group in list ${sim.lists.indexOf(l.id)}`);
      }
    }

  // Every list's records under the newest version of its key (YVQr8X52)
  const newest = new Map<string, number>();
  for (const k of [...records.values()].map((r) => r.payload))
    if (k?.type === 'key') newest.set(k.spaceId, Math.max(newest.get(k.spaceId) ?? 0, k.version));
  for (const [key, r] of sim.server.records) {
    if (r.ciphertext === null || r.space_id === FAKE_USER_ID) continue;
    const v = parseKeyId(r.key_id)?.version;
    if (v !== newest.get(r.space_id))
      problems.push(
        `server ${key.slice(-6)}: key v${v}, the list's newest is v${newest.get(r.space_id)}`,
      );
  }

  // Walks down the tree end, whatever loops concurrent nesting made
  for (const r of [...live.values()].flat()) await descendantIds(sim.devices[0]!.engine, r.id);
  return problems;
}

/** How coarse the kernel's clock is, so that some things get the same time (as an import's do) */
const SAME_TIME_MS = 20_000;

async function run(seed: number, skew: number, lists: boolean, shopping = false) {
  // IDs, device IDs and nonces from the seed too, and the time from the simulation's, so a seed
  // replays exactly: which ID is smaller decides between copies and ties. The kernel draws both
  // from its host.
  const bytes = random(seed ^ 0x5eed);
  const sim = new Simulation(seed, skew, lists, shopping);
  const restore = setHost({
    randomBytes: (n) => Uint8Array.from({ length: n }, () => bytes.int(256)),
    now: () => Math.floor(sim.now / SAME_TIME_MS) * SAME_TIME_MS,
  });
  try {
    return await play(sim);
  } finally {
    restore();
  }
}

async function play(sim: Simulation) {
  await sim.setup();
  const watch = env.SYNC_SIM_WATCH;
  let seen = '';
  // Read synchronously: an await here would let running syncs get further than without it.
  const where = () => {
    const at: string[] = [];
    for (const d of sim.devices) {
      const inside = d.storage as unknown as {
        records: Map<string, LocalRecord>;
        meta: Map<string, string>;
      };
      for (const r of inside.records.values())
        if (JSON.stringify(r.payload ?? '').includes(watch!))
          at.push(`${d.name}:${r.id.slice(0, 6)}${r.dirty ? '*' : ''}`);
      if ((inside.meta.get('rescued') ?? '').includes(watch!)) at.push(`${d.name}:rescued`);
      if ((inside.meta.get('moveBases') ?? '').includes(watch!)) at.push(`${d.name}:base`);
    }
    for (const [k, r] of sim.server.records)
      if (r.ciphertext === null && at.some((x) => x.includes(k.split('/')[1]!.slice(0, 6))))
        at.push(`server:${k.split('/')[1]!.slice(0, 6)} purged`);
    return at.join(' ');
  };
  for (let i = 0; i < STEPS; i++) {
    await sim.step();
    if (!watch) continue;
    const now = where();
    if (now !== seen) sim.trace.push(`  ${watch} now at: ${now || 'NOWHERE'}`);
    seen = now;
  }
  const rounds = await sim.settle();
  if (watch) sim.trace.push(`  ${watch} after settling: ${where()}`);
  const problems = rounds === Infinity ? ['devices still syncing changes after 8 rounds'] : [];
  problems.push(...(await check(sim)));
  return { sim, problems };
}

/** Where the named task is now: its records and kept changes on each device */
async function whereIs(sim: Simulation, short: string): Promise<string[]> {
  const out: string[] = [];
  for (const d of sim.devices) {
    for (const r of await d.storage.all()) {
      const p = item(r);
      if (p && sim.alias.get(r.id)?.startsWith(short))
        out.push(
          `  ${d.name} ${r.id.slice(0, 6)} seq ${r.seq}${r.dirty ? ' dirty' : ''}: ${JSON.stringify(p.fields.body ?? '')}`,
        );
    }
    for (const k of await d.engine.rescued())
      if (sim.alias.get(k.id)?.startsWith(short))
        out.push(
          `  ${d.name} kept ${k.id.slice(0, 6)}: ${JSON.stringify((k.payload as ItemPayload).fields.body ?? null)} on ${JSON.stringify((k.synced as ItemPayload | null)?.fields.body ?? null)}`,
        );
  }
  return out;
}

function report(seed: number, sim: Simulation, problems: string[], places: string[] = []) {
  // Everything that happened to the first tasks named, then the last operations of all
  const named = [...new Set(problems.join(' ').match(/task [0-9a-f]{6}/g) ?? [])].slice(0, 3);
  const ids = named.map((n) => n.slice(5));
  return [
    `seed ${seed}: ${problems.length} problem(s)`,
    ...problems.slice(0, 20),
    ...named.flatMap((n, i) => [
      `--- ${n} (ms since start, device, what):`,
      ...sim.trace.filter(
        (l) =>
          l.includes(ids[i]!) ||
          l.startsWith('  ') ||
          l.endsWith(' sync started') ||
          l.endsWith(' sync done') ||
          / (on|off)line$/.test(l) ||
          / (undo )?shopping /.test(l),
      ),
    ]),
    ...places,
    '--- last operations:',
    ...sim.trace.slice(-30),
  ].join('\n');
}

const runs: { seed: number; skew: number; lists: boolean; shopping?: boolean }[] = env.SYNC_SIM_SEED
  ? [
      {
        seed: Number(env.SYNC_SIM_SEED),
        skew: SKEW_MINUTES,
        lists: DELETE_LISTS,
        shopping: SHOPPING,
      },
    ]
  : env.SYNC_SIM_RUNS
    ? Array.from({ length: Number(env.SYNC_SIM_RUNS) }, () => ({
        seed: Math.floor(Math.random() * 2 ** 31),
        skew: SKEW_MINUTES,
        lists: DELETE_LISTS,
        shopping: SHOPPING,
      }))
    : [
        ...SEEDS.map((seed) => ({ seed, skew: SKEW_MINUTES, lists: false })),
        ...SKEWED_SEEDS.map((seed) => ({ seed, skew: 5, lists: false })),
        ...LIST_SEEDS.map((seed) => ({ seed, skew: SKEW_MINUTES, lists: true })),
        ...SHOPPING_SEEDS.map((seed) => ({
          seed,
          skew: SKEW_MINUTES,
          lists: false,
          shopping: true,
        })),
      ];

describe('sync simulation: devices converge and lose nothing', () => {
  let toInbox = 0;
  let placed = 0;
  const title =
    'seed $seed, clocks off by up to $skew min, lists deleted: $lists, shopping: $shopping';
  it.each(runs)(title, { timeout: 120_000 }, async (r) => {
    const { sim, problems } = await run(r.seed, r.skew, r.lists, r.shopping);
    toInbox += sim.toInbox;
    placed += sim.placed;
    const first = problems.join(' ').match(/task ([0-9a-f]{6})/)?.[1];
    const places = first ? ['--- where it is now:', ...(await whereIs(sim, first))] : [];
    expect(problems, report(r.seed, sim, problems, places)).toEqual([]);
  });

  it.runIf(runs.filter((r) => r.lists).length >= LIST_SEEDS.length)(
    'restored tasks of deleted lists to the Inbox on the way',
    () => expect(toInbox).toBeGreaterThan(0),
  );

  it.runIf(runs.filter((r) => r.shopping).length >= SHOPPING_SEEDS.length)(
    'checked where people put things in shopping lists on the way',
    () => expect(placed).toBeGreaterThan(0),
  );
});
