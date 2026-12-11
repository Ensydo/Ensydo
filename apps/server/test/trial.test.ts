import { randomUUID } from 'node:crypto';
import type { Me, PullResponse, TrialStartResponse } from '@ensydo/core/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { planInfo, planOf, setFreePlan } from '../src/billing';
import type { BillingConfig, FilesConfig } from '../src/config';
import {
  deleteServerCopy,
  isThrowaway,
  normalEmail,
  startTrial,
  sweepTrials,
  trialEmailHash,
} from '../src/trial';
import { testConfig } from './env';
import { emailLookup, sealEmail } from '../src/data-key';
import { Client, setupApp } from './helpers';

/*
 * The free trial of Ensydo Sync (tkyAb8oM, r4bGwr0l; trial.ts): started by the sync flow, once per
 * address, with its mails, a smaller attachments quota, and the server copy deleted after it
 * lapsed, which the devices push again.
 */

const { sql } = setupApp();
const DAY = 24 * 60 * 60_000;
const billing: BillingConfig = {
  provider: 'sandbox',
  prices: [
    { id: 'month', amount: 4, currency: 'EUR' },
    { id: 'year', amount: 40, currency: 'EUR' },
  ],
  trial: { days: 14, keepDays: 7, filesBytes: 1024 * 1024, dailyCap: 0 },
};
const files: FilesConfig = { ...testConfig.files!, trialQuotaBytes: 1024 * 1024 };
const mails: { to: string; subject: string; text: string }[] = [];
const mail = async (to: string, subject: string, text: string) =>
  void mails.push({ to, subject, text });
const app = createApp({ config: { ...testConfig, billing, files }, sql, mail });
const mailsTo = (to: string) => mails.filter((m) => m.to === to);

const fakeKey = () =>
  Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';

async function user(name = `trial-${randomUUID()}`) {
  const c = new Client(app);
  await c.login(name);
  const me = (await (await c.request('/api/me')).json()) as Me;
  await c.json('/api/identity', 'PUT', { publicKey: fakeKey() });
  return Object.assign(c, { id: me.id, email: me.email! });
}
// The server's first account is its admin, which syncs free (billing.ts): the others are customers.
beforeAll(() => user('trial-admin'));
const start = async (c: Client, body: object = {}) => {
  const res = await c.json('/api/billing/trial', 'POST', body);
  expect(res.status).toBe(200);
  return (await res.json()) as TrialStartResponse;
};
const me = async (c: Client) => (await (await c.request('/api/me')).json()) as Me;
const rec = (space: string, id = randomUUID()) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, 1, 2, 3]).toString('base64'),
});
async function push(c: Client, records: unknown[]) {
  const res = await c.json('/api/sync/push', 'POST', { records });
  expect(res.status).toBe(200);
  return (await res.json()) as { accepted: { id: string }[]; paused?: string[] };
}
const pull = async (c: Client, cursors: Record<string, number> = {}, epoch?: string) =>
  (await (await c.json('/api/sync/pull', 'POST', { cursors, epoch })).json()) as PullResponse;
const upload = (c: Client, space: string, bytes: number) =>
  c.request(`/api/spaces/${space}/files/${randomUUID()}?item=${randomUUID()}`, {
    method: 'PUT',
    body: new Uint8Array(bytes),
    headers: { 'content-type': 'application/octet-stream' },
  });
/** Moves a trial's dates back by `days`, as time passing would. */
const age = (c: { id: string }, days: number) => sql`
  update grants set until = until - ${days} * interval '1 day'
  where kind = 'trial' and account_id = (select id from billing_accounts where person_id = ${c.id})`;
const sweep = (now = new Date()) =>
  sweepTrials(sql, billing, { mail, appUrl: testConfig.appUrl, files }, now);

describe('one trial per address', () => {
  it('treats tags, case and Gmail dots as the same address', () => {
    expect(normalEmail(' Anna.B+trial@GMail.com ')).toBe('annab@gmail.com');
    expect(normalEmail('anna.b@googlemail.com')).toBe('annab@gmail.com');
    expect(normalEmail('anna.b+x@example.org')).toBe('anna.b@example.org');
    expect(trialEmailHash('Anna.B+1@gmail.com')).toBe(trialEmailHash('annab@gmail.com'));
    expect(trialEmailHash('anna@example.org')).not.toContain('anna');
  });

  it('knows throwaway mail services, subdomains too', () => {
    expect(isThrowaway('x@mailinator.com')).toBe(true);
    expect(isThrowaway('x@eu.yopmail.com')).toBe(true);
    expect(isThrowaway('x@example.org')).toBe(false);
    expect(isThrowaway('x@notmailinator.com')).toBe(false);
  });
});

describe('starting the trial', () => {
  it('gives 14 days of sync, mails a welcome once, and no second trial', async () => {
    const ann = await user();
    expect((await me(ann)).plan).toBeNull();
    expect((await me(ann)).trialOpen).toBe(true);
    const res = await start(ann, { platform: 'web', entry: 'settings', locale: 'de' });
    expect(res.started).toBe(true);
    expect(res.plan).toMatchObject({ plan: 'free', trial: true, syncs: true, given: false });
    const until = Date.parse(res.plan!.until!);
    expect(Math.abs(until - (Date.now() + 14 * DAY))).toBeLessThan(60_000);
    expect((await me(ann)).plan).toEqual(res.plan);
    // Its lists sync now.
    expect((await push(ann, [rec(randomUUID())])).accepted).toHaveLength(1);
    await expect.poll(() => mailsTo(ann.email).length).toBe(1);
    // In the app's language, with the way to a plan.
    expect(mailsTo(ann.email)[0]).toMatchObject({ subject: 'Willkommen bei Ensydo Sync' });
    expect(mailsTo(ann.email)[0]!.text).toContain('/settings/plan');
    expect(await start(ann)).toMatchObject({ started: false, reason: 'has_plan' });
    expect(mailsTo(ann.email)).toHaveLength(1);
    expect((await me(ann)).trialOpen).toBeUndefined();
  });

  it("starts for a newer app whose way in this server doesn't know yet", async () => {
    const ann = await user();
    const res = await start(ann, { platform: 'watch', entry: 'from-a-later-app' });
    expect(res.started).toBe(true);
  });

  it('gives none to an address that had one, even on a new account', async () => {
    const name = `again-${randomUUID()}`;
    const first = await user(name);
    expect((await start(first)).started).toBe(true);
    // The account goes; its address keeps the trial used.
    await sql`delete from users where id = ${first.id}`;
    const second = await user(name);
    expect(second.id).not.toBe(first.id);
    // The app doesn't offer it: no plan, and no trial to start.
    expect((await me(second)).trialOpen).toBe(false);
    expect(await start(second)).toMatchObject({ started: false, reason: 'used', plan: null });
  });

  it('gives none to an unconfirmed address or a throwaway one', async () => {
    const ann = await user();
    await sql`update users set email_verified = false where id = ${ann.id}`;
    expect((await me(ann)).trialOpen).toBe(false);
    expect(await start(ann)).toMatchObject({ started: false, reason: 'unverified' });
    const throwaway = `t-${randomUUID()}@yopmail.com`;
    await sql`update users set email_verified = true, email_enc = ${sealEmail(throwaway)}, email_hmac = ${emailLookup(throwaway)}
      where id = ${ann.id}`;
    expect(await start(ann)).toMatchObject({ started: false, reason: 'throwaway' });
    expect((await me(ann)).plan).toBeNull();
  });

  it('gives none with free sync from an admin, or after a plan', async () => {
    const ann = await user();
    await setFreePlan(sql, ann.id, null, null);
    expect(await start(ann)).toMatchObject({ started: false, reason: 'has_plan' });
    expect((await me(ann)).plan).toMatchObject({ plan: 'free', given: true });
  });

  it('stops at the daily cap, and none when the server gives no trials', async () => {
    const cap = { ...billing.trial, dailyCap: 1 };
    await sql`delete from trial_emails where started_at > now() - interval '1 day'`;
    const [ann, bob] = [await user(), await user()];
    expect(await startTrial(sql, cap, ann.id)).toMatchObject({ until: expect.any(Date) });
    expect(await startTrial(sql, cap, bob.id)).toBe('cap');
    expect(await startTrial(sql, { ...billing.trial, days: 0 }, bob.id)).toBe('off');
  });

  it('is only for people, on servers with billing', async () => {
    const ann = await user();
    const [agent] = await sql<{ id: string }[]>`
      insert into users (oidc_issuer, owner_id) values ('agent', ${ann.id}) returning id`;
    expect(await startTrial(sql, billing.trial, agent!.id)).toBe('no_account');
    const free = createApp({ config: testConfig, sql });
    const off = Object.assign(new Client(free), { jar: ann.jar });
    expect((await off.json('/api/billing/trial', 'POST', {})).status).toBe(404);
  });
});

describe('paying during the trial', () => {
  it('starts the paid time at the trial’s end, and mails nothing more', async () => {
    const ann = await user();
    const { plan: trial } = await start(ann);
    const portal = (await (await ann.json('/api/billing/portal', 'POST', {})).json()) as {
      url: string;
    };
    const ref = new URLSearchParams(new URL(portal.url).hash.slice(1)).get('ref');
    const paid = await new Client(app).json('/api/billing/sandbox', 'POST', {
      ref,
      kind: 'paid',
      price: 'year',
    });
    expect(paid.status).toBe(204);
    const plan = (await me(ann)).plan!;
    expect(plan).toMatchObject({ plan: 'year', syncs: true, trialUntil: trial!.until });
    const year = new Date(trial!.until!);
    year.setUTCFullYear(year.getUTCFullYear() + 1);
    expect(plan.until).toBe(year.toISOString());
    // A second checkout would pay twice.
    expect((await ann.json('/api/billing/checkout', 'POST', { price: 'month' })).status).toBe(409);
    // Day 11 and after: no trial mails, nothing deleted.
    const sent = mailsTo(ann.email).length;
    await age(ann, 30);
    await sweep();
    expect(mailsTo(ann.email)).toHaveLength(sent);
    expect((await me(ann)).plan).toMatchObject({ syncs: true });
  });
});

describe('the trial sweep', () => {
  it('mails three days before the end, on the end and the day before the copy goes, each once', async () => {
    const ann = await user();
    const { plan } = await start(ann, { locale: 'en' });
    const until = Date.parse(plan!.until!);
    await expect.poll(() => mailsTo(ann.email).length).toBe(1);
    const subjects = () => mailsTo(ann.email).map((m) => m.subject);

    await sweep(new Date(until - 4 * DAY));
    expect(subjects()).toHaveLength(1);
    await sweep(new Date(until - 3 * DAY + 60_000));
    await sweep(new Date(until - 2 * DAY));
    const day = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    expect(subjects().at(-1)).toBe(`Your free sync ends on ${day.format(until)}`);
    expect(mailsTo(ann.email).at(-1)!.text).toContain(day.format(until + 7 * DAY));
    expect(mailsTo(ann.email).at(-1)!.text).toContain('4\u202f€ a month or 40\u202f€ a year');
    expect(subjects()).toHaveLength(2);

    await sweep(new Date(until + 60_000));
    await sweep(new Date(until + DAY));
    expect(subjects().at(-1)).toBe('Sync is paused; your tasks are safe on your devices');
    expect(subjects()).toHaveLength(3);
    // Paused now, and it says when the copy goes.
    await age(ann, 14);
    expect((await me(ann)).plan).toMatchObject({ syncs: false, trial: true });
    expect(Date.parse((await me(ann)).plan!.deletes!)).toBe(until - 14 * DAY + 7 * DAY);
    await sql`update grants set until = ${new Date(until)} where kind = 'trial'
      and account_id = (select id from billing_accounts where person_id = ${ann.id})`;

    await sweep(new Date(until + 6 * DAY + 60_000));
    await sweep(new Date(until + 6 * DAY + 2 * 60_000));
    expect(subjects().at(-1)).toBe('Your tasks leave our server tomorrow');
    expect(subjects()).toHaveLength(4);
  });

  it('deletes the server copy 7 days after, not before, and keeps what others share', async () => {
    const [ann, bob] = [await user(), await user()];
    await start(ann);
    await start(bob);
    const own = randomUUID();
    const shared = randomUUID();
    await push(ann, [rec(own), rec(own), { ...rec(ann.id), key_id: 'master' }, rec(shared)]);
    expect((await upload(ann, own, 1000)).status).toBe(204);
    // `shared` gets a member: it stays with them.
    await ann.json(`/api/spaces/${shared}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed: 'AnNlYWxlZA==',
    });
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: { id: string }[];
    };
    await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
    expect(
      await sql`select 1 from space_members where space_id = ${shared} and user_id = ${bob.id}`,
    ).toHaveLength(1);
    const count = async (space: string) =>
      (
        await sql<{ n: number }[]>`select count(*)::int as n from records where space_id = ${space}`
      )[0]!.n;
    const until = Date.parse((await me(ann)).plan!.until!);

    await sweep(new Date(until + 7 * DAY - 60_000));
    expect(await count(own)).toBe(2);
    await sweep(new Date(until + 7 * DAY + 60_000));
    expect(await count(own)).toBe(0);
    expect(await sql`select 1 from files where space_id = ${own}`).toHaveLength(0);
    // The list itself stays, marked; personal records and the shared list stay.
    expect(
      await sql`select 1 from spaces where id = ${own} and reset_seq is not null`,
    ).toHaveLength(1);
    expect(await count(ann.id)).toBeGreaterThan(0);
    expect(await count(shared)).toBe(1);
    // Done once: marked, and the next round leaves the mark as it was.
    const steps = async () =>
      (
        await sql<{ step: string }[]>`
          select step from trial_steps t join grants g on g.id = t.grant_id
          join billing_accounts a on a.id = g.account_id where a.person_id = ${ann.id}`
      ).map((r) => r.step);
    expect(await steps()).toContain('deleted');
    const mark = async () =>
      (await sql<{ reset_seq: string }[]>`select reset_seq from spaces where id = ${own}`)[0]!
        .reset_seq;
    const first = await mark();
    await sweep(new Date(until + 8 * DAY));
    await deleteServerCopy(sql, files, ann.id);
    expect(await mark()).toBe(first);
  });

  it('keeps tombstones, so a device that missed a purge can’t bring the record back', async () => {
    const ann = await user();
    await start(ann);
    const list = randomUUID();
    const gone = randomUUID();
    await push(ann, [rec(list), rec(list, gone)]);
    await sql`update records set ciphertext = null, key_id = null where space_id = ${list} and id = ${gone}`;
    expect(await deleteServerCopy(sql, files, ann.id)).toBe(1);
    const left = await sql<{ id: string }[]>`select id from records where space_id = ${list}`;
    expect(left.map((r) => r.id)).toEqual([gone]);
  });

  it('stops when a plan comes first, and the sweep marks it chosen', async () => {
    const ann = await user();
    await start(ann);
    const list = randomUUID();
    await push(ann, [rec(list)]);
    await setFreePlan(sql, ann.id, null, null);
    expect(await deleteServerCopy(sql, files, ann.id)).toBe(0);
    expect(await sql`select 1 from records where space_id = ${list}`).toHaveLength(1);
    await age(ann, 30);
    await sweep();
    expect(await sql`select 1 from records where space_id = ${list}`).toHaveLength(1);
  });

  it("empties a list of the person's own agent too", async () => {
    const ann = await user();
    await start(ann);
    const list = randomUUID();
    await push(ann, [rec(list)]);
    const [agent] = await sql<{ id: string }[]>`
      insert into users (oidc_issuer, owner_id) values ('agent', ${ann.id}) returning id`;
    await sql`insert into space_members (space_id, user_id, role) values (${list}, ${agent!.id}, 'editor')`;
    expect(await deleteServerCopy(sql, files, ann.id)).toBe(1);
    expect(await sql`select 1 from records where space_id = ${list}`).toHaveLength(0);
  });
});

describe('after the server copy was deleted', () => {
  it('has devices that synced it start over and push again; nothing lost, no duplicates', async () => {
    const ann = await user();
    await start(ann);
    const list = randomUUID();
    const ids = [randomUUID(), randomUUID()];
    await push(
      ann,
      ids.map((id) => rec(list, id)),
    );
    const phone = await pull(ann);
    const laptop = await pull(ann, {}, phone.epoch);
    expect(laptop.cursors[list]).toBeGreaterThan(0);

    await deleteServerCopy(sql, files, ann.id);
    // Both devices synced the copy: each starts over (once), and nothing is pulled from it.
    const again = await pull(ann, phone.cursors, phone.epoch);
    expect(again).toMatchObject({ restart: true, records: [] });
    expect(again.spaces.map((s) => s.id)).toContain(list);
    expect((await pull(ann, laptop.cursors, laptop.epoch)).restart).toBe(true);
    // Started over (cursors from 0): no second restart.
    expect((await pull(ann, {}, phone.epoch)).restart).toBeUndefined();

    // Paused: the pushes wait on the devices. With a plan they go through.
    await age(ann, 30);
    expect(
      (
        await push(
          ann,
          ids.map((id) => rec(list, id)),
        )
      ).paused,
    ).toEqual([list]);
    await setFreePlan(sql, ann.id, null, null);
    expect(
      (
        await push(
          ann,
          ids.map((id) => rec(list, id)),
        )
      ).accepted,
    ).toHaveLength(2);
    // The laptop pushes the same records: the same IDs, a conflict to merge, not a copy.
    const second = await push(
      ann,
      ids.map((id) => rec(list, id)),
    );
    expect(second.accepted).toHaveLength(0);
    const after = await pull(ann, {}, phone.epoch);
    expect(
      after.records
        .filter((r) => r.space_id === list)
        .map((r) => r.id)
        .sort(),
    ).toEqual([...ids].sort());
    // Synced past the mark: never told to start over again.
    expect((await pull(ann, after.cursors, after.epoch)).restart).toBeUndefined();
  });
});

describe('attachments on the trial', () => {
  it('holds the trial to its smaller quota, and a plan to the server’s', async () => {
    const ann = await user();
    await start(ann);
    const list = randomUUID();
    expect((await upload(ann, list, 700 * 1024)).status).toBe(204);
    const over = await upload(ann, list, 700 * 1024);
    expect(over.status).toBe(413);
    expect(await over.json()).toEqual({ error: 'quota' });
    expect((await me(ann)).files).toMatchObject({ quotaBytes: 1024 * 1024 });
    await setFreePlan(sql, ann.id, null, null);
    expect((await upload(ann, list, 700 * 1024)).status).toBe(204);
    expect((await me(ann)).files).toMatchObject({ quotaBytes: testConfig.files!.quotaBytes });
  });

  it('plan info says when a lapsed trial’s copy goes, and nothing for other plans', async () => {
    const ann = await user();
    await start(ann);
    await age(ann, 20);
    const info = planInfo(await planOf(sql, ann.id), Date.now(), 7)!;
    expect(info).toMatchObject({ syncs: false, trial: true });
    expect(Date.parse(info.deletes!)).toBe(Date.parse(info.until!) + 7 * DAY);
    expect(planInfo(await planOf(sql, ann.id))!.deletes).toBeUndefined();
  });
});
