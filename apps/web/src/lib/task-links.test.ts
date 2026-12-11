import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@ensydo/core';
import {
  appPath,
  bareLink,
  openFromOutside,
  openInApp,
  provideTaskLinks,
  taskChip,
  taskLinkCode,
} from './task-links.svelte';

const task = (over: Partial<Task>) =>
  ({ title: 'Buy owls', completedAt: null, deletedAt: null, ...over }) as Task;

describe('task links', () => {
  let stop = () => {};
  const open = vi.fn();
  const go = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('location', { origin: 'https://app.ensydo.com' });
    stop = provideTaskLinks({
      find: (code) =>
        code === 'J1jwiBmI'
          ? task({ title: 'See [the plan](https://p.io)' })
          : code === 'Done0000'
            ? task({ completedAt: '2026-10-23' })
            : undefined,
      open,
      go,
      version: () => 1,
    });
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
    open.mockClear();
    go.mockClear();
  });

  it("finds this server's task and list links, not others'", () => {
    expect(taskLinkCode('https://app.ensydo.com/t/J1jwiBmI')).toBe('J1jwiBmI');
    expect(taskLinkCode('https://app.ensydo.com/today/t/J1jwiBmI/')).toBe('J1jwiBmI');
    expect(appPath('https://app.ensydo.com/l/nc5HhW0p')).toBe('/l/nc5HhW0p');
    expect(taskLinkCode('https://app.ensydo.com/l/nc5HhW0p')).toBeNull();
    expect(taskLinkCode('https://dev.ensydo.com/t/J1jwiBmI')).toBeNull();
    expect(taskLinkCode('https://app.ensydo.com/settings')).toBeNull();
    expect(appPath('https://app.ensydo.com/')).toBeNull();
  });

  it('shows the title, or only the code for a task this device lacks', () => {
    expect(taskChip('J1jwiBmI', 'Untitled')).toEqual({ label: 'See the plan', state: 'open' });
    expect(taskChip('Done0000', 'Untitled')).toEqual({ label: 'Buy owls', state: 'done' });
    expect(taskChip('Secret00', 'Untitled')).toEqual({ label: 'Secret00', state: 'unknown' });
  });

  it('tells pasted links from labelled ones', () => {
    const href = 'https://app.ensydo.com/t/J1jwiBmI';
    expect(bareLink(href, href)).toBe(true);
    expect(bareLink('app.ensydo.com/t/J1jwiBmI', href)).toBe(true);
    expect(bareLink('the plan', href)).toBe(false);
    expect(bareLink('J1jwiBmI', href)).toBe(true);
    expect(bareLink(' J1jwiBmI ', href)).toBe(true);
    expect(bareLink('J1jwiBmX', href)).toBe(false);
    expect(bareLink('J1jwiBmI', 'https://example.com/t/J1jwiBmI')).toBe(false);
  });

  it('opens them here', () => {
    expect(openInApp('https://app.ensydo.com/t/J1jwiBmI')).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({}), false);
    expect(openInApp('https://app.ensydo.com/t/Secret00')).toBe(true);
    expect(go).toHaveBeenCalledWith('/t/Secret00', false);
    expect(openInApp('https://example.com/t/J1jwiBmI')).toBe(false);
    stop();
    expect(openInApp('https://app.ensydo.com/t/J1jwiBmI')).toBe(false);
  });

  it('opens an App Link once the main screen is up', async () => {
    stop();
    vi.useFakeTimers();
    expect(openFromOutside('https://app.ensydo.com/settings')).toBe(false);
    expect(openFromOutside('https://app.ensydo.com/l/nc5HhW0p')).toBe(true);
    expect(go).not.toHaveBeenCalled();
    stop = provideTaskLinks({ find: () => undefined, open, go, version: () => 1 });
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(go).toHaveBeenCalledExactlyOnceWith('/l/nc5HhW0p', true);
    expect(openFromOutside('https://app.ensydo.com/t/Secret00')).toBe(true);
    // Not read in yet (a cold start's App Link), or not here: still from outside (Jgnn4RNH).
    expect(go).toHaveBeenLastCalledWith('/t/Secret00', true);
  });

  it('tells a task opened from an App Link from one opened in the app', () => {
    const found = task({ id: 't1' });
    stop();
    stop = provideTaskLinks({ find: () => found, open, go, version: () => 1 });
    expect(openFromOutside('https://app.ensydo.com/t/J1jwiBmI')).toBe(true);
    expect(open).toHaveBeenLastCalledWith(found, true);
    expect(openInApp('https://app.ensydo.com/t/J1jwiBmI')).toBe(true);
    expect(open).toHaveBeenLastCalledWith(found, false);
  });
});
