import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayUpdateInfo } from './bridge';

let info: PlayUpdateInfo = { state: 'none' };
const startPlayUpdate = vi.fn(async () => 'started');
const storePending = vi.fn(async () => {});

// Node has no sessionStorage: a Map does.
const session = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => session.get(k) ?? null,
  setItem: (k: string, v: string) => void session.set(k, v),
  clear: () => session.clear(),
});

vi.mock('../i18n', () => ({ m: { update_app: () => 'Update', update_app_short: () => 'Up' } }));
vi.mock('../unsaved', () => ({ storePending }));
vi.mock('./bridge', () => ({
  native: { playUpdateInfo: async () => info, startPlayUpdate },
}));

const { ALWAYS_IMMEDIATE, PROMPT_EVERY_MS, SHORT_AWAY_MS, checkPlayUpdate, playPlan } =
  await import('./play-update');
const { feedback } = await import('../feedback.svelte');

const available: PlayUpdateInfo = { state: 'available', versionCode: 900, immediate: true };
const HOUR = 60 * 60_000;

describe('playPlan', () => {
  const plan = (i: PlayUpdateInfo, lastPrompt: number | null, alwaysImmediate = true) =>
    playPlan(i, { now: 10 * HOUR, lastPrompt, alwaysImmediate });

  it('shows Play’s screen for a newer version at start', () => {
    expect(plan(available, null)).toBe('immediate');
  });
  it('not again right after the user left it, but after a while', () => {
    expect(plan(available, 10 * HOUR - 5 * 60_000)).toBe('none');
    expect(plan(available, 10 * HOUR - PROMPT_EVERY_MS)).toBe('immediate');
  });
  it('resumes an update left half way, also not in a loop', () => {
    expect(plan({ state: 'inProgress', immediate: false }, null)).toBe('immediate');
    expect(plan({ state: 'inProgress', immediate: false }, null, false)).toBe('immediate');
    expect(plan({ state: 'inProgress', immediate: false }, 10 * HOUR - 60_000)).toBe('none');
  });
  it('only offers it in the account menu once the switch is off (public launch)', () => {
    expect(plan(available, null, false)).toBe('offer');
  });
  it('never after a short trip out of the app (a picker, the share sheet)', () => {
    const o = { now: 10 * HOUR, lastPrompt: null, alwaysImmediate: true };
    expect(playPlan(available, { ...o, away: SHORT_AWAY_MS - 1 })).toBe('none');
    expect(playPlan(available, { ...o, away: SHORT_AWAY_MS })).toBe('immediate');
  });
  it('does nothing without a newer version, without Play, or when Play forbids the flow', () => {
    expect(plan({ state: 'none' }, null)).toBe('none');
    expect(plan({ state: 'unavailable' }, null)).toBe('none');
    expect(plan({ state: 'failed' }, null)).toBe('none');
    expect(plan({ ...available, immediate: false }, null)).toBe('none');
  });
  it('only offers a newer version, never forces it (2026-12-16)', () => {
    expect(ALWAYS_IMMEDIATE).toBe(false);
  });
});

describe('checkPlayUpdate', () => {
  beforeEach(() => {
    sessionStorage.clear();
    startPlayUpdate.mockClear();
    storePending.mockClear();
    feedback.update = null;
  });

  it('passes on that the app isn’t from Play, or Play didn’t answer, and starts nothing', async () => {
    info = { state: 'unavailable' };
    expect(await checkPlayUpdate({ now: 0 })).toBe('unavailable');
    info = { state: 'failed' };
    expect(await checkPlayUpdate({ now: 0 })).toBe('failed');
    info = { state: 'none' };
    expect(await checkPlayUpdate({ now: 0 })).toBe('none');
    expect(startPlayUpdate).not.toHaveBeenCalled();
  });

  it('at start: stores what’s typed, then Play’s screen; once more only after an hour', async () => {
    info = available;
    expect(await checkPlayUpdate({ now: 5 * HOUR, alwaysImmediate: true })).toBe('started');
    expect(storePending).toHaveBeenCalledBefore(startPlayUpdate);
    // Left without updating: coming back soon after doesn't show it again.
    expect(await checkPlayUpdate({ now: 5 * HOUR + 10 * 60_000, alwaysImmediate: true })).toBe(
      'none',
    );
    expect(startPlayUpdate).toHaveBeenCalledTimes(1);
    expect(await checkPlayUpdate({ now: 6 * HOUR, alwaysImmediate: true })).toBe('started');
    expect(startPlayUpdate).toHaveBeenCalledTimes(2);
    expect(feedback.update).toBeNull();
  });

  it('keeps its hour across a reload (sessionStorage), not across a start', async () => {
    info = available;
    expect(await checkPlayUpdate({ now: 30 * HOUR, alwaysImmediate: true })).toBe('started');
    vi.resetModules();
    const again = await import('./play-update');
    expect(await again.checkPlayUpdate({ now: 30 * HOUR + 60_000, alwaysImmediate: true })).toBe(
      'none',
    );
    sessionStorage.clear();
    expect(await again.checkPlayUpdate({ now: 30 * HOUR + 120_000, alwaysImmediate: true })).toBe(
      'started',
    );
  });

  it('offers it in the account menu with the switch off; the offer stores, then opens Play', async () => {
    info = available;
    expect(await checkPlayUpdate({ now: 40 * HOUR })).toBe('offered');
    expect(startPlayUpdate).not.toHaveBeenCalled();
    await feedback.update?.run();
    expect(storePending).toHaveBeenCalledBefore(startPlayUpdate);
  });

  it('says none when Play didn’t start its screen after all', async () => {
    info = available;
    startPlayUpdate.mockResolvedValueOnce('failed');
    expect(await checkPlayUpdate({ now: 20 * HOUR, alwaysImmediate: true })).toBe('none');
  });
});
