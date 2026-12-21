/**
 * The account's own settings (black box): the profile space, reminder emails, the telemetry
 * switch and deleting the account (routes/me.ts).
 */
import type { AgentLoginResponse } from '@ensydo/kernel/protocol';
import { describe, expect, it } from 'vitest';
import { b64, Client, LOGIN_PASSWORD } from './client';
import { user } from './spaces';

describe('the profile space', () => {
  it('is made once per user, on first use', async () => {
    const ann = await user();
    const bob = await user();
    const first = await ann.request('/api/profile/space', { method: 'POST' });
    expect(first.status).toBe(200);
    const { id } = (await first.json()) as { id: string };
    expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/);
    const again = await ann.request('/api/profile/space', { method: 'POST' });
    expect(await again.json()).toEqual({ id });
    const other = await bob.request('/api/profile/space', { method: 'POST' });
    expect(((await other.json()) as { id: string }).id).not.toBe(id);
    expect((await new Client().request('/api/profile/space', { method: 'POST' })).status).toBe(401);
  });
});

describe('reminder emails', () => {
  it('turn on and off for a confirmed address, in the app’s language', async () => {
    const ann = await user();
    const on = await ann.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'de' });
    expect(on.status).toBe(204);
    expect((await ann.me()).reminderEmails).toEqual({ available: true, on: true });
    for (const body of [{ on: true, locale: 'fr' }, { on: true }, { on: 'yes', locale: 'en' }])
      expect((await ann.json('/api/me/reminder-emails', 'PUT', body)).status).toBe(400);
    const off = await ann.json('/api/me/reminder-emails', 'PUT', { on: false, locale: 'en' });
    expect(off.status).toBe(204);
    expect((await ann.me()).reminderEmails).toEqual({ available: true, on: false });
  });

  it('are unavailable without an address: an agent', async () => {
    const ann = await user();
    const res = await ann.json('/api/agents', 'POST', { publicKey: b64(32) });
    const { id } = (await res.json()) as { id: string };
    const code = b64(32);
    const sealed = { nonce: b64(24), ciphertext: b64(40) };
    await ann.json(`/api/agents/${id}/pairing`, 'POST', { auth: code, sealed });
    const login = await new Client().json('/api/auth/agent', 'POST', { auth: code });
    const agent = new Client();
    agent.bearer = ((await login.json()) as AgentLoginResponse).token;
    expect((await agent.me()).reminderEmails).toEqual({ available: false, on: false });
    const refused = await agent.json('/api/me/reminder-emails', 'PUT', { on: true, locale: 'en' });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: 'unavailable' });
    // Off is always fine.
    expect(
      (await agent.json('/api/me/reminder-emails', 'PUT', { on: false, locale: 'en' })).status,
    ).toBe(204);
  });
});

describe('the telemetry switch', () => {
  it('takes on or off', async () => {
    const ann = await user();
    expect((await ann.json('/api/me/telemetry', 'PUT', { on: true })).status).toBe(204);
    expect((await ann.json('/api/me/telemetry', 'PUT', { on: false })).status).toBe(204);
    expect((await ann.json('/api/me/telemetry', 'PUT', { on: 1 })).status).toBe(400);
    expect((await new Client().json('/api/me/telemetry', 'PUT', { on: true })).status).toBe(401);
  });
});

describe('deleting the account', () => {
  it('takes the password, then the account and its sessions go', async () => {
    const ann = await user();
    const { email } = ann;
    for (const body of [{}, { password: '' }, { password: 'not it' }])
      expect(await (await ann.json('/api/me/delete', 'POST', body)).json()).toEqual({
        error: 'invalid_credentials',
      });
    for (const body of [{ password: null }, { lists: [{ list: ann.id }] }])
      expect((await ann.json('/api/me/delete', 'POST', body)).status).toBe(400);
    const done = await ann.json('/api/me/delete', 'POST', { password: LOGIN_PASSWORD });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ handedOver: {}, deletedLists: [] });
    expect((await ann.request('/api/me')).status).toBe(401);
    const again = await new Client().json('/api/auth/password/login', 'POST', {
      email,
      password: LOGIN_PASSWORD,
    });
    expect(again.status).toBe(401);
  });

  it('is for people signed in themselves', async () => {
    expect((await new Client().json('/api/me/delete', 'POST', {})).status).toBe(401);
  });
});
