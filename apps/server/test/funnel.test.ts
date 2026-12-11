import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createSession } from '../src/auth';
import { connect } from '../src/db';
import { funnel } from '../src/funnel';
import { testConfig } from './env';
import { Client, signUp } from './helpers';

// The funnel from data the server already has (pYYOGHqD), by the sign-up's campaign (Aq2zw1u5).
const sql = connect(testConfig.databaseUrl);
afterAll(() => sql.end());
const app = createApp({ config: testConfig, sql });

/** Signs a person up as the app does, with this campaign; returns their ID. */
async function person(ref?: string): Promise<string> {
  const c = new Client(app);
  const email = `funnel-${randomUUID()}@example.com`;
  const res = await signUp(c, {
    email,
    password: 'correct horse battery',
    ...(ref ? { ref } : {}),
  });
  expect(res.ok, await res.clone().text()).toBe(true);
  return ((await (await c.request('/api/me')).json()) as { id: string }).id;
}

describe('sign-up campaign', () => {
  it('keeps the campaign of the link that opened the app, and only that', async () => {
    const ref = `t-${randomUUID().slice(0, 8)}`;
    const id = await person(ref);
    const [row] = await sql<{ signup_ref: string | null }[]>`
      select signup_ref from users where id = ${id}`;
    expect(row!.signup_ref).toBe(ref);
    expect(
      (await sql`select signup_ref from users where id = ${await person()}`)[0]!.signup_ref,
    ).toBeNull();
  });

  it('drops anything but a campaign name, and signs up all the same', async () => {
    for (const ref of ['https://example.com/x', 'Hero', 'a b', 'x'.repeat(41), '-hero']) {
      const c = new Client(app);
      const res = await signUp(c, {
        email: `funnel-${randomUUID()}@example.com`,
        password: 'correct horse battery',
        ref,
      });
      expect(res.ok, ref).toBe(true);
      const { id } = (await (await c.request('/api/me')).json()) as { id: string };
      const [row] = await sql<{ signup_ref: string | null }[]>`
        select signup_ref from users where id = ${id}`;
      expect(row!.signup_ref, ref).toBeNull();
    }
  });
});

describe('funnel', () => {
  it('counts sign-ups per campaign and how far they got, never who', async () => {
    const ref = `t-${randomUUID().slice(0, 8)}`;
    const [a, b, c] = [await person(ref), await person(ref), await person(ref)];
    // a: a second device and a trial; b: paid; c: paying from the trial's end.
    await createSession(sql, a, 'Firefox on Android');
    const account = async (id: string) =>
      (
        await sql<{ id: string }[]>`
          insert into billing_accounts (kind, person_id) values ('person', ${id}) returning id`
      )[0]!.id;
    await sql`insert into grants (account_id, kind) values (${await account(a)}, 'trial')`;
    await sql`insert into subscriptions (account_id, provider, external_id, price_id, status,
        provider_updated_at)
      values (${await account(b)}, 'test', ${randomUUID()}, 'year', 'active', now())`;
    // c bought during the trial, billed from its end: not paid yet.
    await sql`insert into subscriptions (account_id, provider, external_id, price_id, status,
        provider_updated_at)
      values (${await account(c)}, 'test', ${randomUUID()}, 'year', 'trialing', now())`;
    // An agent of a doesn't count as a sign-up.
    await sql`insert into users (owner_id, email_verified, signup_ref) values (${a}, false, ${ref})`;

    const report = await funnel(sql);
    const cohort = report.cohorts.filter((r) => r.ref === ref);
    expect(cohort).toHaveLength(1);
    expect(cohort[0]).toMatchObject({ signups: 3, trials: 1, secondDevice: 1, paid: 1 });
    expect(cohort[0]!.week).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(report.weeklyActive).toBeGreaterThanOrEqual(3);
    // Counts only: no IDs anywhere in it.
    expect(JSON.stringify(report)).not.toMatch(new RegExp(`${a}|${b}|${c}`));
  });
});
