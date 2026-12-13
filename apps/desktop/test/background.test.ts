import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autostartPath,
  backgroundRequestArgs,
  commandLine,
  isHexColor,
  isShortcut,
  moveShortcut,
  PAGE_COLORS,
  parsePortalVersion,
  portalVersionArgs,
  quickAddKeys,
  setAutostart,
  SHORTCUT,
  type ShortcutApi,
  shortcutKind,
  startFlags,
  windowBackground,
  type Env,
} from '../src/background';

const linux = (env: NodeJS.ProcessEnv = {}): Env => ({
  platform: 'linux',
  env,
  execPath: '/opt/ensydo/ensydo-desktop',
  appPath: null,
});

describe('starting', () => {
  it('reads the quick-add command and the start at login from the arguments', () => {
    expect(startFlags(['/opt/ensydo/ensydo-desktop', '--quick-add'])).toEqual({
      quickAdd: true,
      hidden: false,
    });
    expect(startFlags(['electron', 'dist/main.cjs', '--hidden'])).toEqual({
      quickAdd: false,
      hidden: true,
    });
  });

  it('names the command to bind: flatpak run in a Flatpak, else the binary', () => {
    expect(commandLine(linux({ FLATPAK_ID: 'com.ensydo.app' }), ['--quick-add'])).toBe(
      'flatpak run com.ensydo.app --quick-add',
    );
    expect(commandLine(linux(), ['--quick-add'])).toBe('/opt/ensydo/ensydo-desktop --quick-add');
    expect(
      commandLine({ ...linux(), execPath: '/home/a b/electron', appPath: '/home/a b/app' }, [
        '--quick-add',
      ]),
    ).toBe("'/home/a b/electron' '/home/a b/app' --quick-add");
    expect(
      commandLine(
        {
          platform: 'win32',
          env: {},
          execPath: 'C:\\Program Files\\ensydo\\ensydo.exe',
          appPath: null,
        },
        ['--quick-add'],
      ),
    ).toBe('"C:\\Program Files\\ensydo\\ensydo.exe" --quick-add');
  });
});

describe('the shortcut', () => {
  it("is Windows' own, the portal on Linux when there is one, else only the command", () => {
    expect(shortcutKind('win32', 0)).toBe('global');
    expect(shortcutKind('linux', 1)).toBe('portal');
    // GNOME before 48, or no portal at all: no X11 grab instead.
    expect(shortcutKind('linux', 0)).toBe('command');
  });

  it("reads the portal's version as gdbus prints it", () => {
    expect(portalVersionArgs('org.freedesktop.portal.GlobalShortcuts')).toEqual([
      'call',
      '--session',
      '--dest',
      'org.freedesktop.portal.Desktop',
      '--object-path',
      '/org/freedesktop/portal/desktop',
      '--method',
      'org.freedesktop.DBus.Properties.Get',
      'org.freedesktop.portal.GlobalShortcuts',
      'version',
    ]);
    expect(parsePortalVersion('(<uint32 1>,)\n')).toBe(1);
    expect(parsePortalVersion('')).toBe(0);
  });
});

describe('changing the quick-add shortcut (xBNvsl1f)', () => {
  /** globalShortcut with `taken` keys another app has */
  const fake = (taken: string[] = []) => {
    const held = new Set<string>();
    const api: ShortcutApi = {
      register: (keys) => {
        if (taken.includes(keys) || held.has(keys)) return false;
        held.add(keys);
        return true;
      },
      unregister: (keys) => void held.delete(keys),
    };
    return { api, held };
  };

  it('takes keys with Ctrl, Alt, Super or Command, never ones that are typed', () => {
    for (const keys of [
      'Alt+Shift+A',
      'Ctrl+Alt+Space',
      'Super+F5',
      'Shift+Command+K',
      'Ctrl+/',
      'Alt+Up',
    ])
      expect(isShortcut(keys), keys).toBe(true);
    for (const keys of [
      'A',
      'Shift+A',
      'Ctrl',
      'Ctrl+Alt',
      'Shift+Alt+A', // not in Electron's order
      'Ctrl+Ctrl+A',
      'Ctrl+Hyper+A',
      'Ctrl+a',
      'Ctrl+Enter',
      'Ctrl+F25',
      'Ctrl+A+B',
      'Ctrl++',
      '',
      `Ctrl+${'A'.repeat(70)}`,
      null,
      42,
    ])
      expect(isShortcut(keys), String(keys)).toBe(false);
  });

  it('reads the saved keys, the default until changed, none when turned off', () => {
    expect(quickAddKeys({})).toBe(SHORTCUT);
    expect(quickAddKeys({ quickAddKeys: 'Ctrl+Alt+K' })).toBe('Ctrl+Alt+K');
    expect(quickAddKeys({ quickAddKeys: 'Ctrl+Alt+K', quickAddOff: true })).toBeNull();
    // Hand-edited into something Electron can't take: the default.
    expect(quickAddKeys({ quickAddKeys: 'K' })).toBe(SHORTCUT);
  });

  it('moves to the new keys right away and lets the old ones go', () => {
    const { api, held } = fake();
    const on = moveShortcut(api, { keys: null, registered: false }, SHORTCUT);
    expect(on).toEqual({ keys: SHORTCUT, registered: true, taken: false });
    expect(moveShortcut(api, on, 'Ctrl+Alt+K')).toEqual({
      keys: 'Ctrl+Alt+K',
      registered: true,
      taken: false,
    });
    expect([...held]).toEqual(['Ctrl+Alt+K']);
  });

  it('keeps the old keys when another app has the new ones', () => {
    const { api, held } = fake(['Ctrl+Alt+T']);
    const on = moveShortcut(api, { keys: null, registered: false }, SHORTCUT);
    expect(moveShortcut(api, on, 'Ctrl+Alt+T')).toEqual({
      keys: SHORTCUT,
      registered: true,
      taken: true,
    });
    expect([...held]).toEqual([SHORTCUT]);
  });

  it('turns on with taken keys as taken, so Settings asks for others', () => {
    const { api, held } = fake([SHORTCUT]);
    const start = moveShortcut(api, { keys: null, registered: false }, SHORTCUT);
    expect(start).toEqual({ keys: SHORTCUT, registered: false, taken: true });
    // Then free ones: taken, with nothing to let go.
    expect(moveShortcut(api, start, 'Ctrl+Alt+K')).toEqual({
      keys: 'Ctrl+Alt+K',
      registered: true,
      taken: false,
    });
    expect([...held]).toEqual(['Ctrl+Alt+K']);
  });

  it('turns off: the keys are free again', () => {
    const { api, held } = fake();
    const on = moveShortcut(api, { keys: null, registered: false }, 'Ctrl+Alt+K');
    expect(moveShortcut(api, on, null)).toEqual({ keys: null, registered: false, taken: false });
    expect(held.size).toBe(0);
  });

  it('counts an error from Electron (keys it rejects) as taken', () => {
    const api: ShortcutApi = {
      register: () => {
        throw new Error('conversion failure');
      },
      unregister: () => undefined,
    };
    expect(moveShortcut(api, { keys: null, registered: false }, SHORTCUT)).toMatchObject({
      registered: false,
      taken: true,
    });
  });
});

describe('the start at login', () => {
  it('asks the Background portal in a Flatpak, as a GVariant gdbus reads', () => {
    const args = backgroundRequestArgs(true, "Opens Ensydo's quick add", [
      'ensydo-desktop',
      '--hidden',
    ]);
    expect(args.slice(-3)).toEqual([
      'org.freedesktop.portal.Background.RequestBackground',
      '',
      "{'reason': <'Opens Ensydo\\'s quick add'>, 'autostart': <true>, 'commandline': <['ensydo-desktop', '--hidden']>, 'dbus-activatable': <false>}",
    ]);
    expect(backgroundRequestArgs(false, 'x', ['a']).at(-1)).toContain("'autostart': <false>");
  });

  it('writes and removes an XDG autostart entry outside a Flatpak', async () => {
    const config = mkdtempSync(join(tmpdir(), 'desktop-autostart-'));
    const env = linux({ XDG_CONFIG_HOME: config });
    const path = autostartPath(env.env);
    expect(path).toBe(join(config, 'autostart', 'com.ensydo.app.desktop'));
    expect(await setAutostart(env, true, () => {}, 'x')).toBe(true);
    expect(readFileSync(path, 'utf8')).toContain('Exec=/opt/ensydo/ensydo-desktop --hidden\n');
    expect(await setAutostart(env, false, () => {}, 'x')).toBe(true);
    expect(existsSync(path)).toBe(false);
  });

  it('is a login item on Windows', async () => {
    const calls: boolean[] = [];
    const win: Env = { platform: 'win32', env: {}, execPath: 'ensydo.exe', appPath: null };
    expect(await setAutostart(win, true, (on) => calls.push(on), 'x')).toBe(true);
    expect(calls).toEqual([true]);
  });
});

describe('the window background', () => {
  it('is the page colour from the last start, else the system theme’s', () => {
    expect(windowBackground('#0a0a0a', false)).toBe('#0a0a0a');
    expect(windowBackground('#fefdfb', true)).toBe('#fefdfb');
    expect(windowBackground(undefined, true)).toBe(PAGE_COLORS.dark);
    expect(windowBackground(undefined, false)).toBe(PAGE_COLORS.light);
  });

  it('takes only hex colours from the settings file', () => {
    for (const bad of ['red', 'rgb(0,0,0)', '#12345', '', 3, null, '#0a0a0a; x']) {
      expect(isHexColor(bad)).toBe(false);
      expect(windowBackground(bad, true)).toBe(PAGE_COLORS.dark);
    }
    expect(isHexColor('#FFF')).toBe(true);
  });
});
