import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The explanation before speaking is asked again when the speech goes elsewhere than it said. */
let phone = { available: true, onDevice: true, service: null as string | null };
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({ info: () => Promise.resolve(phone) }),
}));
vi.mock('./native/platform', () => ({ isNative: true }));
vi.mock('./i18n', () => ({ intlLocale: () => 'en-US' }));

const start = async () => {
  vi.resetModules();
  const { lookForVoice, voice } = await import('./voice.svelte.js');
  await lookForVoice();
  return voice;
};

describe('where speech goes, as explained', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    });
    phone = { available: true, onDevice: true, service: null };
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is asked once while it stays the same', async () => {
    const voice = await start();
    expect(voice.explained).toBe(false);
    voice.markExplained();
    expect(voice.explained).toBe(true);
    expect((await start()).explained).toBe(true);
  });

  it('is asked again once the device no longer does it itself', async () => {
    (await start()).markExplained();
    phone = { available: true, onDevice: false, service: 'Speech Services' };
    expect((await start()).explained).toBe(false);
  });

  it('is asked again where an older version kept only that it was seen', async () => {
    localStorage.setItem('ensydo:voice-explained', '1');
    expect((await start()).explained).toBe(false);
  });
});
