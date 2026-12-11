import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { confirmAllEmails } from '../src/auth';
import { testConfig } from './env';
import { Client, setupApp } from './helpers';

/*
 * ENSYDO_EMAILS_VERIFIED (default true): addresses count as confirmed as they are, with SMTP too,
 * so nothing asks for a code. The other tests run as app.ensydo.com (false: codes).
 */

const { sql } = setupApp();
const sent: string[] = [];
const trusting = createApp({
  config: { ...testConfig, emailsVerified: true },
  sql,
  mail: async (to) => {
    sent.push(to);
  },
});
const proving = createApp({ config: testConfig, sql, mail: async () => {} });

let n = 0;
const address = () => `ev${++n}-${Date.now()}@example.test`;
const verified = async (c: Client) =>
  ((await (await c.request('/api/me')).json()) as { emailVerified: boolean }).emailVerified;

describe('emails verified by default', () => {
  it('signs up without a code, confirmed, and mails nothing for it', async () => {
    const email = address();
    const c = new Client(trusting);
    // The app asks for a code first and goes on without one on a 404 (as without SMTP).
    expect((await c.json('/api/auth/signup/code', 'POST', { email })).status).toBe(404);
    const res = await c.json('/api/auth/password/signup', 'POST', { email, password: 'hunter22' });
    expect(res.status).toBe(200);
    expect(await verified(c)).toBe(true);
    expect(sent).not.toContain(email);
    // With codes on, the same sign-up needs one.
    const other = await new Client(proving).json('/api/auth/password/signup', 'POST', {
      email: address(),
      password: 'hunter22',
    });
    expect(await other.json()).toEqual({ error: 'code_required' });
  });

  it('confirms every address left unconfirmed when the server starts', async () => {
    const c = new Client(proving);
    await c.login(`unverified-c${Date.now()}`);
    expect(await verified(c)).toBe(false);
    // In a transaction that's undone: the other test files' unconfirmed accounts stay as they are.
    const undo = new Error('undo');
    await sql
      .begin(async (tx) => {
        expect(await confirmAllEmails(tx as unknown as typeof sql)).toBeGreaterThanOrEqual(1);
        const [left] = await tx<{ n: number }[]>`
          select count(*)::int as n from users
          where email_enc is not null and not email_verified and owner_id is null`;
        expect(left!.n).toBe(0);
        throw undo;
      })
      .catch((err: unknown) => {
        if (err !== undo) throw err;
      });
  });
});
