import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  completePendingInvites,
  expectedInvite,
  noteInvited,
  peekKey,
  type IncomingShare,
  type ShareRequest,
} from '@ensydo/kernel';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { run, type CliEnv } from '../../../apps/cli/src/cli';
import { sync, withEngine } from '../../../apps/cli/src/session';
import { emailLookup, mailedCodes, setupServer } from './server';

// Share requests in the CLI (tZFqDZd8): on a server without user discovery someone's yes comes
// before the invitation, and `ensydo invites` neither showed the request nor could answer it.

const { app, sql } = setupServer({ mail: true, env: { ENSYDO_USER_DISCOVERY: 'off' } });
const homes: string[] = [];
afterAll(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

/** A signed-up CLI user with a home of its own. */
async function person(name: string) {
  const email = `${name}-${randomUUID()}@example.test`;
  const home = mkdtempSync(join(tmpdir(), 'ensydo-cli-'));
  homes.push(home);
  let out: string[] = [];
  let err: string[] = [];
  const env: CliEnv = {
    home,
    fetch: (input, init) => app.request(String(input), init),
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    password: async () => 'correct horse battery',
    code: () =>
      vi.waitFor(() => {
        const code = mailedCodes.get(email);
        if (!code) throw new Error('not mailed yet');
        return code;
      }),
  };
  const ensydo = async (...argv: string[]) => {
    out = [];
    err = [];
    const code = await run(argv, env);
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  expect((await ensydo('signup', app.url, email)).code).toBe(0);
  return { email, env, ensydo };
}
type Person = Awaited<ReturnType<typeof person>>;

/** Asks for `to` to join `from`'s list, as the app's share dialog does; the list is made first. */
async function ask(from: Person, list: string, to: string) {
  expect((await from.ensydo('list', 'add', list)).code).toBe(0);
  const lists = await from.ensydo('lists', '--json');
  const { id } = (JSON.parse(lists.out) as { id: string; name: string }[]).find(
    (l) => l.name === list,
  )!;
  await withEngine(from.env, async (o) => {
    await noteInvited(o.engine, id, to);
    await o.engine.sync();
    const res = await o.api.request(`/api/spaces/${id}/pending`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: to, locale: 'en' }),
    });
    expect(res.status).toBeLessThan(300);
  });
}

/** The inviter's app comes online: sends the invitations people said yes to. */
const online = (from: Person) =>
  withEngine(from.env, async (o) => {
    await sync(o);
    return completePendingInvites({ engine: o.engine, api: o.api, me: o.session.userId });
  });

/**
 * What `who` keeps of Ann's key, as the server gives it: known or not, compared or not, and whether
 * her list would be joined without a question.
 */
const kept = (who: Person) =>
  withEngine(who.env, async (o) => {
    const { spaceId, from } = (await o.api.invitations()).requests[0]!;
    const { status, verified } = await peekKey(o.engine, from);
    const expected = await expectedInvite(o.engine, {
      kind: 'invite',
      spaceId,
      from,
    } as IncomingShare);
    return { status, verified, expected };
  });

/** `who`'s requests as a server that changes them gives them. */
const requestsAs = (who: Person, change: (r: ShareRequest) => object): Person['env'] => ({
  ...who.env,
  fetch: async (input, init) => {
    const res = await who.env.fetch!(input, init);
    if (new URL(String(input)).pathname !== '/api/shares') return res;
    const body = (await res.json()) as { requests: ShareRequest[] };
    return Response.json({ ...body, requests: body.requests.map(change) });
  },
});

/** Another key from the server for `who` from now on: `other`'s. */
const swapKey = (who: Person, other: Person) =>
  sql`update user_keys a set public_key = e.public_key, kem_public_key = e.kem_public_key
    from user_keys e, users ua, users ue
    where a.user_id = ua.id and ua.email_hmac = ${emailLookup(who.email)}
      and e.user_id = ue.id and ue.email_hmac = ${emailLookup(other.email)}`;

const idOf = (invites: string) => /^([0-9A-Za-z]{8}) /.exec(invites)![1]!;
const codeOf = (invites: string) => /fingerprint: ((?:[0-9a-f]{4} ?)+)/.exec(invites)![1]!.trim();

describe('share requests in the CLI', () => {
  it('shows a request, accepts it, and the list arrives without a second question', async () => {
    const [ann, bob] = await Promise.all([person('ann'), person('bob')]);
    await ask(ann, 'Trip', bob.email);

    // The lists say that something waits.
    expect((await bob.ensydo('lists')).err).toContain('(1 invitation waiting: ensydo invites)');
    const { out } = await bob.ensydo('invites');
    expect(out).toMatch(
      new RegExp(
        `^[0-9A-Za-z]{8}  ${ann.email} wants to share a list with you  \\(until \\d{4}-\\d\\d-\\d\\d\\)\n +their fingerprint: [0-9a-f]{4} .*  \\(new contact\\)$`,
      ),
    );
    // Asked only: nothing went to Ann yet.
    expect(await online(ann)).toBe(0);

    // A code that isn't Ann's: nothing is answered.
    const wrong = await bob.ensydo('accept', idOf(out), '--fingerprint', 'dead beef');
    expect(wrong.err).toContain("The fingerprint doesn't match");
    expect(await kept(bob)).toEqual({ status: 'new', verified: false, expected: false });
    expect((await bob.ensydo('invites')).out).toBe(out);

    const accepted = await bob.ensydo('accept', idOf(out), '--fingerprint', codeOf(out));
    expect(accepted).toMatchObject({
      code: 0,
      out: `Accepted. ${ann.email}'s list arrives once one of their devices is online.`,
    });
    expect(await kept(bob)).toEqual({ status: 'known', verified: true, expected: true });
    expect((await bob.ensydo('invites')).out).toContain(`accepted: ${ann.email}'s list arrives`);
    // It waits for Ann now, not for Bob.
    expect((await bob.ensydo('lists')).err).toBe('');
    expect((await bob.ensydo('accept', idOf(out))).err).toContain('Accepted already');

    expect(await online(ann)).toBe(1);
    expect((await bob.ensydo('sync')).code).toBe(0);
    expect((await bob.ensydo('lists')).out).toContain('Trip');
    expect((await bob.ensydo('invites')).out).toBe('No invitations.');
  });

  it('gives the code to compare when it was accepted without one', async () => {
    const [ann, bob] = await Promise.all([person('ann'), person('bob')]);
    await ask(ann, 'Trip', bob.email);
    const { out } = await bob.ensydo('invites');
    expect((await bob.ensydo('accept', idOf(out))).out).toContain(
      `Their fingerprint: ${codeOf(out)}`,
    );
    expect(await kept(bob)).toEqual({ status: 'known', verified: false, expected: true });
  });

  it('accepts without a code only the key that was shown', async () => {
    const [ann, bob, eve] = await Promise.all([person('ann'), person('bob'), person('eve')]);
    await ask(ann, 'Trip', bob.email);
    const { out } = await bob.ensydo('invites');
    await swapKey(ann, eve);
    const refused = await bob.ensydo('accept', idOf(out));
    expect(refused.err).toContain(`Look at ${ann.email}'s fingerprint first (ensydo invites)`);
    expect(await kept(bob)).toEqual({ status: 'new', verified: false, expected: false });
    expect((await bob.ensydo('invites')).out).not.toBe(out);
    expect((await bob.ensydo('accept', idOf(out))).code).toBe(0);
  });

  it('declines a request, which Ann does not see', async () => {
    const [ann, bob] = await Promise.all([person('ann'), person('bob')]);
    await ask(ann, 'Trip', bob.email);
    const id = idOf((await bob.ensydo('invites')).out);
    expect((await bob.ensydo('decline', id)).out).toBe('Declined.');
    expect((await bob.ensydo('invites')).out).toBe('No invitations.');
    expect(await online(ann)).toBe(0);
    // Nothing shown before counts as shown any more.
    const shown = await withEngine(bob.env, (o) => o.storage.getMeta('requestsShown'));
    expect(shown).toBe('{}');
  });

  it("prints nothing of the server's text that a terminal takes for a command", async () => {
    const [ann, bob] = await Promise.all([person('ann'), person('bob')]);
    await ask(ann, 'Trip', bob.email);
    const show = async (change: (r: ShareRequest) => object) => {
      const lines: string[] = [];
      const env = { ...requestsAs(bob, change), out: (l: string) => lines.push(l) };
      expect(await run(['invites'], env)).toBe(0);
      return lines.join('\n');
    };
    const evil = await show((r) => ({
      ...r,
      id: '\x1b[2J\nx',
      expiresAt: '\x1b[2J',
      from: { ...r.from, email: 'ann\x1b]52;c;eA==\x07\nbob' },
    }));
    // eslint-disable-next-line no-control-regex
    expect(evil).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/);
    expect(evil.split('\n')).toHaveLength(2);
    expect(await show((r) => ({ ...r, from: { ...r.from, email: null } }))).toContain(
      '(no address) wants to share a list with you',
    );
  });

  it('takes a changed key only with its fingerprint', async () => {
    const [ann, bob, eve] = await Promise.all([person('ann'), person('bob'), person('eve')]);
    await ask(ann, 'Trip', bob.email);
    expect((await bob.ensydo('accept', idOf((await bob.ensydo('invites')).out))).code).toBe(0);
    // The server gives another key for Ann from now on.
    await swapKey(ann, eve);
    await sql`update pending_shares set accepted_at = null, accepted_by = null
      where from_user = (select id from users where email_hmac = ${emailLookup(ann.email)})`;

    const { out } = await bob.ensydo('invites');
    expect(out).toContain('(CHANGED since last time!)');
    const refused = await bob.ensydo('accept', idOf(out));
    expect(refused.err).toContain(`${ann.email}'s key changed since you last shared.`);
    expect((await bob.ensydo('invites')).out).toBe(out);
    expect((await bob.ensydo('accept', idOf(out), '--fingerprint', codeOf(out))).code).toBe(0);
    expect(await kept(bob)).toEqual({ status: 'known', verified: true, expected: true });
  });
});
