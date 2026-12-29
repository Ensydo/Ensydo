import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from '@playwright/test';
import { Cli } from './cli';
import {
  choose,
  field,
  files,
  isOf,
  keyOf,
  live,
  Missed,
  PLAIN,
  token,
  told,
  type Act,
  type Device,
  type Person,
  type View,
} from './device';
import { canonical, describe, Oracle } from './oracle';
import { Phone } from './phone';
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
  const say = (what: string) => {
    log.push(`${((Date.now() - from) / 1000).toFixed(2).padStart(7)} ${what}`);
    // (As it goes: a run that hangs ends without the rest of this.)
    appendFileSync(join(o.dir, 'log.txt'), `${log.at(-1)}\n`);
    if (process.env.LOUD) console.log(log.at(-1));
  };
  const server = await Server.start(o.dir, `ensydo_real_${process.pid}_${o.seed}`);
  const lines: Line[] = [];
  const devices: Device[] = [];
  const people: Person[] = ['ann', 'bob'].map((name) => ({
    name,
    email: `${name}@example.test`,
    password: `${name}'s long password`,
    user: '',
  }));
  const oracle = new Oracle(people);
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
  /** What went wrong on it by itself, but for what it rightly refused */
  const hear = (d: Device) =>
    problems.push(...d.problems().filter((p) => !oracle.rightlyRefused(d.person, p)));
  const make = async (kind: 'phone' | 'cli' | 'web', person: Person, name: string, off: number) => {
    const n = lines.length + 1;
    const tell = (what: string) => say(`${name}: ${what}`);
    const line = await Line.open(name, server.url, `10.1.0.${n}`, random.fork(), tell);
    line.onCopy = (copy) => oracle.copied(person, copy);
    lines.push(line);
    const args = [name, person, line, off, o.dir, tell] as const;
    if (kind === 'phone') return new Phone(...args);
    if (kind === 'cli') return new Cli(...args);
    const { Web } = await import('./web');
    return new Web(...args, o.browser!);
  };
  const stopAll = async () => {
    await Promise.allSettled(devices.map((d) => d.close()));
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

    // --- everybody at once
    const end = Date.now() + o.work;
    for (const l of lines) l.faults = 0.08;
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
          if (act.do === 'accept') {
            // (They may have been taken out while they said yes.)
            oracle.accepts(d.person);
            if (!cut) d.person.invited = false;
          }
          count(`${d.name.split('-')[1]!.replace(/\d/, '')}: ${act.do}`);
        } catch (e) {
          if (!(e instanceof Missed)) throw e;
          say(`${d.name}: … missed: ${e.message.slice(0, 200)}`);
          count('missed');
        }
        await look(d);
        hear(d);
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
    await Promise.all([
      ...devices.map((d) => works(d, random.fork()).catch((e: unknown) => failed(d.name, e))),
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
    for (const { device, view } of await settle(devices, look, say, problems))
      if (device.person === ann.person && view.spaces.some((x) => x.id === closed))
        problems.push(`${device.name} still has the list ${closed}, after everybody synced`);
    const fresh = await Promise.all(
      people.map(async (p) => {
        const d = await make('phone', p, `${p.name}-fresh`, 0);
        devices.push(d);
        await d.start();
        await d.sync();
        return d;
      }),
    );
    // (A sign-in is news to the others: a device record, a rekey.)
    const all = await settle(devices, look, say, problems);
    say(`checking with ${fresh.length} new sign-ins`);
    devices.forEach(hear);
    oracle.check(all);
    await Promise.all(fresh.map((d) => filesOpen(d, attached, oracle, problems, count)));

    // --- the server never saw what they wrote
    if (server.crashed) problems.push(`the server ended by itself:\n${server.log().slice(-3000)}`);
    const panics = server.log().match(/^.*panicked.*$/gm);
    if (panics) problems.push(`the server panicked: ${panics.slice(0, 3).join('\n')}`);
    if (server.dump().includes(PLAIN)) problems.push('the server has written text in its database');
    if (server.log().includes(PLAIN)) problems.push('the server logged written text');
    for (const f of readdirSync(join(o.dir, 'files'), { recursive: true, withFileTypes: true }))
      if (f.isFile() && readFileSync(join(f.parentPath, f.name), 'latin1').includes(PLAIN))
        problems.push(`the server has an attached file as it is: ${f.name}`);

    for (const l of lines)
      for (const [f, n] of Object.entries(l.met)) counts.set(f, (counts.get(f) ?? 0) + n);
    say(`${oracle.counts}`);
    say(
      [...counts]
        .sort()
        .map(([k, n]) => `${k} ${n}`)
        .join(', '),
    );
  } finally {
    await stopAll();
    writeFileSync(join(o.dir, 'log.txt'), [...log, '', ...problems].join('\n'));
  }
  return { problems: [...new Set(problems)], log };
}

/** What's attached to its tasks can be downloaded and opened, and is what was attached */
async function filesOpen(
  d: Device,
  attached: Map<string, Buffer>,
  oracle: Oracle,
  problems: string[],
  count: (what: string) => void,
) {
  for (const r of (await d.view()).records.filter((r) => isOf('item')(r) && live(r)))
    for (const [id, a] of Object.entries(files(r))) {
      if (a.fields.deletedAt) continue;
      const got = await d.file!(r.id, id, a.fields.name);
      count('files opened');
      if (!got && oracle.leftBehind(r.spaceId, id)) count('files left behind');
      else if (!got) problems.push(`${d.name} can't open ${a.fields.name} of ${describe(r)}`);
      else if (!got.equals(attached.get(a.fields.name)!))
        problems.push(`${a.fields.name} of ${describe(r)} isn't what was attached`);
    }
}

/** Up to an hour off, as the simulation has it; most are about right */
const clock = (random: Random) =>
  random.chance(0.5) ? 0 : Math.round((random.next() * 2 - 1) * HOUR);

function before(a: Act, d: Device, oracle: Oracle) {
  if (a.do === 'share') oracle.invited(a.email, a.list);
  if (a.do === 'share' && a.role === 'viewer') oracle.shutOutEmail(a.email, a.list);
  if (a.do === 'role') oracle.shutOut(a.user, a.list);
  if (a.do === 'remove') oracle.removed(a.user, a.list);
  if (a.do === 'accept') oracle.accepts(d.person);
  if (a.do === 'leave') oracle.shutOut(d.person.user, a.list);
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
