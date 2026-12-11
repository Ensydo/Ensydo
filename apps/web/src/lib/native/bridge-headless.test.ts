import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The background page's bridge (BackgroundRunner.Bridge, `window.EnsydoNative`). When native code
 * ends a run (the 90 s timeout, WorkManager stopping the worker) it destroys the WebView, and the
 * Java bridge object stays on the page without any of its methods while the script still runs
 * (68RwrRTy, 0.663.0: `s.displayed is not a function` right after setSnapshot worked, then
 * `s?.finish is not a function`).
 */

/** BackgroundRunner.Bridge as an APK from an older version has it (no wake, no vault). */
const oldApk = (calls: string[]) => ({
  setSnapshot: (json: string) => calls.push(`snapshot ${json}`),
  queue: () => '[]',
  ack: (qids: string) => calls.push(`ack ${qids}`),
  displayed: () => '["a",{"id":"b","fireAt":5}]',
  retract: (ids: string) => calls.push(`retract ${ids}`),
  loggedOut: () => calls.push('loggedOut'),
  finish: (result: string) => calls.push(`finish ${result}`),
});

const load = async (bridge: object) => {
  vi.resetModules();
  // platform.ts reads it at import: the background page.
  vi.stubGlobal('EnsydoNative', bridge);
  return import('./bridge');
};

afterEach(() => vi.unstubAllGlobals());

describe('the background bridge', () => {
  it('calls the native side while it is there', async () => {
    const calls: string[] = [];
    const { native } = await load(oldApk(calls));
    await native.setSnapshot({ v: 1 });
    expect(await native.queue()).toEqual([]);
    expect(await native.displayed()).toEqual([{ id: 'a' }, { id: 'b', fireAt: 5 }]);
    await native.retract(['a']);
    // What an older APK doesn't have
    expect(await native.wake({ vapidKey: 'k', fcmProject: null })).toBeNull();
    expect(await native.vaultSeal('secret')).toBeNull();
    native.finish('ok');
    expect(calls).toEqual(['snapshot {"v":1}', 'retract ["a"]', 'finish ok']);
  });

  it('ends the run, without storing anything, once the WebView went away mid-run', async () => {
    const calls: string[] = [];
    const bridge: Record<string, unknown> = {
      ...oldApk(calls),
      vaultSeal: (plain: string) => `ks1:${plain}`,
      vaultOpen: (sealed: string) => JSON.stringify({ plain: sealed.slice(4) }),
    };
    const { native, BridgeGone } = await load(bridge);
    await native.setSnapshot({ v: 1 });
    // BackgroundRunner destroys the WebView: the methods go, the object stays.
    for (const key of Object.keys(bridge)) delete bridge[key];

    await expect(native.displayed()).rejects.toBeInstanceOf(BridgeGone);
    await expect(native.queue()).rejects.toBeInstanceOf(BridgeGone);
    await expect(native.ack(['q'])).rejects.toBeInstanceOf(BridgeGone);
    await expect(native.retract(['a'])).rejects.toBeInstanceOf(BridgeGone);
    // Not "no vault here" (null): vault.ts would store the key unwrapped then.
    await expect(native.vaultSeal('secret')).rejects.toBeInstanceOf(BridgeGone);
    await expect(native.vaultOpen('ks1:secret')).rejects.toBeInstanceOf(BridgeGone);
    expect(() => native.signedOut(true)).toThrow(BridgeGone);
    // Native code stopped waiting already: nothing to tell it.
    expect(() => native.finish('bridge gone')).not.toThrow();
    expect(calls).toEqual(['snapshot {"v":1}']);
  });
});
