import { DEFAULT_KDF } from '@ensydo/core';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { MemoryCounter } from '../src/limits';
import { testConfig } from './env';
import { emailLookup, openEmail, sealEmail } from '../src/data-key';
import {
  Client,
  forgetMail,
  mailedCodes,
  noteCode,
  setupApp,
  signUp,
  waitForMail,
} from './helpers';

const { app, sql } = setupApp();
const sent: { to: string; subject: string; text: string }[] = [];
const withMail = createApp({
  config: testConfig,
  sql,
  mail: async (to, subject, text) => {
    noteCode(to, subject);
    sent.push({ to, subject, text });
  },
});

let n = 0;
const email = () => `ec${++n}-${Date.now()}@example.test`;
const settle = () => new Promise((r) => setTimeout(r, 10)); // sending isn't awaited

async function signedUp(a = withMail) {
  const mail = email();
  const c = new Client(a);
  expect((await signUp(c, { email: mail, password: 'hunter22' })).status).toBe(200);
  return { c, mail };
}

const me = async (c: Client) =>
  (await (await c.request('/api/me')).json()) as { email: string; emailVerified: boolean };
const loginStatus = async (a: typeof app, mail: string, password: string) =>
  (await new Client(a).json('/api/auth/password/login', 'POST', { email: mail, password })).status;
/** A code to `to` for this account's email change; returns it */
async function codeFor(c: Client, to: string) {
  const res = await c.json('/api/auth/email/code', 'POST', { purpose: 'change', email: to });
  expect(res.status).toBe(204);
  await settle();
  return mailedCodes.get(to.toLowerCase())!;
}
/** What the app sends: the old login's authKey and the new address's (here just strings) */
const change = (c: Client, to: string, code?: string, current = 'hunter22') =>
  c.json('/api/auth/email/change', 'POST', {
    email: to,
    current,
    password: 'hunter33',
    ...(code ? { code } : {}),
  });

describe('sign-up codes', () => {
  it('creates a confirmed account only with the code mailed to the address', async () => {
    const mail = email();
    const c = new Client(withMail);
    expect((await c.json('/api/auth/signup/code', 'POST', { email: mail })).status).toBe(204);
    await waitForMail(mail);
    const code = mailedCodes.get(mail)!;
    expect(sent.findLast((m) => m.to === mail)!.subject).toBe(`${code} is your Ensydo code`);
    const up = (body: object) =>
      c.json('/api/auth/password/signup', 'POST', { email: mail, password: 'hunter22', ...body });
    expect(await (await up({})).json()).toEqual({ error: 'code_required' });
    const wrong = code === '000000' ? '000001' : '000000';
    expect(await (await up({ code: wrong })).json()).toEqual({ error: 'wrong_code' });
    // The check before the password step leaves the code for the sign-up.
    const check = (typed: string) =>
      c.json('/api/auth/signup/code/check', 'POST', { email: mail, code: typed });
    expect((await check(code)).status).toBe(204);
    expect((await check(code)).status).toBe(204);
    expect((await up({ code })).status).toBe(200);
    expect(await me(c)).toMatchObject({ email: mail, emailVerified: true });
    // No confirmation link any more: the code was the proof.
    expect(sent.filter((m) => m.to === mail)).toHaveLength(1);
  });

  it('answers the same for an address with an account, and mails that instead of a code', async () => {
    const { mail } = await signedUp();
    forgetMail(mail);
    const res = await new Client(withMail).json('/api/auth/signup/code', 'POST', { email: mail });
    expect(res.status).toBe(204);
    await waitForMail(mail);
    expect(mailedCodes.get(mail)).toBeUndefined();
    expect(sent.findLast((m) => m.to === mail)!.subject).toBe('You already have an Ensydo account');
  });

  it('answers before storing the code, as for an address with an account (no timing tell)', async () => {
    const mail = email();
    const c = new Client(withMail);
    // While the codes table can't be written, the answer still comes; the code follows.
    let answered: number | 'waiting' = 'waiting';
    await sql.begin(async (tx) => {
      await tx`lock table email_codes in exclusive mode`;
      const res = c.json('/api/auth/signup/code', 'POST', { email: mail });
      answered = await Promise.race([
        res.then((r) => r.status),
        new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), 1000)),
      ]);
      expect(mailedCodes.get(mail)).toBeUndefined();
    });
    expect(answered).toBe(204);
    await waitForMail(mail);
    expect(mailedCodes.get(mail)).toMatch(/^\d{6}$/);
  });

  it('takes five wrong codes, then a new one is needed', async () => {
    const mail = email();
    const c = new Client(withMail);
    await c.json('/api/auth/signup/code', 'POST', { email: mail });
    await waitForMail(mail);
    const code = mailedCodes.get(mail)!;
    const wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++)
      await c.json('/api/auth/signup/code/check', 'POST', { email: mail, code: wrong });
    const res = await c.json('/api/auth/signup/code/check', 'POST', { email: mail, code });
    expect(await res.json()).toEqual({ error: 'expired_code' });
  });

  it("doesn't take one address's code for another", async () => {
    const [a, b] = [email(), email()];
    const c = new Client(withMail);
    await c.json('/api/auth/signup/code', 'POST', { email: a });
    await waitForMail(a);
    const res = await c.json('/api/auth/password/signup', 'POST', {
      email: b,
      password: 'hunter22',
      code: mailedCodes.get(a),
    });
    expect(res.status).toBe(400);
  });

  it('stops at the server-wide hourly cap on auth mails, like the per-address limit (yHxA385P)', async () => {
    const { mail: known } = await signedUp();
    const to: string[] = [];
    const capped = createApp({
      config: { ...testConfig, limits: { authMails: 3 } },
      sql,
      counter: new MemoryCounter(),
      mail: async (m) => {
        to.push(m);
      },
    });
    const c = new Client(capped);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // A code, a "you already have an account" and a reset (to nobody) all count.
      expect((await c.json('/api/auth/signup/code', 'POST', { email: email() })).status).toBe(204);
      expect((await c.json('/api/auth/signup/code', 'POST', { email: known })).status).toBe(204);
      expect((await c.json('/api/auth/password/forgot', 'POST', { email: email() })).status).toBe(
        204,
      );
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('cap on auth mails'));
      // The code and the "already have an account" mail; a reset to nobody sends none.
      await vi.waitFor(() => expect(to).toHaveLength(2));
      const before = to.length;
      // Fresh addresses, each far below its own limit: the server's cap answers.
      for (const path of ['/api/auth/signup/code', '/api/auth/password/forgot']) {
        const res = await c.json(path, 'POST', {
          email: path.endsWith('forgot') ? known : email(),
        });
        expect(res.status).toBe(429);
        expect(await res.json()).toEqual({ error: 'too_many_attempts' });
      }
      await settle();
      expect(to).toHaveLength(before);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('cap on auth mails'));
    } finally {
      warn.mockRestore();
    }
  });

  it('needs no code without SMTP', async () => {
    const mail = email();
    const c = new Client(app);
    expect((await c.json('/api/auth/signup/code', 'POST', { email: mail })).status).toBe(404);
    const res = await c.json('/api/auth/password/signup', 'POST', {
      email: mail,
      password: 'hunter22',
    });
    expect(res.status).toBe(200);
    expect(await me(c)).toMatchObject({ emailVerified: true });
  });
});

describe('changing the email', () => {
  it('needs the password and the code mailed to the new address', async () => {
    const { c, mail } = await signedUp();
    const to = email();
    const code = await codeFor(c, to);
    expect((await change(c, to)).status).toBe(400); // no code
    expect((await change(c, to, code, 'wrong-one')).status).toBe(401);
    const wrong = code === '000000' ? '000001' : '000000';
    expect(await (await change(c, to, wrong)).json()).toEqual({ error: 'wrong_code' });
    // A wrong password didn't use up a try: the code still works.
    expect((await change(c, to.toUpperCase(), code)).status).toBe(204);
    expect(await me(c)).toMatchObject({ email: to, emailVerified: true });
    expect(await loginStatus(withMail, to, 'hunter33')).toBe(200);
    expect(await loginStatus(withMail, mail, 'hunter22')).toBe(401);
    // The old (confirmed) address hears of it.
    const notice = sent.findLast((m) => m.to === mail)!;
    expect(notice.subject).toBe('Your Ensydo email was changed');
    expect(notice.text).toContain(to);
  });

  it("doesn't tell an unconfirmed old address (it may be a typo, someone else's)", async () => {
    const { c, mail } = await signedUp();
    await sql`update users set email_verified = false where email_hmac = ${emailLookup(mail)}`;
    const before = sent.filter((m) => m.to === mail).length;
    const to = email();
    expect((await change(c, to, await codeFor(c, to))).status).toBe(204);
    await settle();
    expect(sent.filter((m) => m.to === mail)).toHaveLength(before);
    expect(await me(c)).toMatchObject({ email: to, emailVerified: true });
  });

  it("refuses another password account's address before sending a code", async () => {
    const { c } = await signedUp();
    const taken = await signedUp();
    const res = await c.json('/api/auth/email/code', 'POST', {
      purpose: 'change',
      email: taken.mail,
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'email_taken' });
  });

  it("takes only this account's code for this address", async () => {
    const a = await signedUp();
    const b = await signedUp();
    const to = email();
    const code = await codeFor(a.c, to);
    expect((await change(b.c, to, code)).status).toBe(400);
    const other = email();
    expect((await change(a.c, other, code)).status).toBe(400);
    expect((await change(a.c, to, code)).status).toBe(204);
  });

  it('moves pending shares only from a confirmed address', async () => {
    const { c, mail } = await signedUp();
    const [user] = await sql<
      { id: string }[]
    >`select id from users where email_hmac = ${emailLookup(mail)}`;
    const id = user!.id;
    await sql`insert into pending_shares (space_id, from_user, email_enc, email_hmac, via,
        expires_at)
      values (${id}, ${id}, ${sealEmail(mail)}, ${emailLookup(mail)}, 'admin',
        now() + interval '1 day')`;
    const to = email();
    await change(c, to, await codeFor(c, to));
    const rows = await sql<{ email_enc: Buffer; email_hmac: Buffer }[]>`
      select email_enc, email_hmac from pending_shares where space_id = ${id}`;
    expect(rows.map((r) => openEmail(r.email_enc))).toEqual([to]);
    expect(rows[0]!.email_hmac).toEqual(emailLookup(to));
    // The account: sealed and keyed, and no login ID (unused since 052).
    const [moved] = await sql<{ oidc_sub_hmac: Buffer | null; email_enc: Buffer }[]>`
      select oidc_sub_hmac, email_enc from users where id = ${id}`;
    expect(moved!.oidc_sub_hmac).toBeNull();
    expect(openEmail(moved!.email_enc)).toBe(to);
  });

  it("keeps the new address's login parameters", async () => {
    const { c } = await signedUp();
    const to = email();
    const res = await c.json('/api/auth/email/change', 'POST', {
      email: to,
      current: 'hunter22',
      password: 'hunter33',
      kdf: DEFAULT_KDF,
      code: await codeFor(c, to),
    });
    expect(res.status).toBe(204);
    const params = async (address: string) =>
      (await (
        await new Client(withMail).json('/api/auth/password/params', 'POST', { email: address })
      ).json()) as { kdf: object };
    expect((await params(to)).kdf).toEqual(DEFAULT_KDF);
  });

  it('needs no code without SMTP', async () => {
    const { c } = await signedUp(app);
    const to = email();
    expect((await change(c, to)).status).toBe(204);
    expect(await me(c)).toMatchObject({ email: to, emailVerified: true });
  });
});
