/**
 * Builds the Windows installer from the built app (`pnpm --filter @ensydo/desktop build` first):
 *
 *   pnpm --filter @ensydo/desktop windows [version]   # → apps/desktop/windows/out/ensydo-<version>-x64-setup.exe
 *
 * electron-builder's NSIS target, cross-built on Linux (its makensis runs natively; setting the
 * .exe's icon and version info runs rcedit through Wine, so Wine must be installed). A per-user
 * install (no admin, %LOCALAPPDATA%\Programs\ensydo), a Start menu entry, the ensydo:// link scheme,
 * and **uninstalling keeps the data** (%APPDATA%\com.ensydo.app, src/origin.ts).
 *
 * ENSYDO_DESKTOP_UPDATE_URL: where the installed app looks for updates (electron-updater's generic
 * provider: a folder with latest.yml and the installers). Empty (the default, until hosting is
 * decided): no app-update.yml goes into the app, so it never checks (src/updates.ts).
 *
 * Not signed: SmartScreen warns on the first start ("Windows protected your PC" → More info → Run
 * anyway). windows/README.md has the options for when Ensydo goes public.
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, Platform, type Configuration } from 'electron-builder';
import { APP_ID, LINK_SCHEME } from '../src/origin';
import { electronVersion, PRODUCT, root, stageApp } from './stage';

const stage = join(root, 'build/windows-app');
const out = join(root, 'windows/out');
const res = join(root, 'build/windows-res');
const version = process.argv[2] ?? '0.0.0';
const updateUrl = process.env.ENSYDO_DESKTOP_UPDATE_URL?.trim() ?? '';

export const config = (url: string): Configuration => ({
  appId: APP_ID,
  productName: 'Ensydo',
  executableName: PRODUCT,
  electronVersion,
  // The staged folder holds only the bundles (scripts/stage.ts): nothing to install or rebuild.
  npmRebuild: false,
  nodeGypRebuild: false,
  files: ['**/*'],
  asar: true,
  directories: { app: stage, output: out, buildResources: res },
  protocols: [{ name: 'Ensydo', schemes: [LINK_SCHEME] }],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    // The bare cube, no tile: desktops show app icons as shapes (also the Flatpak).
    icon: join(root, 'icons/icon-512.png'),
    artifactName: 'ensydo-${version}-x64-setup.${ext}',
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    // The data stays when the app is uninstalled (the plan's data rule 3).
    deleteAppDataOnUninstall: false,
    createStartMenuShortcut: true,
    createDesktopShortcut: false,
    shortcutName: PRODUCT,
    runAfterFinish: true,
    include: join(root, 'windows/installer.nsh'),
  },
  publish: url ? [{ provider: 'generic', url }] : null,
});

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  rmSync(out, { recursive: true, force: true });
  stageApp(stage, version);
  await build({
    targets: Platform.WINDOWS.createTarget(),
    config: config(updateUrl),
    // Never uploads: CI attaches the installer to the release itself.
    publish: 'never',
  });
  console.log(
    `Built ${out}/ensydo-${version}-x64-setup.exe${updateUrl ? ` (updates from ${updateUrl})` : ''}`,
  );
}
