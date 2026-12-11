import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { recordFormats } from '../src/sync';
import { Client, setupApp } from './helpers';
import { openEmail } from '../src/data-key';

const { app, sql } = setupApp();

/** A record whose ciphertext starts with the format byte `format`. */
const rec = (space: string, id: string, format: number) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([format, 1, 2, 3]).toString('base64'),
});

async function user() {
  const c = new Client(app);
  await c.login(`user-${randomUUID()}`);
  const { id } = (await (await c.request('/api/me')).json()) as { id: string };
  const [row] = await sql<{ email_enc: Buffer }[]>`select email_enc from users where id = ${id}`;
  const email = openEmail(row!.email_enc)!;
  return { c, id, email };
}

describe('record formats', () => {
  it('refuses a push in an older record format', async () => {
    const { c } = await user();
    const list = randomUUID();
    const res = await c.json('/api/sync/push', 'POST', { records: [rec(list, list, 2)] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'old record format' });
  });

  it('counts records per format and owner for the admin', async () => {
    const { c, email } = await user();
    const list = randomUUID();
    const records = [rec(list, list, 3), rec(list, randomUUID(), 3)];
    await c.json('/api/sync/push', 'POST', { records });
    // Written before format 2 was dropped.
    await sql`update records set ciphertext = ${Buffer.from([2, 1, 2, 3])} where id = ${list}`;
    const mine = (await recordFormats(sql)).filter((r) => r.email === email);
    expect(mine).toEqual([
      { email, format: 2, records: 1 },
      { email, format: 3, records: 1 },
    ]);
  });
});
