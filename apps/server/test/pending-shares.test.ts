import { randomUUID } from 'node:crypto';
import type {
  CreatedInvitation,
  IncomingShare,
  InstanceInfo,
  JoinRequestInfo,
  Me,
  MembersResponse,
  PullResponse,
} from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { testConfig } from './env';
import {
  Client,
  kemKeyFor,
  mailedCodes,
  noteCode,
  setupApp,
  signUp,
  type TestApp,
} from './helpers';

/**
 * Pending shares (src/pending-shares.ts; tasks ByFAQnn3, qsRHlgMM) and confirming the email
 * (task SmU5qJFE): inviting an address with no account behind it yet.
 */

const { sql } = setupApp();
type Sent = { to: string; subject: string; text: string; html?: string };
const sent: Sent[] = [];
const mail = async (to: string, subject: string, text: string, html?: string) => {
  noteCode(to, subject);
  sent.push({ to, subject, text, html });
};
/** Open sign-up with SMTP: pending shares email a sign-up link. */
const open = createApp({ config: testConfig, sql, mail });
/** Invite only: pending shares ask the admins. */
const closed = createApp({ config: { ...testConfig, passwordSignup: 'invite' }, sql, mail });
/** Open sign-up, no SMTP: no pending shares; new accounts count as confirmed. */
const noMail = createApp({ config: testConfig, sql });

let n = 0;
const address = () => `pend${++n}-${randomUUID().slice(0, 8)}@example.test`;
const settle = () => new Promise((r) => setTimeout(r, 30)); // emails aren't awaited
const mailsTo = (to: string) => sent.filter((m) => m.to === to);
const linkIn = (m: Sent) => new URL(/https?:\/\/\S+/.exec(m.text)![0]);
const tokenIn = (m: Sent) => new URLSearchParams(linkIn(m).hash.slice(1)).get('token')!;
/** Confirms `c`'s email with a code (QTz8rUC7), as Settings does. */
async function confirmEmail(c: Client & { email: string }) {
  const asked = await c.json('/api/auth/email/code', 'POST', { purpose: 'confirm' });
  expect(asked.status).toBe(204);
  await settle();
  return c.json('/api/auth/email/confirm', 'POST', { code: mailedCodes.get(c.email) });
}
const publicKey = () =>
  Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';

/** A password account on `on`; `confirmed` and `key` as asked. */
async function person(
  on: TestApp,
  opts: {
    email?: string;
    confirmed?: boolean;
    key?: boolean;
    invite?: string;
    /** An account from before sign-up codes (nLGOWYoo): unconfirmed, no code mail */
    beforeCodes?: boolean;
  } = {},
) {
  const email = opts.email ?? address();
  const c = new Client(on);
  const res = await signUp(c, {
    email,
    password: 'hunter22',
    ...(opts.invite ? { invite: opts.invite } : {}),
  });
  expect(res.status).toBe(200);
  const me = (await (await c.request('/api/me')).json()) as Me;
  if (opts.confirmed ?? true) await sql`update users set email_verified = true where id = ${me.id}`;
  if (opts.beforeCodes) {
    await sql`update users set email_verified = false where id = ${me.id}`;
    sent.splice(
      0,
      sent.length,
      ...sent.filter((m) => !(m.to === email && /^\d{6} /.test(m.subject))),
    );
  }
  const key = publicKey();
  if (opts.key ?? true)
    expect((await c.json('/api/identity', 'PUT', { publicKey: key })).status).toBe(204);
  return Object.assign(c, { id: me.id, email, publicKey: key });
}

const rec = (space: string) => ({
  space_id: space,
  id: space,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, ...Buffer.from('opaque')]).toString('base64'),
});
async function listOf(c: Client) {
  const list = randomUUID();
  await c.json('/api/sync/push', 'POST', { records: [rec(list)] });
  return list;
}
const pull = async (c: Client) =>
  (await (await c.json('/api/sync/pull', 'POST', { cursors: {} })).json()) as PullResponse;
const spaceIn = async (c: Client, list: string) =>
  (await pull(c)).spaces.find((s) => s.id === list);
const members = async (c: Client, list: string) =>
  (await (await c.request(`/api/spaces/${list}/members`)).json()) as MembersResponse;
const invitePending = (c: Client, list: string, email: string, extra: object = {}) =>
  c.json(`/api/spaces/${list}/pending`, 'POST', { email, ...extra });
// Share box v2's first byte (oy3ABmLw), then whatever: opaque to the server.
const sealed = Buffer.from([2, ...Buffer.from('a list key, encrypted for the recipient')]).toString(
  'base64',
);

describe('pending shares', () => {
  it('emails a sign-up link; signing up with it confirms the email, then the invitation replaces it', async () => {
    const ann = await person(open);
    const list = await listOf(ann);
    const to = address();
    const res = await invitePending(ann, list, to.toUpperCase());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ via: 'email' });
    expect((await members(ann, list)).pending).toEqual([
      {
        id: expect.any(String),
        email: to,
        via: 'email',
        invitedBy: ann.id,
        expiresAt: expect.any(String),
      },
    ]);
    // 14 days, like an admin's invitation.
    const days =
      (Date.parse((await members(ann, list)).pending![0]!.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(14.1);

    await settle();
    const [mailed] = mailsTo(to);
    expect(mailsTo(to)).toHaveLength(1);
    expect(mailed!.subject).toBe(`${ann.email} wants to share a list with you`);
    expect(linkIn(mailed!).pathname).toBe('/join');
    // The join page fills in the address and names who invited.
    const peek = (on: TestApp) =>
      new Client(on).json('/api/auth/invitation', 'POST', { token: tokenIn(mailed!) });
    expect(await (await peek(open)).json()).toEqual({ from: ann.email, email: to });

    // Not ready until the account has a confirmed email and a key.
    expect((await spaceIn(ann, list))?.pendingReady).toBeUndefined();
    const bob = await person(open, {
      email: to,
      confirmed: false,
      key: false,
      invite: tokenIn(mailed!),
    });
    const [row] = await sql<{ verified: boolean }[]>`
      select email_verified as verified from users where id = ${bob.id}`;
    expect(row!.verified).toBe(true);
    // No separate confirmation email: the link was the proof.
    await settle();
    expect(mailsTo(to)).toHaveLength(1);
    // The link works once.
    expect((await peek(open)).status).toBe(404);
    expect((await spaceIn(ann, list))?.pendingReady).toBeUndefined();

    await bob.json('/api/identity', 'PUT', { publicKey: bob.publicKey });
    expect((await spaceIn(ann, list))?.pendingReady).toBe(true);
    expect((await members(ann, list)).pending![0]!.user).toEqual({
      id: bob.id,
      email: to,
      publicKey: bob.publicKey,
      kemPublicKey: kemKeyFor(bob.publicKey),
    });

    // Ann's app sends the invitation: the pending share is done.
    const share = { to: bob.id, kind: 'invite', sealed };
    expect((await ann.json(`/api/spaces/${list}/shares`, 'POST', share)).status).toBe(204);
    expect((await members(ann, list)).pending).toEqual([]);
    expect((await spaceIn(ann, list))?.pendingReady).toBeUndefined();
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    expect(shares.map((s) => s.spaceId)).toEqual([list]);
    await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
    expect((await members(ann, list)).members.map((m) => m.id)).toEqual([ann.id, bob.id]);
  });

  it('answers the same whether or not an account exists, and emails what each needs', async () => {
    const ann = await person(open);
    const list = await listOf(ann);
    const nobody = address();
    const unconfirmed = await person(open, { confirmed: false, beforeCodes: true, key: true });
    const noKey = await person(open, { key: false });
    const ready = await person(open);
    const before = sent.length;
    const answers = [];
    for (const to of [nobody, unconfirmed.email, noKey.email, ready.email]) {
      const res = await invitePending(ann, list, to);
      answers.push([res.status, await res.json()]);
    }
    expect(new Set(answers.map((a) => JSON.stringify(a)))).toEqual(
      new Set([JSON.stringify([200, { via: 'email' }])]),
    );
    await settle();
    // Unconfirmed: who wants to share and where to confirm, without a link (audit 04-02: whoever
    // signed up with the address would get it confirmed by the owner's click). Only the
    // sign-up's own email carries one.
    const notice = mailsTo(unconfirmed.email).at(-1)!;
    expect(notice.subject).toBe(`${ann.email} wants to share a list with you: confirm your email`);
    expect(notice.text).toContain('open Ensydo and confirm your email in Settings');
    expect(notice.text).not.toMatch(/https?:\/\//);
    expect(notice.html).not.toMatch(/href=/);
    expect(mailsTo(unconfirmed.email)).toHaveLength(1);
    expect(mailsTo(noKey.email).at(-1)!.subject).toBe(`${ann.email} invited you to a list`);
    // Ready: nothing yet; the invitation itself comes from Ann's app (and emails then).
    expect(sent.slice(before).filter((m) => m.to === ready.email)).toEqual([]);
    expect((await spaceIn(ann, list))?.pendingReady).toBe(true);

    // Confirming (with the code, in that account) makes them ready too.
    expect((await confirmEmail(unconfirmed)).status).toBe(204);
    const pending = (await members(ann, list)).pending!;
    expect(pending.find((p) => p.email === unconfirmed.email)?.user?.id).toBe(unconfirmed.id);
    expect(pending.find((p) => p.email === nobody)?.user).toBeUndefined();
    expect(pending.find((p) => p.email === noKey.email)?.user).toBeUndefined();
  });

  it('emails only who invited and the server, never what the inviter typed', async () => {
    const ann = await person(open);
    const list = await listOf(ann);
    const to = address();
    const res = await invitePending(ann, list, to, { message: 'Cheap pills at evil.example' });
    expect(res.status).toBe(200);
    await settle();
    const [m] = mailsTo(to);
    for (const part of [m!.subject, m!.text, m!.html!]) {
      expect(part).not.toContain('evil.example');
      expect(part).not.toContain(list);
    }
    expect(m!.text).toContain(ann.email);
    expect(m!.text).toContain('app.test');
    // Its HTML part is the app's mail card, escaped (mail-html.ts).
    expect(m!.html).toContain('<!doctype html>');
    // In the language the inviter's app asked for, when the address has no account.
    const de = address();
    await invitePending(ann, list, de, { locale: 'de' });
    await settle();
    expect(mailsTo(de)[0]!.subject).toBe(`${ann.email} möchte eine Liste mit dir teilen`);
  });

  it('limits new-person invitations per inviter and day, and emails per address and hour', async () => {
    const limited = createApp({
      config: { ...testConfig, limits: { pendingInvites: 2 } },
      sql,
      mail,
    });
    const ann = await person(limited);
    const list = await listOf(ann);
    expect((await invitePending(ann, list, address())).status).toBe(200);
    expect((await invitePending(ann, list, address())).status).toBe(200);
    const third = await invitePending(ann, list, address());
    expect(third.status).toBe(429);
    expect(await third.json()).toEqual({ error: 'too_many_invites' });

    // The same address again and again (it renews the pending share), from two people: 5 emails
    // an hour in all, counted per address, not per inviter and address (HS7FANsw).
    const [bob, cy] = [await person(open), await person(open)];
    const [bobs, cys] = [await listOf(bob), await listOf(cy)];
    const to = address();
    for (let i = 0; i < 4; i++) expect((await invitePending(bob, bobs, to)).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await invitePending(cy, cys, to)).status).toBe(200);
    await settle();
    expect(mailsTo(to)).toHaveLength(5);
    expect((await members(bob, bobs)).pending).toHaveLength(1);
  });

  it('only for people who may invite, not themselves or members; owner or inviter withdraws', async () => {
    const ann = await person(open);
    const cy = await person(open);
    const list = await listOf(ann);
    // Cy joins as an editor.
    await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: cy.id, kind: 'invite', sealed });
    const { shares } = (await (await cy.request('/api/shares')).json()) as {
      shares: IncomingShare[];
    };
    await cy.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });

    const stranger = await person(open);
    expect((await invitePending(stranger, list, address())).status).toBe(404);
    expect((await invitePending(ann, list, ann.email)).status).toBe(400);
    expect((await invitePending(ann, list, cy.email)).status).toBe(409);
    expect((await invitePending(ann, list, 'not an email')).status).toBe(400);
    expect((await invitePending(ann, randomUUID(), address())).status).toBe(404);

    // Editors invite too; each sees what they sent, the owner sees all.
    const fromCy = address();
    const fromAnn = address();
    expect((await invitePending(cy, list, fromCy)).status).toBe(200);
    expect((await invitePending(ann, list, fromAnn)).status).toBe(200);
    expect((await members(cy, list)).pending!.map((p) => p.email)).toEqual([fromCy]);
    expect((await members(ann, list)).pending!.map((p) => p.email)).toEqual([fromCy, fromAnn]);
    const id = (email: string, all: MembersResponse) =>
      all.pending!.find((p) => p.email === email)!.id;
    const all = await members(ann, list);
    const withdraw = (c: Client, pid: string) =>
      c.request(`/api/spaces/${list}/pending/${pid}`, { method: 'DELETE' });
    expect((await withdraw(cy, id(fromAnn, all))).status).toBe(404);
    expect((await withdraw(stranger, id(fromCy, all))).status).toBe(404);
    expect((await withdraw(cy, id(fromCy, all))).status).toBe(204);
    expect((await withdraw(ann, id(fromAnn, all))).status).toBe(204);
    expect((await members(ann, list)).pending).toEqual([]);
  });

  it('is off on open sign-up without SMTP; new accounts there count as confirmed', async () => {
    const instance = async (on: TestApp) =>
      ((await (await new Client(on).request('/api/instance')).json()) as InstanceInfo).shareInvites;
    expect(await instance(open)).toBe('email');
    expect(await instance(closed)).toBe('admin');
    expect(await instance(noMail)).toBeNull();

    const ann = await person(noMail, { confirmed: false });
    expect(((await (await ann.request('/api/me')).json()) as Me).emailVerified).toBe(true);
    const list = await listOf(ann);
    const res = await invitePending(ann, list, address());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'no_mail' });
  });
});

describe('pending shares on invite-only servers', () => {
  /** A password account on the invite-only server (made through an admin's invitation). */
  async function admin() {
    const a = await person(open);
    await sql`update users set role = 'admin' where id = ${a.id}`;
    const c = new Client(closed);
    await c.json('/api/auth/password/login', 'POST', { email: a.email, password: 'hunter22' });
    return Object.assign(c, { id: a.id, email: a.email });
  }
  const requests = async (c: Client) =>
    (await (await c.request('/api/admin/join-requests')).json()) as JoinRequestInfo[];

  it('asks the admins instead of emailing; their invitation completes it', async () => {
    const boss = await admin();
    const ann = await person(open);
    const cy = await person(open);
    const annClosed = new Client(closed);
    await annClosed.json('/api/auth/password/login', 'POST', {
      email: ann.email,
      password: 'hunter22',
    });
    const cyClosed = new Client(closed);
    await cyClosed.json('/api/auth/password/login', 'POST', {
      email: cy.email,
      password: 'hunter22',
    });
    const list = await listOf(annClosed);
    const cys = await listOf(cyClosed);
    const to = address();
    const res = await invitePending(annClosed, list, to);
    expect(await res.json()).toEqual({ via: 'admin' });
    await invitePending(cyClosed, cys, to);
    await settle();
    // Nobody emails a stranger on an invite-only server.
    expect(mailsTo(to)).toEqual([]);
    expect((await members(annClosed, list)).pending![0]).toMatchObject({ email: to, via: 'admin' });

    // One request per address, with who asked; only for admins.
    expect((await annClosed.request('/api/admin/join-requests')).status).toBe(403);
    const mine = (await requests(boss)).filter((r) => r.email === to);
    expect(mine).toEqual([
      {
        email: to,
        requestedBy: expect.arrayContaining([ann.email, cy.email]),
        createdAt: expect.any(String),
        invitedAt: null,
      },
    ]);

    // One tap: the admin's join invitation (and its email).
    const inv = await boss.json('/api/admin/invitations', 'POST', { email: to });
    const { link } = (await inv.json()) as CreatedInvitation;
    expect((await requests(boss)).find((r) => r.email === to)?.invitedAt).toEqual(
      expect.any(String),
    );
    const token = new URLSearchParams(new URL(link).hash.slice(1)).get('token')!;
    const bob = await person(closed, { email: to, confirmed: false, invite: token });
    // Signed up through the invitation to this address: confirmed, keyed, ready.
    expect((await spaceIn(annClosed, list))?.pendingReady).toBe(true);
    expect((await spaceIn(cyClosed, cys))?.pendingReady).toBe(true);
    expect((await members(annClosed, list)).pending![0]!.user?.id).toBe(bob.id);
    // Has an account now: no longer a request.
    expect((await requests(boss)).some((r) => r.email === to)).toBe(false);
  });

  it('lets an admin turn a request down', async () => {
    const boss = await admin();
    const ann = new Client(closed);
    const a = await person(open);
    await ann.json('/api/auth/password/login', 'POST', { email: a.email, password: 'hunter22' });
    const list = await listOf(ann);
    const to = address();
    await invitePending(ann, list, to);
    const dismiss = (email: string) =>
      boss.json('/api/admin/join-requests/dismiss', 'POST', { email });
    expect((await dismiss(to)).status).toBe(204);
    expect((await dismiss(to)).status).toBe(404);
    expect((await requests(boss)).some((r) => r.email === to)).toBe(false);
    expect((await members(ann, list)).pending).toEqual([]);
  });

  it("never lets a pending share's sign-up link into an invite-only server", async () => {
    const ann = await person(open);
    const list = await listOf(ann);
    const to = address();
    await invitePending(ann, list, to);
    await settle();
    const token = tokenIn(mailsTo(to)[0]!);
    expect((await new Client(closed).json('/api/auth/invitation', 'POST', { token })).status).toBe(
      404,
    );
    const res = await new Client(closed).json('/api/auth/password/signup', 'POST', {
      email: to,
      password: 'hunter22',
      invite: token,
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_invite' });
    // Still works where sign-up is open.
    expect((await new Client(open).json('/api/auth/invitation', 'POST', { token })).status).toBe(
      200,
    );
  });
});

describe('confirming the email', () => {
  it('stays unconfirmed with SMTP until the code; asking for codes is limited', async () => {
    const ann = await person(open, { confirmed: false, beforeCodes: true, key: false });
    const me = async () => (await (await ann.request('/api/me')).json()) as Me;
    expect((await me()).emailVerified).toBe(false);

    const ask = () => ann.json('/api/auth/email/code', 'POST', { purpose: 'confirm' });
    // 3 an hour per account and address, on top of the sign-up's code.
    for (let i = 0; i < 3; i++) expect((await ask()).status).toBe(204);
    expect((await ask()).status).toBe(429);
    await settle();
    expect(mailsTo(ann.email)).toHaveLength(3);
    // A new code replaces the one before.
    const last = mailedCodes.get(ann.email)!;
    const first = /^(\d{6}) /.exec(mailsTo(ann.email)[0]!.subject)![1]!;
    if (first !== last) {
      const old = await ann.json('/api/auth/email/confirm', 'POST', { code: first });
      expect(await old.json()).toEqual({ error: 'wrong_code' });
    }

    const ok = await ann.json('/api/auth/email/confirm', 'POST', { code: last });
    expect(ok.status).toBe(204);
    expect((await me()).emailVerified).toBe(true);
  });

  it("refuses a code that can't or needn't go out", async () => {
    const done = await person(open);
    const res = await done.json('/api/auth/email/code', 'POST', { purpose: 'confirm' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'already_verified' });
    const local = await person(noMail, { confirmed: false });
    const none = await local.json('/api/auth/email/code', 'POST', { purpose: 'confirm' });
    expect(none.status).toBe(404);
    expect(await none.json()).toEqual({ error: 'no_mail' });
  });
});

describe('invitations from an unconfirmed email (BePAS4kb)', () => {
  it('are refused until the email is confirmed; the own agents can still be added', async () => {
    // Anyone can sign up with someone else's address: an invitation shows it as the inviter's.
    const ann = await person(open, { confirmed: false, beforeCodes: true });
    const bob = await person(open);
    const list = await listOf(ann);
    await settle();
    const before = sent.length;
    const invite = () =>
      ann.json(`/api/spaces/${list}/shares`, 'POST', { to: bob.id, kind: 'invite', sealed });
    for (const res of [await invite(), await invitePending(ann, list, address())]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'email_unconfirmed' });
    }
    const listed = await members(ann, list);
    expect(listed.invited).toEqual([]);
    expect(listed.pending ?? []).toEqual([]);
    await settle();
    expect(sent.slice(before)).toEqual([]);

    // Ann's own agent shows nobody an address.
    const res = await ann.json('/api/agents', 'POST', { publicKey: publicKey() });
    expect(res.status).toBe(201);
    const agent = ((await res.json()) as { id: string }).id;
    expect(
      (await ann.json(`/api/spaces/${list}/shares`, 'POST', { to: agent, kind: 'invite', sealed }))
        .status,
    ).toBe(204);

    // Confirmed (with a code, in that account): invitations go out.
    expect((await confirmEmail(ann)).status).toBe(204);
    expect((await invite()).status).toBe(204);
    expect((await invitePending(ann, list, address())).status).toBe(200);
  });
});
