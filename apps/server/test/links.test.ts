import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { sweepHandshakes } from '../src/handshakes';
import { testConfig } from './env';
import { Client, setupApp } from './helpers';

const { app, sql } = setupApp();

/** A new device's one-time X-Wing key, base64url (1216 bytes): the server only relays it. */
const key = 'k'.repeat(1622);

describe('device links', () => {
  it('relays a sealed key once, between devices of the same user only', async () => {
    const name = `link-${Date.now()}`;
    const fresh = new Client(app);
    await fresh.login(name);
    // The unlocked device reaches another server instance.
    const unlocked = new Client(createApp({ config: testConfig, sql }));
    await unlocked.login(name);
    const stranger = new Client(app);
    await stranger.login(`${name}-other`);

    // The new device posts its key; the QR code carries only its hash.
    expect((await fresh.json('/api/links', 'POST', {})).status).toBe(400);
    expect((await fresh.json('/api/links', 'POST', { publicKey: 'k'.repeat(43) })).status).toBe(
      400,
    );
    const created = await fresh.json('/api/links', 'POST', { publicKey: key });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(await (await fresh.request(`/api/links/${id}`)).json()).toEqual({ sealed: null });
    // The unlocked device fetches the key to check it against the hash and seal to it.
    expect(await (await unlocked.request(`/api/links/${id}/key`)).json()).toEqual({
      publicKey: key,
    });

    // Someone else's link looks like no link at all.
    expect((await stranger.json(`/api/links/${id}`, 'PUT', { sealed: 'AAAA' })).status).toBe(404);
    expect((await stranger.request(`/api/links/${id}`)).status).toBe(404);
    expect((await stranger.request(`/api/links/${id}/key`)).status).toBe(404);

    expect((await unlocked.json(`/api/links/${id}`, 'PUT', { sealed: 'c2VhbGVk' })).status).toBe(
      204,
    );
    expect((await unlocked.json(`/api/links/${id}`, 'PUT', { sealed: 'AAAA' })).status).toBe(409);
    // Answered: the key is no longer handed out.
    expect((await unlocked.request(`/api/links/${id}/key`)).status).toBe(404);
    expect(await (await fresh.request(`/api/links/${id}`)).json()).toEqual({
      sealed: 'c2VhbGVk',
      identity: null,
    });
    expect((await fresh.request(`/api/links/${id}`)).status).toBe(404);
  });

  it('an expired link goes with its sealed key within the hour, also when nobody links again (dpTOg0QI)', async () => {
    const c = new Client(app);
    await c.login(`link-sweep-${Date.now()}`);
    const open = async () => {
      const { id } = (await (await c.json('/api/links', 'POST', { publicKey: key })).json()) as {
        id: string;
      };
      expect((await c.json(`/api/links/${id}`, 'PUT', { sealed: 'c2VhbGVk' })).status).toBe(204);
      return id;
    };
    const [expired, live] = [await open(), await open()];
    await sql`update handshakes set expires_at = now() - interval '1 second'
      where kind = 'link' and id = ${expired}`;
    await sweepHandshakes(sql);
    const left = await sql<{ id: string }[]>`
      select id from handshakes where kind = 'link' and id in ${sql([expired, live])}`;
    expect(left.map((r) => r.id)).toEqual([live]);
  });

  it('needs a login and limits open links', async () => {
    expect((await new Client(app).json('/api/links', 'POST', { publicKey: key })).status).toBe(401);
    const c = new Client(app);
    await c.login(`link-many-${Date.now()}`);
    for (let i = 0; i < 5; i++)
      expect((await c.json('/api/links', 'POST', { publicKey: key })).status).toBe(201);
    expect((await c.json('/api/links', 'POST', { publicKey: key })).status).toBe(429);
  });
});
