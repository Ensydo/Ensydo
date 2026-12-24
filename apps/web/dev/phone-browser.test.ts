import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePhone, launchPhone, within } from '../e2e-motion/phone-browser';

const never = () => new Promise<never>(() => {});

describe("the emulator's browser (e2e-motion/phone-browser.ts)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('launches once more, the browser stopped, when the first launch hangs (Et2q7WQj)', async () => {
    const order: string[] = [];
    const launch = vi.fn(() => {
      order.push('launch');
      return launch.mock.calls.length === 1 ? never() : Promise.resolve('browser');
    });
    const got = launchPhone<string>(launch, () => order.push('stop'));
    await vi.advanceTimersByTimeAsync(90_000);
    expect(await got).toBe('browser');
    expect(order).toEqual(['launch', 'stop', 'launch']);
  });

  it('fails by name when the second launch hangs too', async () => {
    const got = expect(launchPhone(never, () => {})).rejects.toThrow(
      'launchBrowser: no answer in 90 s',
    );
    await vi.advanceTimersByTimeAsync(180_000);
    await got;
  });

  it('launches once when it works, and leaves no timer', async () => {
    const launch = vi.fn(() => Promise.resolve('browser'));
    expect(await launchPhone(launch, () => {})).toBe('browser');
    expect(launch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops the browser when closing hangs, and not otherwise', async () => {
    const stop = vi.fn();
    await closePhone([() => Promise.resolve()], stop);
    expect(stop).not.toHaveBeenCalled();
    const hung = closePhone([never], stop);
    await vi.advanceTimersByTimeAsync(30_000);
    await hung;
    expect(stop).toHaveBeenCalledTimes(1);
    await expect(closePhone([() => Promise.reject(new Error('gone'))], stop)).rejects.toThrow(
      'gone',
    );
  });

  it("passes the work's own error on", async () => {
    await expect(within('x', 1000, Promise.reject(new Error('FAIL')))).rejects.toThrow('FAIL');
  });
});
