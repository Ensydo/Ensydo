import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { testConfig } from './env';
import { Client, setupApp } from './helpers';
import { emailLookup } from '../src/data-key';

/**
 * Emails go out without being awaited, so a mail server that fails doesn't fail the request, and
 * the answer is the same whether the address has an account (it would tell otherwise). The failure
 * is only logged, without the address.
 */
const { sql } = setupApp();
const failing = createApp({
  config: testConfig,
  sql,
  mail: async () => {
    throw new Error('SMTP is down');
  },
});
const email = () => `mailfail-${randomUUID()}@example.test`;
const settle = () => new Promise((r) => setTimeout(r, 20));

afterEach(() => vi.restoreAllMocks());

describe('a mail server that fails', () => {
  it('answers sign-up codes, email codes and reset requests as usual, and logs it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const taken = `taken-${randomUUID()}@example.test`;
    const c = new Client(failing);
    await c.login(taken.split('@')[0]!);
    const unconfirmed =
      await sql`update users set email_verified = false where email_hmac = ${emailLookup(taken)}
      returning id`;
    expect(unconfirmed).toHaveLength(1);

    const anon = new Client(failing);
    // A new address and one with an account: the same answer.
    for (const address of [email(), taken])
      expect((await anon.json('/api/auth/signup/code', 'POST', { email: address })).status).toBe(
        204,
      );
    expect((await anon.json('/api/auth/password/forgot', 'POST', { email: taken })).status).toBe(
      204,
    );
    expect((await c.json('/api/auth/email/code', 'POST', { purpose: 'confirm' })).status).toBe(204);
    await settle();

    const logged = () => warn.mock.calls.map((args) => args.join(' '));
    // The code is stored after the answer, then mailed.
    await vi.waitFor(() => {
      for (const what of ['code email', 'have-account email', 'reset email'])
        expect(logged().some((line) => line.startsWith(`${what} failed: SMTP is down`))).toBe(true);
    });
    expect(logged().join('\n')).not.toContain('@example.test');
  });
});
