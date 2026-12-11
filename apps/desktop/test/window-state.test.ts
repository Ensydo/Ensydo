import { describe, expect, it } from 'vitest';
import { watchWindow, type WindowStateMessage } from '../src/window-state';

function fakeWindow() {
  const listeners = new Map<string, () => void>();
  const w = {
    visible: true,
    focused: true,
    minimized: false,
    isVisible: () => w.visible,
    isFocused: () => w.focused,
    isMinimized: () => w.minimized,
    on: (event: string, listener: () => void) => listeners.set(event, listener),
    emit: (event: string) => listeners.get(event)?.(),
  };
  return w;
}

describe('watchWindow', () => {
  it('says each change, and the CPU used by kind of process while out of sight', () => {
    const w = fakeWindow();
    const sent: WindowStateMessage[] = [];
    let now = 1000;
    // CPU seconds so far, by process
    let procs = [
      { pid: 1, type: 'Browser', cpu: { cumulativeCPUUsage: 10 } },
      { pid: 2, type: 'Tab', cpu: { cumulativeCPUUsage: 20 } },
      { pid: 3, type: 'GPU', cpu: { cumulativeCPUUsage: 5 } },
    ];
    watchWindow(
      w,
      (m) => sent.push(m),
      () => procs,
      () => now,
    );

    w.focused = false;
    w.emit('blur');
    w.emit('blur'); // nothing changed: nothing sent
    w.visible = false;
    w.emit('hide');
    now += 120_000;
    procs = [
      { pid: 1, type: 'Browser', cpu: { cumulativeCPUUsage: 10.5 } },
      { pid: 2, type: 'Tab', cpu: { cumulativeCPUUsage: 22 } },
      // The GPU process ended, a utility process started meanwhile: from 0.
      { pid: 4, type: 'Utility', cpu: { cumulativeCPUUsage: 0.25 } },
    ];
    w.visible = true;
    w.focused = true;
    w.emit('show');

    expect(sent).toEqual([
      { state: { shown: true, focused: false, minimized: false } },
      { state: { shown: false, focused: false, minimized: false } },
      {
        state: { shown: true, focused: true, minimized: false },
        hidden: { ms: 120_000, cpuMs: 2750, cpu: { browser: 500, tab: 2000, other: 250 } },
      },
    ]);
  });

  it('counts minimized as out of sight, and a window that starts hidden (at login) from then', () => {
    const w = fakeWindow();
    w.visible = false;
    const sent: WindowStateMessage[] = [];
    let now = 0;
    watchWindow(
      w,
      (m) => sent.push(m),
      () => [],
      () => now,
    );
    now = 5000;
    w.visible = true;
    w.minimized = true;
    w.emit('show');
    now = 9000;
    w.minimized = false;
    w.emit('restore');
    expect(sent.map((m) => m.hidden?.ms)).toEqual([undefined, 9000]);
  });
});
