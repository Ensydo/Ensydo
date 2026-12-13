import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isMotionStage, markStage, STAGE_NAME, stageConfig, unmarkStage } from './stage-env';

const session = new Map<string, string>();
const win: Record<string, unknown> = {};

function at(url: string, framed = false) {
  vi.stubGlobal('location', new URL(url));
  win.parent = framed ? {} : win;
}

describe('stageConfig: a stage of its own (a tab)', () => {
  beforeEach(() => {
    session.clear();
    for (const k of Object.keys(win)) delete win[k];
    vi.stubGlobal('window', win);
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => session.get(k) ?? null,
      setItem: (k: string, v: string) => void session.set(k, v),
      removeItem: (k: string) => void session.delete(k),
    });
  });

  const lab = { scenario: 'header-pill', prefs: { 'ensydo:type-tune': '1' } };

  it('keeps the config it was opened with as the app moves on and reloads', () => {
    at(`https://lab.example/?motion-stage&lab=${encodeURIComponent(JSON.stringify(lab))}`);
    expect(stageConfig()).toEqual(lab);
    // The app wrote its own URL; then a reload.
    at('https://lab.example/l/abc');
    expect(stageConfig()).toEqual(lab);
  });

  it('a scenario in the URL wins over what was kept', () => {
    at(`https://lab.example/?lab=${encodeURIComponent(JSON.stringify(lab))}`);
    stageConfig();
    at('https://lab.example/?scenario=board');
    expect(stageConfig()).toEqual({ scenario: 'board' });
  });

  it("a lab's frame keeps nothing for the tab", () => {
    at(`https://lab.example/?lab=${encodeURIComponent(JSON.stringify(lab))}`, true);
    expect(stageConfig()).toEqual(lab);
    at('https://lab.example/', true);
    expect(stageConfig()).toEqual({ scenario: 'list' });
  });
});

describe('isMotionStage: only a stage this origin opened', () => {
  beforeEach(() => {
    session.clear();
    for (const k of Object.keys(win)) delete win[k];
    vi.stubGlobal('window', win);
    vi.stubGlobal('location', new URL('https://app.example/?motion-stage'));
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => session.get(k) ?? null,
      setItem: (k: string, v: string) => void session.set(k, v),
      removeItem: (k: string) => void session.delete(k),
    });
    win.parent = win;
    win.sessionStorage = globalThis.sessionStorage;
  });

  it("isn't the stage by its window's name alone (any site can open a window by that name)", () => {
    win.name = STAGE_NAME;
    expect(isMotionStage()).toBe(false);
  });

  it('is the stage in a tab one of our labs marked, until a lab page unmarks it', () => {
    markStage();
    expect(win.name).toBe(STAGE_NAME);
    expect(isMotionStage()).toBe(true);
    unmarkStage();
    expect(win.name).toBe('');
    win.name = STAGE_NAME;
    expect(isMotionStage()).toBe(false);
  });

  it('is the stage in a frame of one of our pages, not of another site', () => {
    win.name = STAGE_NAME;
    win.parent = { location: { origin: 'https://app.example' } };
    expect(isMotionStage()).toBe(true);
    win.parent = {
      get location(): never {
        throw new DOMException('Blocked a frame with origin', 'SecurityError');
      },
    };
    expect(isMotionStage()).toBe(false);
  });

  it('is the stage where a test set its config before the page loaded', () => {
    win.name = STAGE_NAME;
    win.motionLabConfig = { scenario: 'list' };
    expect(isMotionStage()).toBe(true);
  });
});
