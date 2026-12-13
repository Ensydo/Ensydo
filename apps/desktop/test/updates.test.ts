import { describe, expect, it, vi } from 'vitest';
import { startUpdates, updateFeedProblem, updatesEnabled, type Updater } from '../src/updates';

// app-update.yml as electron-builder writes it (its generic provider).
const yml = (url: string, publisher?: string) =>
  `provider: generic\nurl: ${url}\n` +
  (publisher ? `publisherName:\n  - ${publisher}\n` : '') +
  'updaterCacheDirName: ensydo-updater\n';
const SIGNED = yml('https://updates.example.com/windows', 'Ensydo Example');

describe('updatesEnabled', () => {
  const file = (text: string) => (path: string) =>
    path.endsWith('app-update.yml') ? text : undefined;
  it('only packaged Windows builds with an update URL built in', () => {
    expect(updatesEnabled('win32', true, 'C:\\ensydo\\resources', file(SIGNED))).toBe(true);
    expect(updatesEnabled('win32', true, 'C:\\ensydo\\resources', () => undefined)).toBe(false);
    expect(updatesEnabled('win32', false, 'C:\\ensydo\\resources', file(SIGNED))).toBe(false);
    expect(updatesEnabled('linux', true, '/app/resources', file(SIGNED))).toBe(false);
  });

  // EXTiEQ5f: unsigned, electron-updater trusts whatever the update host serves.
  it('only from https, with a publisher the installers must be signed by', () => {
    const enabled = (text: string) => updatesEnabled('win32', true, 'C:\\r', file(text));
    expect(enabled(yml('https://updates.example.com/windows'))).toBe(false);
    expect(enabled(yml('http://updates.example.com/windows', 'Ensydo Example'))).toBe(false);
    expect(enabled(yml('https://updates.example.com/windows', 'Ensydo Example'))).toBe(true);
    expect(enabled(yml("'https://updates.example.com/windows'", 'Ensydo Example'))).toBe(true);
    expect(enabled(SIGNED.replace(/publisherName:\n {2}- .*\n/, 'publisherName: Ensydo\n'))).toBe(
      true,
    );
    expect(enabled(SIGNED.replace(/publisherName:\n {2}- .*\n/, 'publisherName: []\n'))).toBe(
      false,
    );
    expect(enabled(SIGNED.replace(/^url: .*$/m, ''))).toBe(false);
  });

  it('a feed on this machine without either (the Wine test)', () => {
    const enabled = (text: string) => updatesEnabled('win32', true, 'C:\\r', file(text));
    expect(enabled(yml('http://127.0.0.1:8765/'))).toBe(true);
    expect(enabled(yml('http://localhost:8765/'))).toBe(true);
    expect(enabled(yml('http://127.0.0.1.example.com/'))).toBe(false);
  });
});

describe('updateFeedProblem', () => {
  it('names what is wrong', () => {
    expect(updateFeedProblem('https://u.example.com/', true)).toBeNull();
    expect(updateFeedProblem('http://u.example.com/', true)).toMatch(/not https/);
    expect(updateFeedProblem('https://u.example.com/', false)).toMatch(/no signed installers/);
    expect(updateFeedProblem('', true)).toMatch(/not a URL/);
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
