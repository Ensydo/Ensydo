import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLIP_DEFAULTS, clipSettings, onOpen } from './extension';

describe('onOpen', () => {
  const page = { loggedIn: true, savable: true, known: false };

  it('offers the Save button by default (two clicks)', () => {
    expect(onOpen({ ...page, settings: CLIP_DEFAULTS })).toBe('button');
  });

  it('saves at once with one-click on', () => {
    expect(onOpen({ ...page, settings: { oneClick: true } })).toBe('save');
  });

  it('never saves a page twice', () => {
    for (const oneClick of [true, false])
      expect(onOpen({ ...page, known: true, settings: { oneClick } })).toBe('saved');
  });

  it('does nothing logged out or on a page that can’t be saved', () => {
    for (const oneClick of [true, false]) {
      expect(onOpen({ ...page, loggedIn: false, settings: { oneClick } })).toBe('nothing');
      expect(onOpen({ ...page, savable: false, settings: { oneClick } })).toBe('nothing');
    }
  });
});

describe('clipSettings', () => {
  afterEach(() => vi.unstubAllGlobals());

  const stored = (settings: unknown) =>
    vi.stubGlobal('chrome', {
      storage: { local: { get: async () => (settings ? { settings } : {}) } },
    });

  it('keeps the two-click popup for settings saved before one-click existed', async () => {
    stored({ due: 'tomorrow', list: 'l1', content: false });
    expect(await clipSettings()).toEqual({
      due: 'tomorrow',
      list: 'l1',
      content: false,
      oneClick: false,
    });
  });

  it('reads one-click back', async () => {
    stored({ ...CLIP_DEFAULTS, oneClick: true });
    expect((await clipSettings()).oneClick).toBe(true);
  });

  it('defaults without saved settings', async () => {
    stored(null);
    expect(await clipSettings()).toEqual(CLIP_DEFAULTS);
  });
});
