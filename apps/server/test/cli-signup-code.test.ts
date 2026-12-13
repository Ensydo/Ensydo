import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
// The CLI package depends on the server's types (the typed client), so no package dependency back.
import { run } from '../../cli/src/cli';
import { createApp } from '../src/app';
import { TEST_APP_URL, testConfig } from './env';
import { mailedCodes, noteCode, setupApp } from './helpers';

// `ensydo signup` on a server with email: the address's code first (nLGOWYoo), as the app asks
// for it. Without it the CLI couldn't sign up there at all ("Sign-up failed: code_required"), the
// Android device tests' accounts among them (j1GfkxSY).

const { sql } = setupApp();
const withMail = createApp({
  config: testConfig,
  sql,
  mail: async (to, subject) => noteCode(to, subject),
});
const homes: string[] = [];
afterAll(() => homes.forEach((h) => rmSync(h, { recursive: true, force: true })));

async function signup(email: string, code: () => Promise<string>, refuseCode = false) {
  const home = mkdtempSync(join(tmpdir(), 'ensydo-cli-'));
  homes.push(home);
  const err: string[] = [];
  const out: string[] = [];
  const status = await run(['signup', TEST_APP_URL, email], {
    home,
    fetch: (input, init) =>
      refuseCode && String(input).endsWith('/api/auth/signup/code')
        ? Promise.resolve(Response.json({ error: 'signup_disabled' }, { status: 403 }))
        : Promise.resolve(withMail.request(String(input), init)),
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    password: async () => 'correct horse battery',
    code,
  });
  return { status, out: out.join('\n'), err: err.join('\n') };
}

describe('cli signup on a server with email', () => {
  it('asks for the code mailed to the address and signs up with it', async () => {
    const email = `cs-${randomUUID()}@example.test`;
    // (Sending isn't awaited by the server)
    const r = await signup(email, () =>
      vi.waitFor(() => {
        const code = mailedCodes.get(email);
        if (!code) throw new Error('not mailed yet');
        return code;
      }),
    );
    expect(r.err).toContain(`A code went to ${email}.`);
    expect(r.out).toContain(`Logged in as ${email}`);
    expect(r.status).toBe(0);
  });

  it('stops with the server’s answer when no code can be sent', async () => {
    const email = `cs-${randomUUID()}@example.test`;
    const r = await signup(email, async () => 'never asked', true);
    expect(r.status).not.toBe(0);
    expect(r.err).toBe('ensydo: Sign-up failed: signup_disabled');
  });

  it('says so when the code is wrong', async () => {
    const email = `cs-${randomUUID()}@example.test`;
    // As a person would: after the mail came (the server stores the code after answering).
    const r = await signup(email, () =>
      vi.waitFor(() => {
        const code = mailedCodes.get(email);
        if (!code) throw new Error('not mailed yet');
        return code === '000000' ? '000001' : '000000';
      }),
    );
    expect(r.status).not.toBe(0);
    expect(r.err).toMatch(/Sign-up failed: (wrong|invalid)_code/);
  });
});
