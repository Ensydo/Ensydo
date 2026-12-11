import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stageConfig } from './stage-env';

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
