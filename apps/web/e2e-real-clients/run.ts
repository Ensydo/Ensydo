import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from '@playwright/test';
import { Cli } from './cli';
import {
  markedInboxes,
  namedInbox,
  choose,
  field,
  files,
  isOf,
  commentKey,
  keyOf,
  live,
  notTheirs,
  ownInboxes,
  Missed,
  PLAIN,
  token,
  told,
  type Act,
  type Device,
  type Person,
  type Rec,
  type View,
} from './device';
import { canonical, describe, Oracle, type Did } from './oracle';
import { Phone, type Backup } from './phone';
import { Line } from './proxy';
import { Random, sleep } from './random';
import { Server } from './server';

export interface Options {
  seed: number;
  /** How long everybody works, ms */
  work: number;
  /** Where the devices, the server and the log are kept */
  dir: string;
  browser?: Browser;
  /** Which devices each of the two has */
  has?: ('phone' | 'cli' | 'web')[];
}

const HOUR = 3_600_000;

/** Two people with several devices each work at random on one server; returns what's wrong */
export async function run(o: Options): Promise<{ problems: string[]; log: string[] }> {
  mkdirSync(o.dir, { recursive: true });
  const random = new Random(o.seed);
  const log: string[] = [];
  const from = Date.now();
  const time = () => ((Date.now() - from) / 1000).toFixed(2);
  const say = (what: string) => {
    log.push(`${time().padStart(7)} ${what}`);
    // (As it goes: a run that hangs ends without the rest of this.)
    appendFileSync(join(o.dir, 'log.txt'), `${log.at(-1)}\n`);
    if (process.env.LOUD) console.log(log.at(-1));
  };
  const server = await Server.start(o.dir, `ensydo_real_${process.pid}_${o.seed}`);
  const lines: Line[] = [];
  const devices: Device[] = [];
  /** Those that never got to sign in too */
  const opened: Device[] = [];
  const people: Person[] = ['ann', 'bob'].map((name) => ({
    name,
    email: `${name}@example.test`,
    password: `${name}'s long password`,
    user: '',
  }));
  const oracle = new Oracle(people, time);
  const problems = oracle.problems;
  const attached = new Map<string, Buffer>();
  const counts = new Map<string, number>();
  const count = (what: string) => counts.set(what, (counts.get(what) ?? 0) + 1);

  const look = async (d: Device) => {
    const view = await d.view();
    oracle.look(d, view);
    oracle.lookAtComments(d, view);
    return view;
  };
  /** Its Inbox is the right one; read again for a moment, as a screen is drawn after its store */
  const lookAtInbox = async (d: Device) => {
    let wrong: string | null = null;
    for (let tries = 0; tries < 12; tries++) {
      try {
        const before = await d.view();
        const id = await d.inbox();
        wrong = oracle.inboxWrong(d, before, id, await d.view());
        count('Inboxes checked');
        if (!wrong) return id;
      } catch (e) {
        if (!(e instanceof Missed)) throw e;
        return undefined;
      }
      await sleep(250);
    }
    say(wrong!);
    problems.push(wrong!);
    return undefined;
  };
  /** Quick-added tasks go to a list of the user's own */
  const landed = async (d: Device, before: View, title: string, first = false) => {
    const key = title.split(' ')[0]!;
    const after = await look(d);
    const task = after.records.find((r) => keyOf(r) === key);
    if (!task) return say(`${d.name}: ${key} isn't there yet`);
    // (In its first pull a list may have come just now: somebody else's all the same.)
    const known = before.spaces.some((s) => s.id === task.spaceId);
    if (
      (first && !known ? true : notTheirs(before, task.spaceId)) &&
      notTheirs(after, task.spaceId)
    )
      problems.push(
        `${d.name} put the quick-added ${key} into somebody else's list ${task.spaceId}`,
      );
  };
  /** What went wrong on it by itself, but for what it rightly refused */
  const hear = (d: Device, did?: Did) => {
    for (const p of d.problems()) {
      const move = oracle.refusedMove(d.person, p, (ms) => ((ms - from) / 1000).toFixed(2), did);
      if (move) {
        say(`${d.name}: ${move}`);
        count('moves refused, no write access');
      } else if (!oracle.rightlyRefused(d.person, p, did)) problems.push(p);
      else if (p.trimEnd().endsWith('/shares: HTTP 409')) {
        say(`${d.name}: handing over refused (409), somebody left that list meanwhile`);
        count('handovers refused, somebody left meanwhile');
      }
    }
  };
  const make = async (kind: 'phone' | 'cli' | 'web', person: Person, name: string, off: number) => {
    const n = lines.length + 1;
    const tell = (what: string) => say(`${name}: ${what}`);
    const line = await Line.open(name, server.url, `10.1.0.${n}`, random.fork(), tell);
    line.onCopy = (copy) => oracle.copied(person, copy);
    lines.push(line);
    const args = [name, person, line, off, o.dir, tell] as const;
    const device = async () => {
      if (kind === 'phone') return new Phone(...args);
      if (kind === 'cli') return new Cli(...args);
      const { Web } = await import('./web');
      return new Web(...args, o.browser!);
    };
    const d = await device();
    opened.push(d);
    return d;
  };
  const stopAll = async () => {
    await Promise.allSettled(opened.map((d) => d.close()));
    await Promise.allSettled(lines.map((l) => l.close()));
    await server.remove();
  };

  try {
    await Promise.all(
      people.map(async (p) => {
        const has = o.has ?? ['phone', 'cli', 'web'];
        const made = await Promise.all(
          has.map((kind, i) =>
            make(kind, p, `${p.name}-${kind}${has.indexOf(kind) === i ? '' : i}`, clock(random)),
          ),
        );
        const first = made[0] as Phone;
        await first.signUp();
        await Promise.all(made.slice(1).map((d) => d.start()));
        devices.push(...made);
      }),
    );
    for (const d of devices) say(`${d.name}'s clock is off by ${Math.round(d.off / 1000)} s`);
    for (const d of devices) await look(d);

    // Each shares a list with three tasks with the other from the start, so they get in
    // each other's way at once.
    const [ann, bob] = people.map((p) => devices.find((d) => d.person === p)!) as [Device, Device];
    const shares = async (from: Device, to: Device) => {
      const name = `L${token()} #${token()} ${PLAIN}`;
      await from.act({ do: 'list', name });
      const list = (await look(from)).records.find(
        (r) => isOf('list')(r) && field(r, 'name') === name,
      )!.spaceId;
      for (let i = 0; i < 3; i++)
        await from.act({ do: 'add', list, title: `T${token()} #${token()} ${PLAIN}` });
      await from.sync();
      const share = { do: 'share', list, email: to.person.email, role: 'editor' } as const;
      before(share, from, oracle);
      await from.act(share);
      // (An older invitation may still be there too, and be the one they say yes to.)
      for (let tries = 1; !(await look(to)).spaces.some((x) => x.id === list); tries++) {
        try {
          await to.act({ do: 'accept' });
          oracle.accepts(to.person);
        } catch (e) {
          if (!(e instanceof Missed) || tries === 40) throw e;
          await sleep(250);
        }
        if (tries === 40) throw new Error(`${to.name} never got the list ${name}`);
        await to.sync();
      }
      return list;
    };
    await shares(ann, bob);
    await shares(bob, ann);
    for (const d of devices) await d.sync();

    /** Signs in, and adds during its first pull */
    async function joinNow(d: Phone, random: Random) {
      say(`${d.name} signs in`);
      const adds = async () => {
        for (let i = 1 + random.below(3); i > 0; i--) {
          await sleep(random.below(400));
          const title = `T${token()} #${token()} ${PLAIN}`;
          const before = await d.view();
          say(`${d.name}: quickAdd in its first pull, ${title}`);
          try {
            await d.quickAdd(title);
            oracle.quickAdded(title.split(' ')[0]!, d);
            await landed(d, before, title, true);
            count('added in a first pull');
          } catch (e) {
            if (!(e instanceof Missed)) throw e;
            say(`${d.name}: … ${e.message}`);
            count('refused in a first pull');
          }
          await lookAtInbox(d);
        }
      };
      for (let tries = 1; ; tries++)
        try {
          await d.start(adds);
          break;
        } catch (e) {
          if (tries === 12 || !/signIn failed/.test(String(e))) throw e;
          await d.leave();
          await sleep(500);
        }
      devices.push(d);
    }

    // --- everybody at once
    const end = Date.now() + o.work;
    for (const l of lines) l.faults = 0.08;
    /** Got something done; and wrote a last word */
    const [did, wrote] = [new Set<Device>(), new Set<Device>()];
    const working = [...devices];
    const works = async (d: Device, random: Random) => {
      while (Date.now() < end) {
        // (Now and then at once: a change made while the one before is still on its way.)
        if (!random.chance(0.25)) await sleep(random.below(d.name.includes('phone') ? 900 : 300));
        if (random.chance(0.04)) {
          d.line.offline = !d.line.offline;
          if (d.line.offline) d.line.drop();
          say(`${d.name} is ${d.line.offline ? 'offline' : 'online again'}`);
          count('offline or on');
          continue;
        }
        const view = await look(d);
        const act = choose(d, view, random, people);
        if (!act) continue;
        say(`${d.name}: ${told(act)}`);
        before(act, d, oracle);
        if (act.do === 'share') people.find((p) => p.email === act.email)!.invited = true;
        if (act.do === 'attach') attached.set(act.name, act.bytes);
        const cut = random.chance(0.04);
        const from = Date.now();
        try {
          const done = d.act(act);
          if (cut) {
            await Promise.race([done, sleep(random.below(400))]).catch(() => undefined);
            say(`${d.name} is killed`);
            count('killed');
            const over = done.catch(() => undefined);
            await d.restart();
            await over;
          } else await done;
          if (act.do === 'quickAdd' && !cut) {
            oracle.quickAdded(act.title.split(' ')[0]!, d);
            await landed(d, view, act.title);
          }
          if (act.do === 'accept') {
            // (They may have been taken out while they said yes.)
            oracle.accepts(d.person);
            if (!cut) d.person.invited = false;
          }
          count(`${d.name.split('-')[1]!.replace(/\d/, '')}: ${act.do}`);
          did.add(d);
        } catch (e) {
          if (!(e instanceof Missed)) throw e;
          say(`${d.name}: … missed: ${e.message.slice(0, 200)}`);
          count('missed');
        }
        const acted = { act, from, until: Date.now() };
        await look(d);
        if (random.chance(d.name.includes('cli') ? 0.1 : 0.4)) await lookAtInbox(d);
        hear(d, acted);
      }
    };
    const restarts = async (random: Random) => {
      while (Date.now() < end) {
        await sleep(8000 + random.below(10_000));
        if (Date.now() > end) break;
        const kill = random.chance(0.5);
        say(`the server is ${kill ? 'killed' : 'restarted'}`);
        await server.restart(kill);
        say('the server is back');
        count('server restarted');
      }
    };
    const backups = new Map<Phone, Backup>();
    /**
     * Lists a backup brought back under a new ID, their owner being out of the old one: the app
     * sends the backup's files into them after that, and these backups have none.
     */
    const broughtBack = new Set<string>();
    const backs = async (d: Phone, random: Random) => {
      await sleep(o.work * (0.2 + random.next() * 0.6));
      for (let tries = 0; tries < 6; tries++)
        try {
          backups.set(d, await d.backup());
          say(`${d.name} has a backup`);
          return;
        } catch (e) {
          if (!(e instanceof Missed)) throw e;
          say(`${d.name}: no backup: ${e.message.slice(0, 200)}`);
          await sleep(1500);
        }
    };
    /** A new phone signs in while everybody works, and tasks are added on it meanwhile */
    const joins = async (random: Random, at: number) => {
      await sleep(o.work * at);
      const p = random.one(people);
      const name = `${p.name}-phone-new${Math.round(at * 100)}`;
      const d = await make('phone', p, name, clock(random));
      d.line.faults = 0.08;
      await joinNow(d as Phone, random);
      await works(d, random);
    };
    await Promise.all([
      ...[0.2, 0.55].map((at) =>
        joins(random.fork(), at).catch((e: unknown) => failed(`a new phone (${at})`, e)),
      ),
      ...devices.map((d) => works(d, random.fork()).catch((e: unknown) => failed(d.name, e))),
      ...devices
        .filter((d) => d instanceof Phone)
        .map((d) => backs(d, random.fork()).catch((e: unknown) => failed(`${d.name}'s backup`, e))),
      restarts(random.fork()),
    ]);
    function failed(who: string, e: unknown) {
      const why = e instanceof Error ? (e.stack ?? e.message) : String(e);
      say(`${who} stopped: ${why}`);
      problems.push(`${who} stopped: ${why}`);
    }

    // --- everybody online, until nothing changes
    say('settling');
    for (const l of lines) {
      l.faults = 0;
      l.offline = false;
    }
    await settle(devices, look, say, problems);

    // --- the last word: everybody writes in the same few tasks at once and in some of their own,
    // each time again while what they wrote before may still be on its way, and nobody touches them
    // after that. (In the work before, a later change of the same task sends along what an app or
    // the server dropped, and so does somebody else's: their own tasks have neither.)
    const list = await shares(ann, bob);
    const own = new Map<Device, string[]>();
    for (const d of devices) {
      own.set(d, [`T${token()}`, `T${token()}`]);
      for (const key of own.get(d)!)
        await d.act({ do: 'add', list, title: `${key} #${token()} ${PLAIN}` });
    }
    // (Twice, so the first ones have the last ones' tasks.)
    for (const d of [...devices, ...devices]) await d.sync();
    say('the last word');
    for (const l of lines) l.late = 2000;
    const lastWord = async (d: Device, random: Random) => {
      const others = new Set([...own].flatMap(([o, keys]) => (o === d ? [] : keys)));
      const tasks = (await look(d)).records.filter(
        (r) => isOf('item')(r) && r.spaceId === list && !others.has(keyOf(r)!),
      );
      for (const { id } of tasks) {
        // (Nothing of an earlier sync still going: the one started below takes the first change.)
        if (d.startSync) await d.sync();
        for (const pause of [100 + random.below(600), random.below(400)]) {
          const item = (await d.view()).records.find((r) => r.id === id)!;
          const check = d.can.has('check');
          const word = `${check ? 'line' : 'n'}${token()}. ${PLAIN}`;
          const act: Act = check
            ? { do: 'check', item, text: word }
            : { do: 'line', item, line: word };
          say(`${d.name}: ${told(act)}`);
          try {
            await d.act(act);
          } catch (e) {
            // (A button in the browser under something else, a message say.)
            if (!(e instanceof Missed)) throw e;
            say(`${d.name}: … missed: ${e.message.slice(0, 200)}`);
            count('last words missed');
            continue;
          }
          d.startSync?.();
          const has = (await look(d)).records.find((r) => r.id === id);
          if (!JSON.stringify(has ?? null).includes(word))
            problems.push(
              `${d.name}: "${word}" isn't in ${keyOf(item)} right after it was written`,
            );
          count('last words');
          wrote.add(d);
          await sleep(pause);
        }
      }
      hear(d);
    };
    await Promise.all(
      devices.map((d) => lastWord(d, random.fork()).catch((e: unknown) => failed(d.name, e))),
    );
    for (const l of lines) l.late = 0;
    await settle(devices, look, say, problems);

    // (A device that can do nothing would find nothing.)
    for (const d of working) {
      if (!did.has(d) && o.work >= 30_000) problems.push(`${d.name} got nothing done`);
      if (!wrote.has(d)) problems.push(`${d.name} wrote no last word`);
    }

    // --- and one is taken out of a list for good (in the work before, they're often invited again
    // or the server is away just then), while something more is written in it
    const closed = await shares(bob, ann);
    for (const d of devices) await d.sync();
    const { email, user } = ann.person;
    const remove = { do: 'remove', list: closed, email, user } as const;
    say(`${bob.name}: ${told(remove)}`);
    before(remove, bob, oracle);
    await bob.act(remove);
    await bob.act({ do: 'add', list: closed, title: `T${token()} #${token()} ${PLAIN}` });
    // Once Bob's device says so, the server did it: what's written from here on isn't Ann's.
    const isOut = (r: Rec) =>
      isOf('member')(r) &&
      r.spaceId === closed &&
      field(r, 'user') === user &&
      field(r, 'removed') === true;
    for (let tries = 1; !(await look(bob)).records.some(isOut); tries++) {
      if (tries === 40) throw new Error(`${bob.name} never took ${email} out of the list`);
      await bob.sync();
      await sleep(250);
    }
    const secret = `T${token()}`;
    await bob.act({ do: 'add', list: closed, title: `${secret} #${token()} ${PLAIN}` });
    const settled = await settle(devices, look, say, problems);
    for (const { device, view } of settled)
      if (device.person === ann.person && view.spaces.some((x) => x.id === closed))
        problems.push(`${device.name} still has the list ${closed}, after everybody synced`);
    const hadOne = new Map(
      people.map((p) => {
        const { view } = settled.find(({ device }) => device.person === p)!;
        return [p, { named: namedInbox(view, p), marked: markedInboxes(view) }];
      }),
    );
    const fresh = await Promise.all(
      people.map(async (p) => {
        const d = await make('phone', p, `${p.name}-fresh`, 0);
        await joinNow(d as Phone, random);
        await d.sync();
        return d;
      }),
    );
    // (A sign-in is news to the others: a device record, a rekey.)
    const all = await settle(devices, look, say, problems);
    say(`checking with ${fresh.length} new sign-ins`);
    devices.forEach((d) => hear(d));
    oracle.check(all);
    if (!all.some(({ view }) => view.records.some((r) => keyOf(r) === secret)))
      problems.push(`${secret}, written after ${ann.person.name} was taken out, is nowhere`);
    for (const { device, view } of [...settled, ...all])
      if (device.person === ann.person && view.records.some((r) => keyOf(r) === secret))
        problems.push(`${device.name} has ${secret}, written after they were taken out`);
    const agree = async (when: string) => {
      const inboxes = await Promise.all(
        devices.map(async (d) => ({ d, id: await lookAtInbox(d) })),
      );
      // (Two looks that agree on none would be right by themselves.)
      for (const { d, id } of inboxes) {
        const named = namedInbox(await d.view(), d.person);
        if (id === undefined)
          problems.push(`${when}, ${d.name} didn't show which list is its Inbox`);
        else if (named && id !== named)
          problems.push(`${when}, ${d.name}'s Inbox is ${id}, and the settings say ${named}`);
      }
      for (const p of people) {
        const theirs = inboxes.filter(({ d, id }) => d.person === p && id !== undefined);
        if (new Set(theirs.map(({ id }) => id)).size > 1)
          problems.push(
            `${when}, ${p.name}'s devices have different Inboxes: ${theirs.map(({ d, id }) => `${d.name} ${id}`).join(', ')}`,
          );
        say(`${when}, ${p.name}'s Inbox is ${theirs[0]?.id}`);
      }
    };
    await agree('Synced');
    for (const p of people) {
      const { view } = all.find(({ device }) => device.person === p)!;
      const { named, marked } = hadOne.get(p)!;
      const now = namedInbox(view, p);
      say(`${p.name}'s settings name ${now}, before the new sign-in ${named}`);
      if (!now) problems.push(`${p.name}'s settings name no Inbox that's theirs and here`);
      if (!named) continue;
      if (now !== named)
        problems.push(`${p.name}'s Inbox went from ${named} to ${now} as a new device signed in`);
      const made = markedInboxes(view).filter((id) => !marked.includes(id));
      if (made.length) problems.push(`${p.name} got another Inbox though ${named} is: ${made}`);
      count('a new device kept the Inbox');
    }
    // Nothing new: nothing is sent. (One more round for what a device does of its own by the way.)
    const sent = () =>
      server.rows<{ id: string; space: string; seq: number }>(
        'select id, space_id as space, seq from records order by id, space_id',
      );
    for (let round = 0; ; round++) {
      const before = new Set(sent().map((r) => JSON.stringify(r)));
      for (const d of devices) await d.sync();
      const wrote = sent().filter((r) => !before.has(JSON.stringify(r)));
      if (!wrote.length) break;
      const views = await Promise.all(devices.map((d) => d.view()));
      const what = wrote.map((w) => {
        const r = views.flatMap((v) => v.records).find((r) => r.id === w.id);
        return `${w.id} ${r ? JSON.stringify(r.payload).slice(0, 400) : '(unknown)'}`;
      });
      say(`with nothing new, syncs wrote ${what.join('; ')}`);
      count('wrote with nothing new');
      if (round === 2) {
        problems.push(`syncs with nothing new go on writing to the server: ${what.join('; ')}`);
        break;
      }
    }
    if (backups.size) {
      oracle.backupsComeBack();
      // Each backup into its account again, cut off a few times: it's as it was, but for what the
      // backup has and was deleted for good since.
      for (const [d, b] of backups) {
        for (let i = random.below(3); i > 0; i--) {
          say(`${d.name}: restore, ${(await d.restoreBackup(b, random.below(800))).told}`);
          await lookAtInbox(d);
        }
        const { told: how, ok, anew } = await d.restoreBackup(b);
        say(`${d.name}: restore: ${how}`);
        if (!ok) problems.push(`${d.name}'s backup wasn't restored: ${how}`);
        for (const list of anew) broughtBack.add(list);
        await lookAtInbox(d);
        count('backups restored');
      }
      const restored = await settle(devices, look, say, problems);
      devices.forEach((d) => hear(d));
      await agree('Restored');
      oracle.agree(restored);
      oracle.unchanged('Restored', all, restored);
      const known = (r: Rec) => keyOf(r) ?? commentKey(r);
      const has = new Set(restored.flatMap(({ view }) => view.records.map(known)));
      for (const { view } of all)
        for (const r of view.records)
          if (known(r) && !has.has(known(r)))
            problems.push(`${describe(r)} is gone after the restore`);
    }
    // The Inbox in the trash: a new one after a sync; restored, the old one is a list like others.
    for (const p of people) {
      const d = devices.find((d) => d instanceof Phone && d.person === p) as Phone;
      const first = await d.view();
      const old = namedInbox(first, p);
      if (!old) {
        say(`${p.name} has no Inbox of the settings to trash`);
        continue;
      }
      const its = (v: View) =>
        v.records
          .filter((r) => r.spaceId === old && keyOf(r) && live(r))
          .map((r) => r.id)
          .sort();
      const had = its(first);
      await d.trashInbox(old);
      // (An app asks for an Inbox once in a run.)
      for (const d of devices) if (d.person === p && d instanceof Phone) await d.restart();
      let views = await settle(devices, look, say, problems);
      await agree(`With ${p.name}'s in the trash`);
      const now = namedInbox(views.find(({ device }) => device === d)!.view, p);
      // (Another marked list of their own takes its place, and the settings don't say so: until the
      // old one is back.)
      const other = ownInboxes(first).some((id) => id !== old);
      if (other) count('another marked list took the place of the trashed Inbox');
      if (now ? now === old : !other)
        problems.push(`${p.name}'s Inbox is in the trash, and it's ${now}`);
      await d.restoreList(old);
      views = await settle(devices, look, say, problems);
      await agree(`With ${p.name}'s old one restored`);
      devices.forEach((d) => hear(d));
      oracle.agree(views);
      oracle.unchanged(`With ${p.name}'s old Inbox restored`, all, views);
      for (const { device, view } of views.filter(({ device }) => device.person === p)) {
        const list = view.records.find((r) => r.id === old);
        const kept = its(view);
        if (!list || !live(list) || !field(list, 'name'))
          problems.push(`${device.name}: the restored Inbox ${old} isn't a list with its name`);
        for (const id of had.filter((id) => !kept.includes(id))) {
          const task = first.records.find((r) => r.id === id)!;
          const lost = `${device.name}: the restored Inbox ${old} lost ${describe(task)}`;
          if (!oracle.movedHereOnly(id, old, { device, view }, views)) problems.push(lost);
          else {
            say(`${lost}: moved there, and the move couldn't be sent`);
            count('moves not sent, gone from a restored Inbox');
          }
        }
        if (now && namedInbox(view, p) !== now)
          problems.push(`${device.name}: restored, ${old} took the Inbox from ${now}`);
      }
      count('Inboxes trashed and restored');
    }
    const opened = await Promise.all(
      fresh.map((d) => filesOpen(d, attached, oracle, broughtBack, problems, count)),
    );
    // Without its file the task came back, so it has none where it was moved to after that; the
    // one it was before the backup still has it.
    const open = new Set(opened.flatMap((o) => o.open));
    for (const { file, problem } of opened.flatMap((o) => o.movedOn))
      if (open.has(file)) count('files not in the backup, their task moved on');
      else problems.push(problem);

    // --- the server never saw what they wrote
    for (const said of server.ended) problems.push(`the server ended by itself:\n${said}`);
    const panics = server.log().match(/^.*panicked.*$/gm);
    if (panics) problems.push(`the server panicked: ${panics.slice(0, 3).join('\n')}`);
    if (server.dump().includes(PLAIN)) problems.push('the server has written text in its database');
    if (server.log().includes(PLAIN)) problems.push('the server logged written text');
    for (const f of readdirSync(join(o.dir, 'files'), { recursive: true, withFileTypes: true }))
      if (f.isFile() && readFileSync(join(f.parentPath, f.name), 'latin1').includes(PLAIN))
        problems.push(`the server has an attached file as it is: ${f.name}`);

    for (const l of lines)
      for (const [f, n] of Object.entries(l.met)) counts.set(f, (counts.get(f) ?? 0) + n);
    say(`${oracle.counts}, ${oracle.quick} quick-added`);
    say(
      [...counts]
        .sort()
        .map(([k, n]) => `${k} ${n}`)
        .join(', '),
    );
  } finally {
    // (First: closing may take longer than the test has.)
    writeFileSync(join(o.dir, 'log.txt'), [...log, '', ...problems].join('\n'));
    await stopAll();
  }
  return { problems: [...new Set(problems)], log };
}

/**
 * What's attached to its tasks can be downloaded and opened, and is what was attached. The files
 * that opened; and those that didn't, of tasks moved on from a list a backup brought back.
 */
async function filesOpen(
  d: Device,
  attached: Map<string, Buffer>,
  oracle: Oracle,
  broughtBack: Set<string>,
  problems: string[],
  count: (what: string) => void,
) {
  const open: string[] = [];
  const movedOn: { file: string; problem: string }[] = [];
  for (const r of (await d.view()).records.filter((r) => isOf('item')(r) && live(r)))
    for (const [id, a] of Object.entries(files(r))) {
      if (a.fields.deletedAt) continue;
      const got = await d.file!(r.id, id, a.fields.name);
      count('files opened');
      if (!got && oracle.leftBehind(r.spaceId, id)) count('files left behind');
      else if (!got && broughtBack.has(r.spaceId)) count('files not in the backup');
      else if (!got) {
        const problem = `${d.name} can't open ${a.fields.name} of ${describe(r)}`;
        if (oracle.cameFrom(r, broughtBack)) movedOn.push({ file: id, problem });
        else problems.push(problem);
      } else if (!got.equals(attached.get(a.fields.name)!))
        problems.push(`${a.fields.name} of ${describe(r)} isn't what was attached`);
      else open.push(id);
    }
  return { open, movedOn };
}

/** Up to an hour off, as the simulation has it; most are about right */
const clock = (random: Random) =>
  random.chance(0.5) ? 0 : Math.round((random.next() * 2 - 1) * HOUR);

function before(a: Act, d: Device, oracle: Oracle) {
  if (a.do === 'share') oracle.invited(a.email, a.list);
  if (a.do === 'share' && a.role === 'viewer') oracle.shutOutEmail(a.email, a.list);
  if (a.do === 'role') {
    oracle.shutOut(a.user, a.list);
    oracle.mayWrite(a.user, a.list, a.role !== 'viewer');
  }
  if (a.do === 'remove') {
    oracle.removed(a.user, a.list);
    oracle.mayWrite(a.user, a.list, false);
  }
  if (a.do === 'remove' || a.do === 'leave') oracle.leaves(a.list);
  if (a.do === 'accept') oracle.accepts(d.person);
  if (a.do === 'leave') {
    oracle.shutOut(d.person.user, a.list);
    oracle.mayWrite(d.person.user, a.list, false);
  }
  if (a.do === 'purge') oracle.purged(a.item);
}

/**
 * Syncs everybody until nothing changes; what each had then. (Not what it has a moment later: an
 * open list notes by itself what was seen in it, and that isn't synced yet.)
 */
async function settle(
  devices: Device[],
  look: (d: Device) => Promise<View>,
  say: (what: string) => void,
  problems: string[],
): Promise<{ device: Device; view: View }[]> {
  let all: { device: Device; view: View }[] = [];
  let last = '';
  let errors: string[] = [];
  for (let round = 0; round < 15; round++) {
    errors = [];
    // One after the other, so each hears of the ones before.
    for (const d of devices) {
      const from = Date.now();
      const error = await d.sync();
      const took = Math.round((Date.now() - from) / 1000);
      if (took > 5) say(`${d.name}'s sync took ${took} s`);
      if (error) say(`${d.name} can't sync: ${error}`);
      if (error) errors.push(`${d.name} can't sync: ${error}`);
    }
    all = await Promise.all(devices.map(async (device) => ({ device, view: await look(device) })));
    const held = canonical(
      all.map(({ view }) =>
        view.records
          .map((r) => [r.id, r.payload])
          .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
      ),
    );
    if (held === last && !errors.length) {
      say(`settled after ${round} rounds`);
      return all;
    }
    last = held;
  }
  problems.push(...errors);
  if (!errors.length) problems.push('the devices still change after 15 rounds of syncs');
  return all;
}
