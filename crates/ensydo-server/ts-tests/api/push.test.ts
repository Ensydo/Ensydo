/**
 * Web Push and wake subscriptions, and the upcoming reminders the clients upload (black box,
 * routes/push.ts).
 */
import { randomBytes } from 'node:crypto';
import { MIN_SYNC_PROTOCOL, SYNC_PROTOCOL } from '@ensydo/kernel/protocol';
import { describe, expect, it } from 'vitest';
import { Client, TAKEN_PROTOCOLS } from './client';
import { user } from './spaces';

const keys = () => ({
  p256dh: randomBytes(65).toString('base64url'),
  auth: randomBytes(16).toString('base64url'),
});
const subscription = () => ({
  endpoint: `https://push.example.test/${randomBytes(8).toString('hex')}`,
  keys: keys(),
});
const tok = () => randomBytes(16).toString('hex');
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

describe('Web Push', () => {
  it('serves one VAPID public key, an uncompressed P-256 point', async () => {
    const ann = await user();
    const a = (await (await ann.request('/api/push/key')).json()) as { key: string };
    const b = (await (await (await user()).request('/api/push/key')).json()) as { key: string };
    expect(a.key).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(Buffer.from(a.key, 'base64url')[0]).toBe(4);
    expect(b).toEqual(a);
    expect((await new Client().request('/api/push/key')).status).toBe(401);
  });

  it('keeps one subscription per device', async () => {
    const ann = await user();
    const subscribed = async () => (await ann.request('/api/push/subscription')).json();
    expect(await subscribed()).toEqual({ subscribed: false });
    expect((await ann.json('/api/push/subscription', 'PUT', subscription())).status).toBe(204);
    expect(await subscribed()).toEqual({ subscribed: true });
    expect((await ann.request('/api/push/subscription', { method: 'DELETE' })).status).toBe(204);
    expect(await subscribed()).toEqual({ subscribed: false });
  });

  it('refuses malformed subscriptions and endpoints in the server’s own network', async () => {
    const ann = await user();
    for (const body of [
      { ...subscription(), endpoint: 'http://insecure.example/x' },
      { ...subscription(), endpoint: 'HTTPS://push.example.test/x' },
      { ...subscription(), endpoint: `https://push.example.test/${'x'.repeat(2048)}` },
      { endpoint: 'https://push.example.test/x' },
      { ...subscription(), keys: [keys().p256dh, keys().auth] },
      { ...subscription(), keys: { ...keys(), auth: 'a'.repeat(101) } },
      [subscription().endpoint, keys()],
    ])
      expect((await ann.json('/api/push/subscription', 'PUT', body)).status).toBe(400);
    for (const endpoint of [
      'https://10.0.0.1/x',
      'https://172.16.0.1:8443/x',
      'https://[::1]/x',
      'https://[::ffff:127.0.0.1]/x',
    ]) {
      const res = await ann.json('/api/push/subscription', 'PUT', { ...subscription(), endpoint });
      expect([res.status, await res.json()]).toEqual([400, { error: 'blocked' }]);
    }
  });
});

describe('waking the Android app', () => {
  it('says what the server wakes with, and keeps this device’s transport', async () => {
    const ann = await user();
    const info = async () =>
      (await (await ann.request('/api/push/wake')).json()) as {
        vapidKey: string;
        fcmProject: string | null;
        transport: string | null;
      };
    const { key } = (await (await ann.request('/api/push/key')).json()) as { key: string };
    const before = await info();
    expect(before).toEqual({ vapidKey: key, fcmProject: before.fcmProject, transport: null });
    const up = { transport: 'unifiedpush', ...subscription() };
    expect((await ann.json('/api/push/wake', 'PUT', up)).status).toBe(204);
    expect((await info()).transport).toBe('unifiedpush');

    const fcm = await ann.json('/api/push/wake', 'PUT', { transport: 'fcm', token: 'abc' });
    if (before.fcmProject) expect(fcm.status).toBe(204);
    else expect([fcm.status, await fcm.json()]).toEqual([400, { error: 'no fcm' }]);

    expect((await ann.request('/api/push/wake', { method: 'DELETE' })).status).toBe(204);
    expect((await info()).transport).toBeNull();
  });

  it('refuses malformed wake subscriptions', async () => {
    const ann = await user();
    for (const body of [
      { transport: 'apns', token: 'abc' },
      { transport: 'fcm', token: '' },
      { transport: 'fcm' },
      { transport: 'unifiedpush', endpoint: 'https://push.example.test/x' },
      { ...subscription() },
    ])
      expect((await ann.json('/api/push/wake', 'PUT', body)).status).toBe(400);
    const local = { transport: 'unifiedpush', ...subscription(), endpoint: 'https://127.0.0.1/up' };
    const res = await ann.json('/api/push/wake', 'PUT', local);
    expect([res.status, await res.json()]).toEqual([400, { error: 'blocked' }]);
  });
});

describe('upcoming reminders', () => {
  const put = (c: Client, body: unknown) => c.json('/api/reminders', 'PUT', body);
  const listed = async (c: Client) =>
    ((await (await c.request('/api/reminders')).json()) as { reminders: unknown[] }).reminders;

  it('are replaced as a whole, in fire time order', async () => {
    const ann = await user();
    const [a, b, c] = [tok(), tok(), tok()];
    const soon = at(30);
    const later = at(90);
    expect(
      (
        await put(ann, {
          protocol: SYNC_PROTOCOL,
          reminders: [
            { token: b, fire_at: later },
            { token: a, fire_at: soon },
          ],
        })
      ).status,
    ).toBe(204);
    expect(await listed(ann)).toEqual([
      { token: a, fire_at: soon },
      { token: b, fire_at: later },
    ]);
    // Fire times come back in UTC with milliseconds, whatever offset they went up with.
    const offset = '2099-01-01T10:00:00+02:00';
    const moved = await put(ann, {
      protocol: SYNC_PROTOCOL,
      reminders: [{ token: c, fire_at: offset }],
    });
    expect(moved.status).toBe(204);
    expect(await listed(ann)).toEqual([{ token: c, fire_at: '2099-01-01T08:00:00.000Z' }]);
    expect(await listed(await user())).toEqual([]);
  });

  it('keep calendar events apart: only an upload with events replaces them (Rv6Ratd8)', async () => {
    const ann = await user();
    const task = { token: tok(), fire_at: at(30) };
    const event = { token: tok(), fire_at: at(60) };
    const ok = async (body: unknown) => expect((await put(ann, body)).status).toBe(204);
    await ok({ protocol: SYNC_PROTOCOL, reminders: [task], events: [event] });
    expect(await listed(ann)).toEqual([task, event]);
    await ok({ protocol: SYNC_PROTOCOL, reminders: [] });
    expect(await listed(ann)).toEqual([event]);
    await ok({ protocol: SYNC_PROTOCOL, reminders: [task], events: [] });
    expect(await listed(ann)).toEqual([task]);
  });

  it('are refused from an app on an older protocol', async () => {
    const ann = await user();
    const r = { token: tok(), fire_at: at(30) };
    for (const protocol of [undefined, MIN_SYNC_PROTOCOL - 1]) {
      const res = await put(ann, { reminders: [r], protocol });
      expect([res.status, await res.json()]).toEqual([426, { error: 'update' }]);
    }
    expect(await listed(ann)).toEqual([]);
    for (const protocol of TAKEN_PROTOCOLS) {
      const next = { token: tok(), fire_at: at(30) };
      expect((await put(ann, { reminders: [next], protocol })).status).toBe(204);
      expect(await listed(ann)).toEqual([next]);
    }
  });

  it('refuse malformed uploads', async () => {
    const ann = await user();
    const ok = { token: tok(), fire_at: at(30) };
    for (const body of [
      { protocol: SYNC_PROTOCOL, reminders: [{ token: tok(), fire_at: 'tomorrow' }] },
      { protocol: SYNC_PROTOCOL, reminders: [{ token: tok().toUpperCase(), fire_at: at(30) }] },
      { protocol: SYNC_PROTOCOL, reminders: [{ ...ok, fire_at: '2099-01-01T10:00:00' }] },
      { protocol: SYNC_PROTOCOL, reminders: [[ok.token, ok.fire_at]] },
      { protocol: SYNC_PROTOCOL, reminders: [ok], events: null },
      { protocol: SYNC_PROTOCOL + 0.5, reminders: [ok] },
      { protocol: String(SYNC_PROTOCOL), reminders: [ok] },
      { protocol: SYNC_PROTOCOL },
      { protocol: SYNC_PROTOCOL, reminders: Array.from({ length: 2001 }, () => ok) },
    ])
      expect((await put(ann, body)).status).toBe(400);
    expect(await listed(ann)).toEqual([]);
  });
});
