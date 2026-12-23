import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The server the app is on, and what it names as its passkeys' domain */
const server = vi.hoisted(() => ({ url: '', rpId: '' }));
/** The plugin's requests, each closed by the user */
const asked = vi.hoisted(() => ({ times: 0 }));
const get = vi.hoisted(() => () => {
  asked.times++;
  return Promise.reject(Object.assign(new Error('closed'), { code: 'cancelled' }));
});
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ get, create: get }) }));
vi.mock('./native/platform', () => ({
  isNative: true,
  isBundled: true,
  isBackground: false,
  serverUrl: () => server.url,
  apiFetch: async () =>
    Response.json({
      flow: 'f',
      options: { challenge: 'AAAA', rpId: server.rpId, rp: { id: server.rpId } },
    }),
}));

import { addPasskey, PasskeyCancelled, PasskeyFailed, signInWithPasskey } from './passkeys';

describe("the Android app's passkeys", () => {
  beforeEach(() => {
    asked.times = 0;
  });

  it.each([
    ['https://app.ensydo.com', 'app.ensydo.com'],
    ['https://tasks.home.example', 'tasks.home.example'],
    ['https://tasks.home.example:8443', 'home.example'],
  ])("on %s are asked for the server's own domain or one above it: %s", async (url, rpId) => {
    Object.assign(server, { url, rpId });
    await expect(signInWithPasskey('modal')).rejects.toBeInstanceOf(PasskeyCancelled);
    await expect(addPasskey(new Uint8Array(32))).rejects.toBeInstanceOf(PasskeyCancelled);
    expect(asked.times).toBe(2);
  });

  it.each([
    ['https://tasks.home.example', 'tasks.other.example'],
    ['https://tasks.home.example', 'me.example'],
    ['https://tasks.home.example', 'a.tasks.home.example'],
    ['https://tasks.home.example', ''],
    ['https://tasks.home.example', undefined],
    ['https://tasks.home.example.other.example', 'tasks.home.example'],
  ])('on %s are never asked for another domain: %s', async (url, rpId) => {
    Object.assign(server, { url, rpId });
    await expect(signInWithPasskey('modal')).rejects.toBeInstanceOf(PasskeyFailed);
    await expect(signInWithPasskey('immediate')).rejects.toBeInstanceOf(PasskeyCancelled);
    await expect(addPasskey(new Uint8Array(32))).rejects.toBeInstanceOf(PasskeyFailed);
    expect(asked.times).toBe(0);
  });
});
