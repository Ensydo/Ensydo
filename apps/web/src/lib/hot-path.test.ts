import { coldPath, guardColdPaths } from '@ensydo/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { betweenInputs } from './between-inputs';
import { installHotPathGuard, interactionWindow } from './hot-path';

describe('interactionWindow (9Ro5GapB)', () => {
  it('is open from an input until the frame after it is drawn', () => {
    const w = interactionWindow();
    expect(w.open).toBeNull();
    const t = w.begin('pointerdown on li');
    expect(w.open).toBe('pointerdown on li');
    w.end(t);
    expect(w.open).toBeNull();
  });

  it('a later input keeps it open past the earlier one’s frame', () => {
    const w = interactionWindow();
    const down = w.begin('pointerdown on li');
    w.begin('click on li');
    w.end(down);
    expect(w.open).toBe('click on li');
  });
});

describe('installHotPathGuard (9Ro5GapB)', () => {
  const listeners = new Map<string, Set<(e: Event) => void>>();
  let frames: (() => void)[] = [];
  afterEach(() => {
    guardColdPaths(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    listeners.clear();
    frames = [];
  });

  function page() {
    vi.useFakeTimers();
    const win = {
      addEventListener: (type: string, fn: (e: Event) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: Event) => void) =>
        listeners.get(type)?.delete(fn),
      setTimeout: (f: () => void, ms?: number) => setTimeout(f, ms),
    } as unknown as Window;
    vi.stubGlobal('window', win);
    vi.stubGlobal('addEventListener', win.addEventListener);
    vi.stubGlobal('removeEventListener', win.removeEventListener);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
    vi.stubGlobal('Element', class {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    installHotPathGuard();
    return win;
  }
  const input = (type: string) => {
    for (const fn of listeners.get(type) ?? []) fn({ type, target: null } as Event);
  };
  const tap = () => input('pointerdown');
  const drawn = async () => {
    for (const f of frames.splice(0)) f();
    await vi.advanceTimersByTimeAsync(0);
  };

  it('reports a cold path run in a tap’s first frame, with its name and the tap', async () => {
    const win = page();
    tap();
    expect(coldPath('link codes', () => 42)).toBe(42);
    expect(win.__hotPathReports).toEqual([
      expect.objectContaining({
        name: 'link codes',
        interaction: 'pointerdown on document',
        after: expect.any(Number),
      }),
    ]);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\[hot-path\] link codes ran in pointerdown on document, \d+ ms after it \(\d+ ms after the page's start\)/,
      ),
    );
  });

  it('names the caller of a builder that runs deep (VZbYkqFI)', () => {
    const win = page();
    tap();
    // 20 frames between the caller and the guard, as the kernel's own were: past V8's default 10
    const deep = (n: number): number =>
      n === 0 ? coldPath('link codes', () => 1) : deep(n - 1) + 0;
    function theCallerToName() {
      return deep(20);
    }
    theCallerToName();
    expect(win.__hotPathReports?.[0]?.stack).toContain('theCallerToName');
    expect(Error.stackTraceLimit).toBe(10);
  });

  it('says nothing once the frame is drawn, or with no input', async () => {
    const win = page();
    coldPath('link codes', () => 1);
    tap();
    await drawn();
    coldPath('link codes', () => 1);
    expect(win.__hotPathReports).toEqual([]);
  });

  it('counts every run, in a window or not, for tests to wait on a build ahead', async () => {
    const win = page();
    expect(win.__coldPathRuns).toEqual({});
    coldPath('link codes', () => 1);
    tap();
    coldPath('link codes', () => 1);
    expect(win.__coldPathRuns).toEqual({ 'link codes': 2 });
  });

  it('closes a window whose frame never comes (a hidden tab)', async () => {
    const win = page();
    tap();
    await vi.advanceTimersByTimeAsync(1000);
    coldPath('link codes', () => 1);
    expect(win.__hotPathReports).toEqual([]);
  });

  it('stays quiet for work built betweenInputs, with keys typed before and after its frame (ASzexEQa)', async () => {
    const win = page();
    const build = vi.fn(() => coldPath('link codes', () => 1));
    betweenInputs(build);
    // A key before the frame: its window closes after betweenInputs' frame and timer would run.
    input('keydown');
    await drawn();
    // And one after the frame, before the timer.
    frames.push(() => {});
    for (const f of frames.splice(0)) f();
    input('keydown');
    for (let i = 0; i < 4 && !build.mock.calls.length; i++) await drawn();
    expect(build).toHaveBeenCalledTimes(1);
    expect(win.__hotPathReports).toEqual([]);
  });
});
