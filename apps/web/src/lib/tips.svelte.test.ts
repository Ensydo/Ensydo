import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The synced settings tips read (app.synced) */
const synced = vi.hoisted(() => ({
  tips: { current: true },
  tipsSeen: { current: {} as Record<string, string> },
  swipeRight: { current: 'complete' },
  swipeLeft: { current: 'none' },
}));
vi.mock('./app.svelte', () => ({ app: { synced } }));
// Messages as their keys and values (the real ones take seconds to load, once per fresh `tips`).
vi.mock('./i18n', () => ({
  m: new Proxy(
    {},
    {
      get: (_, key) => (values?: object) => `${String(key)}${values ? JSON.stringify(values) : ''}`,
    },
  ),
}));

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
// No button on screen for a Help card's Try it.
vi.stubGlobal('document', { documentElement: {}, querySelectorAll: () => [] });

/** A fresh `tips`, as on a new start of the app */
async function load() {
  vi.resetModules();
  return (await import('./tips.svelte')).tips;
}
const anchor = {} as HTMLElement;

beforeEach(() => {
  store.clear();
  synced.tips.current = true;
  synced.tipsSeen.current = {};
});

describe('tips', () => {
  it('is due once the slow way was used often enough', async () => {
    const tips = await load();
    tips.start();
    tips.slow('add-key');
    tips.slow('add-key');
    tips.slow('add-key');
    expect(tips.due).toEqual([]);
    tips.slow('add-key');
    expect(tips.due).toEqual(['add-key']);
    // Counted no further while due.
    tips.slow('add-key');
    expect(JSON.parse(store.get('ensydo:tip-counts')!)).toEqual({ 'add-key': 4 });
  });

  it('stays due on the next start, unless it was seen', async () => {
    store.set('ensydo:tip-counts', JSON.stringify({ 'pick-several': 2, 'add-drag': 1 }));
    const tips = await load();
    tips.start();
    tips.start();
    expect(tips.due).toEqual(['pick-several']);
    expect(store.get('ensydo:tip-starts')).toBe('1');
    synced.tipsSeen.current = { 'pick-several': '2026-10-01' };
    const next = await load();
    next.start();
    expect(next.due).toEqual([]);
  });

  it('never shows once the fast way was used, on every device', async () => {
    const tips = await load();
    tips.start();
    tips.learned('pick-several');
    expect(tips.seen('pick-several')).toBe(true);
    expect(synced.tipsSeen.current['pick-several']).toBeTruthy();
    tips.slow('pick-several');
    tips.slow('pick-several');
    expect(tips.due).toEqual([]);
    // Learned again: the date stays.
    const at = synced.tipsSeen.current['pick-several'];
    tips.learned('pick-several');
    expect(synced.tipsSeen.current['pick-several']).toBe(at);
  });

  it('shows not in the first start, and at most one a day', async () => {
    let tips = await load();
    tips.start();
    expect(tips.allowed).toBe(false);
    tips = await load();
    tips.start();
    expect(tips.allowed).toBe(true);
    tips.show('add-key', anchor);
    expect(tips.allowed).toBe(false);
    store.set('ensydo:tip-last', String(Date.now() - 21 * 60 * 60 * 1000));
    expect(tips.allowed).toBe(true);
    tips.on = false;
    expect(tips.allowed).toBe(false);
    expect(tips.current).toBeNull();
  });

  it('Got it: seen, and gone', async () => {
    const tips = await load();
    tips.start();
    for (let i = 0; i < 2; i++) tips.slow('pick-several');
    tips.show('pick-several', anchor);
    expect(tips.due).toEqual([]);
    expect(tips.current?.id).toBe('pick-several');
    expect(tips.current?.anchor).toBe(anchor);
    tips.ok();
    expect(tips.current).toBeNull();
    expect(tips.seen('pick-several')).toBe(true);
    tips.ok();
  });

  it('put away otherwise, it comes back a few times before it counts as seen', async () => {
    const tips = await load();
    tips.start();
    for (let i = 0; i < 3; i++) {
      tips.show('add-drag', anchor);
      tips.hide();
      expect(tips.current).toBeNull();
      expect(tips.seen('add-drag')).toBe(i === 2);
    }
    tips.hide();
  });

  it('a Help card’s Try it points at the button, learns its tip, and isn’t snoozed', async () => {
    const tips = await load();
    tips.start();
    tips.point({ id: 'card', anchor: '[data-x]', text: () => 'Try', tip: 'add-key' });
    expect(tips.current).toMatchObject({ id: 'card', anchor: null, tried: true });
    expect(tips.seen('add-key')).toBe(true);
    tips.hide();
    expect(store.get('ensydo:tip-snoozes')).toBeUndefined();
  });

  it('takes over the When menu’s old start-date hint', async () => {
    store.set('ensydo:start-hint-seen', 'true');
    const tips = await load();
    tips.start();
    expect(tips.seen('start-date')).toBe(true);
    expect(store.has('ensydo:start-hint-seen')).toBe(false);
  });

  it('Reset tips: everything can show again', async () => {
    const tips = await load();
    tips.start();
    tips.learned('add-key');
    tips.on = false;
    tips.reset();
    expect(tips.on).toBe(true);
    expect(tips.seen('add-key')).toBe(false);
    expect(JSON.parse(store.get('ensydo:tip-counts')!)).toEqual({});
  });

  it('the swipe tip says what swiping does each way', async () => {
    const { TIPS } = await import('./tips.svelte');
    expect(TIPS.swipe.text()).toBe('tip_swipe{"right":"mark_done","left":"–"}');
  });

  describe('explain (the first checklist or subtask, Qa09AQO3)', () => {
    const fresh = () => false;
    const say = () => 'what it is';

    it('shows at once, even on the first start and right after another tip', async () => {
      const tips = await load();
      tips.start();
      store.set('ensydo:tip-last', String(Date.now()));
      tips.explain('explain-subtask', anchor, say, fresh);
      expect(tips.current).toMatchObject({ id: 'explain-subtask', anchor });
      expect(tips.current?.text()).toBe('what it is');
      tips.ok();
      expect(tips.seen('explain-subtask')).toBe(true);
      tips.explain('explain-subtask', anchor, say, fresh);
      expect(tips.current).toBeNull();
    });

    it('not with tips off, or over another bubble', async () => {
      const tips = await load();
      synced.tips.current = false;
      tips.explain('explain-checklist', anchor, say, fresh);
      expect(tips.current).toBeNull();
      synced.tips.current = true;
      tips.explain('explain-subtask', anchor, say, fresh);
      tips.explain('explain-checklist', anchor, say, fresh);
      expect(tips.current?.id).toBe('explain-subtask');
    });

    it('never for someone who has used them before: then it counts as seen, asked once', async () => {
      const tips = await load();
      const used = vi.fn(() => true);
      tips.explain('explain-checklist', anchor, say, used);
      tips.explain('explain-checklist', anchor, say, used);
      expect(tips.current).toBeNull();
      expect(tips.seen('explain-checklist')).toBe(true);
      expect(used).toHaveBeenCalledTimes(1);
    });

    it('put away without Got it: not again this start, but on a later one', async () => {
      const tips = await load();
      tips.explain('explain-checklist', anchor, say, fresh);
      tips.hide();
      expect(tips.seen('explain-checklist')).toBe(false);
      tips.explain('explain-checklist', anchor, say, fresh);
      expect(tips.current).toBeNull();
      const next = await load();
      next.explain('explain-checklist', anchor, say, fresh);
      expect(next.current?.id).toBe('explain-checklist');
    });
  });
});
