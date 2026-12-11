import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autostartPath,
  backgroundRequestArgs,
  commandLine,
  isHexColor,
  PAGE_COLORS,
  parsePortalVersion,
  portalVersionArgs,
  setAutostart,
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
