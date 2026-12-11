import { describe, expect, it, vi } from 'vitest';
import { startUpdates, updatesEnabled, type Updater } from '../src/updates';

describe('updatesEnabled', () => {
  const has = (path: string) => path.endsWith('app-update.yml');
  it('only packaged Windows builds with an update URL built in', () => {
    expect(updatesEnabled('win32', true, 'C:\\ensydo\\resources', has)).toBe(true);
    expect(updatesEnabled('win32', true, 'C:\\ensydo\\resources', () => false)).toBe(false);
    expect(updatesEnabled('win32', false, 'C:\\ensydo\\resources', has)).toBe(false);
    expect(updatesEnabled('linux', true, '/app/resources', has)).toBe(false);
  });
});

function fakeUpdater() {
  const listeners: Record<string, (arg?: unknown) => void> = {};
  const updater = {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    on: (event: string, listener: (arg?: unknown) => void) => (listeners[event] = listener),
    checkForUpdates: vi.fn(async () => null),
    quitAndInstall: vi.fn(),
  };
  return { updater: updater as Updater & typeof updater, emit: (e: string) => listeners[e]?.() };
}

describe('startUpdates', () => {
  it('checks at once, downloads by itself and installs on quit', () => {
    const { updater } = fakeUpdater();
    startUpdates(updater, { inSight: () => true, beforeInstall: () => {}, log: () => {} }).stop();
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
  });

  it('installs a downloaded update only once no window shows', () => {
    const { updater, emit } = fakeUpdater();
    let inSight = true;
    const beforeInstall = vi.fn();
    const u = startUpdates(updater, { inSight: () => inSight, beforeInstall, log: () => {} });
    u.outOfSight(); // nothing downloaded yet
    emit('update-downloaded');
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    inSight = false;
    u.outOfSight();
    expect(beforeInstall).toHaveBeenCalledOnce();
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
    u.outOfSight();
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
    u.stop();
  });

  it('installs at once when the app is in the background', () => {
    const { updater, emit } = fakeUpdater();
    const u = startUpdates(updater, {
      inSight: () => false,
      beforeInstall: () => {},
      log: () => {},
    });
    emit('update-downloaded');
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
    u.stop();
  });
});
