import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/auth';
import { base32, matchStep, stepOf, totpAt } from '../src/two-step';
import { createApp } from '../src/app';
import { testConfig } from './env';
import { Client, noteCode, setupApp, signUp as signUpWith } from './helpers';
import { dataKey, emailLookup } from '../src/data-key';

const { app, sql } = setupApp();

let n = 0;
const email = () => `ts${++n}-${Date.now()}@example.test`;

/** Decodes the setup's base32 secret back to bytes, as an authenticator app does */
function unbase32(s: string): Uint8Array {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = (value << 5) | A.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

async function signUp(a = app) {
  const mail = email();
  const c = new Client(a);
  expect((await signUpWith(c, { email: mail, password: 'hunter22' })).status).toBe(200);
  return { c, mail };
}

/** Sets two-step up for a fresh account; returns its secret and backup codes */
async function withTwoStep(a = app) {
  const { c, mail } = await signUp(a);
  const setup = (await (await c.json('/api/two-step/setup', 'POST', {})).json()) as {
    secret: string;
    uri: string;
  };
  const secret = unbase32(setup.secret);
  // A code of the step before, so the login after it can use the current one.
  const code = totpAt(secret, stepOf(Date.now()) - 1);
  const res = await c.json('/api/two-step/confirm', 'POST', { code });
  expect(res.status).toBe(200);
  const { codes } = (await res.json()) as { codes: string[] };
  return { c, mail, secret, codes, uri: setup.uri };
}

const login = (mail: string) =>
  new Client(app).json('/api/auth/password/login', 'POST', { email: mail, password: 'hunter22' });

describe('TOTP codes', () => {
  it('matches RFC 6238 test vectors (SHA-1, last 6 digits)', () => {
    const secret = new TextEncoder().encode('12345678901234567890');
    // RFC 6238 appendix B: T = 59 s → 94287082, 1111111109 → 07081804, 1234567890 → 89005924
    expect(totpAt(secret, Math.floor(59 / 30))).toBe('287082');
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(totpAt(secret, Math.floor(1234567890 / 30))).toBe('005924');
    expect(base32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('takes a step either side of now, not older ones and not one used already', () => {
    const secret = new Uint8Array(20).fill(7);
    const now = 1_700_000_000_000;
    const s = stepOf(now);
    expect(matchStep(secret, totpAt(secret, s), now)).toBe(s);
    expect(matchStep(secret, totpAt(secret, s - 1), now)).toBe(s - 1);
    expect(matchStep(secret, totpAt(secret, s + 1), now)).toBe(s + 1);
    expect(matchStep(secret, totpAt(secret, s - 2), now)).toBeUndefined();
    expect(matchStep(secret, totpAt(secret, s), now, s)).toBeUndefined();
    expect(matchStep(secret, 'abcdef', now)).toBeUndefined();
  });
});

describe('two-step sign-in', () => {
  it('is off until the first code is typed, then asks for a code after the password', async () => {
    const { c, mail } = await signUp();
    expect(await (await c.request('/api/two-step')).json()).toMatchObject({ on: false });
    const setup = (await (await c.json('/api/two-step/setup', 'POST', {})).json()) as {
      uri: string;
    };
    expect(setup.uri).toMatch(/^otpauth:\/\/totp\/Ensydo.*\?secret=[A-Z2-7]+&issuer=/);
    // Set up but not confirmed: the login doesn't ask.
    const before = await login(mail);
    expect(await before.json()).not.toHaveProperty('twoStep');

    const { mail: on } = await withTwoStep();
    const res = await login(on);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { twoStep: string };
    expect(body.twoStep).toMatch(/^[\w-]{43}$/);
  });

  it('logs in with the code, once', async () => {
    const { mail, secret } = await withTwoStep();
    const b = new Client(app);
    const { twoStep } = (await (
      await b.json('/api/auth/password/login', 'POST', { email: mail, password: 'hunter22' })
    ).json()) as { twoStep: string };
    expect(b.jar.get(SESSION_COOKIE)).toBeUndefined();
    const code = totpAt(secret, stepOf(Date.now()));
    expect(
      (await b.json('/api/auth/two-step', 'POST', { challenge: twoStep, code: '000000' })).status,
    ).toBe(400);
    expect((await b.json('/api/auth/two-step', 'POST', { challenge: twoStep, code })).status).toBe(
      200,
    );
    expect((await b.request('/api/me')).status).toBe(200);
    // The challenge is used up, and the same code doesn't work for a second login.
    expect((await b.json('/api/auth/two-step', 'POST', { challenge: twoStep, code })).status).toBe(
      400,
    );
    const again = (await (await login(mail)).json()) as { twoStep: string };
    const replay = await new Client(app).json('/api/auth/two-step', 'POST', {
      challenge: again.twoStep,
      code,
    });
    expect(replay.status).toBe(400);
  });

  it('takes each backup code once', async () => {
    const { mail, codes, c } = await withTwoStep();
    expect(codes).toHaveLength(10);
    const use = async (code: string) => {
      const { twoStep } = (await (await login(mail)).json()) as { twoStep: string };
      return new Client(app).json('/api/auth/two-step', 'POST', { challenge: twoStep, code });
    };
    const ok = await use(codes[0]!.toUpperCase().replace('-', ' '));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ backupLeft: 9 });
    expect((await use(codes[0]!)).status).toBe(400);
    expect(await (await c.request('/api/two-step')).json()).toMatchObject({
      on: true,
      backupCodes: 9,
    });
  });

  it('keeps backup codes only as a keyed hash of the user and the code', async () => {
    const { mail, codes, c } = await withTwoStep();
    const { id } = (await (await c.request('/api/me')).json()) as { id: string };
    const stored = (
      await sql<{ code_hash: Buffer }[]>`
        select code_hash from totp_backup_codes where user_id = ${id}`
    ).map((r) => r.code_hash.toString('hex'));
    expect(stored).toHaveLength(10);
    // Not the plain SHA-256 a dump could try codes against, and not the same for another user.
    const plain = (code: string) =>
      createHash('sha256')
        .update(`ensydo backup code\0${code.replace('-', '')}`)
        .digest('hex');
    for (const code of codes) expect(stored).not.toContain(plain(code));
    expect(stored).toContain(
      dataKey()
        .lookup('backup', `${id}\0${codes[0]!.replace('-', '')}`)
        .toString('hex'),
    );

    // A code from before (stored as that plain SHA-256) still works, once.
    await sql`delete from totp_backup_codes where user_id = ${id}`;
    const old = 'abcde-fghjk';
    await sql`insert into totp_backup_codes (user_id, code_hash)
      values (${id}, ${createHash('sha256').update('ensydo backup code\0abcdefghjk').digest()})`;
    const use = async (code: string) => {
      const { twoStep } = (await (await login(mail)).json()) as { twoStep: string };
      return new Client(app).json('/api/auth/two-step', 'POST', { challenge: twoStep, code });
    };
    expect((await use(old)).status).toBe(200);
    expect((await use(old)).status).toBe(400);
  });

  it('ends a challenge after five wrong codes', async () => {
    const { mail, secret } = await withTwoStep();
    const { twoStep } = (await (await login(mail)).json()) as { twoStep: string };
    const b = new Client(app);
    for (let i = 0; i < 5; i++)
      await b.json('/api/auth/two-step', 'POST', { challenge: twoStep, code: '000000' });
    const code = totpAt(secret, stepOf(Date.now()));
    const res = await b.json('/api/auth/two-step', 'POST', { challenge: twoStep, code });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'expired' });
  });

  it('needs a fresh sign-in to set up or turn off, and turning off stops asking', async () => {
    const { c, mail } = await withTwoStep();
    await sql`update sessions set authed_at = now() - interval '1 hour'
      where user_id = (select id from users where email_hmac = ${emailLookup(mail)})`;
    expect((await c.request('/api/two-step', { method: 'DELETE' })).status).toBe(403);
    expect((await c.json('/api/two-step/backup-codes', 'POST', {})).status).toBe(403);
    await sql`update sessions set authed_at = now()
      where user_id = (select id from users where email_hmac = ${emailLookup(mail)})`;
    expect((await c.json('/api/two-step/setup', 'POST', {})).status).toBe(409);
    expect((await c.request('/api/two-step', { method: 'DELETE' })).status).toBe(204);
    expect(await (await login(mail)).json()).not.toHaveProperty('twoStep');
  });
});

describe('log out all other devices', () => {
  it('ends every other session, not this one', async () => {
    const { c, mail } = await signUp();
    const others = [new Client(app), new Client(app)];
    for (const o of others)
      await o.json('/api/auth/password/login', 'POST', { email: mail, password: 'hunter22' });
    const res = await c.request('/api/sessions', { method: 'DELETE' });
    expect(await res.json()).toEqual({ ended: 2 });
    expect((await c.request('/api/me')).status).toBe(200);
    for (const o of others) expect((await o.request('/api/me')).status).toBe(401);
  });
});

describe('two-step sign-in with email', () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  const withMail = createApp({
    config: testConfig,
    sql,
    mail: async (to, subject, text) => {
      noteCode(to, subject);
      sent.push({ to, subject, text });
    },
  });
  const settle = () => new Promise((r) => setTimeout(r, 20)); // sending isn't awaited
  const subjects = (to: string) => sent.filter((m) => m.to === to).map((m) => m.subject);

  it('mails when it is turned on and when it is turned off (decision 3 A)', async () => {
    const { c, mail } = await withTwoStep(withMail);
    await settle();
    expect(subjects(mail)).toContain('Two-factor authentication is on for your Ensydo account');
    expect((await c.request('/api/two-step', { method: 'DELETE' })).status).toBe(204);
    await settle();
    expect(subjects(mail)).toContain('Two-factor authentication was turned off');
    // Turning off what's off already tells nobody.
    const before = subjects(mail).length;
    expect((await c.request('/api/two-step', { method: 'DELETE' })).status).toBe(204);
    await settle();
    expect(subjects(mail)).toHaveLength(before);
  });

  it('a reset link also needs its code (decision 1 A), and a wrong one keeps the link', async () => {
    const { mail, codes } = await withTwoStep(withMail);
    await new Client(withMail).json('/api/auth/password/forgot', 'POST', { email: mail });
    await settle();
    const text = sent.findLast((m) => m.to === mail && /reset-password/.test(m.text))!.text;
    const hash = new URL(/https?:\/\/\S+/.exec(text)![0]).hash.slice(1);
    const params = new URLSearchParams(hash);
    const link = { token: params.get('token')!, email: params.get('email')! };
    const check = await new Client(withMail).json('/api/auth/password/reset/check', 'POST', link);
    expect(await check.json()).toMatchObject({ twoStep: true });
    const reset = (body: object) =>
      new Client(withMail).json('/api/auth/password/reset', 'POST', {
        ...link,
        password: 'new-password',
        ...body,
      });
    expect(await (await reset({})).json()).toEqual({ error: 'code_required' });
    expect(await (await reset({ startOver: true })).json()).toEqual({ error: 'code_required' });
    expect(await (await reset({ code: '000000' })).json()).toEqual({ error: 'wrong_code' });
    const ok = await reset({ code: codes[0] });
    expect(ok.status).toBe(200);
    const login = await new Client(withMail).json('/api/auth/password/login', 'POST', {
      email: mail,
      password: 'new-password',
    });
    // Still on after the reset.
    expect(await login.json()).toHaveProperty('twoStep');
  });

  it("doesn't ask a reset for a code when two-step is off", async () => {
    const { mail } = await signUp(withMail);
    await new Client(withMail).json('/api/auth/password/forgot', 'POST', { email: mail });
    await settle();
    const text = sent.findLast((m) => m.to === mail && /reset-password/.test(m.text))!.text;
    const params = new URLSearchParams(new URL(/https?:\/\/\S+/.exec(text)![0]).hash.slice(1));
    const link = { token: params.get('token')!, email: params.get('email')! };
    const check = await new Client(withMail).json('/api/auth/password/reset/check', 'POST', link);
    expect(await check.json()).not.toHaveProperty('twoStep');
  });
});
