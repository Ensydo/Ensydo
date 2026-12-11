/**
 * Builds the macOS app from the built app (`pnpm --filter @ensydo/desktop build` first):
 *
 *   pnpm --filter @ensydo/desktop mac [version]   # → apps/desktop/mac/out/ensydo-<version>-<arch>.dmg
 *
 * electron-builder's mac target for Apple silicon and Intel. A .dmg needs macOS (hdiutil): there
 * it's built on GitHub's macOS runners (.github/workflows/ci.yml, job `desktop-mac`); anywhere else
 * this makes a .zip of the .app, which checks the packing but nothing macOS-specific.
 *
 * **Not signed with a certificate or notarized yet**: only ad-hoc signed (`identity: '-'`), which
 * Apple silicon needs to start it at all (packing breaks Electron's own signature, and an unsigned
 * arm64 app downloaded from the web reads as "damaged"). Gatekeeper still refuses it on the first
 * open: System Settings → Privacy & Security → Open Anyway, or `xattr -cr Ensydo.app`. Signing for
 * real needs an Apple Developer ID certificate, which stays with the private release runners, never
 * CI on the public repo (2u0dGGQX). No updates: no app-update.yml goes in (src/updates.ts).
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, Platform, type Configuration } from 'electron-builder';
import { APP_ID, LINK_SCHEME } from '../src/origin';
import { electronVersion, root, stageApp } from './stage';

const stage = join(root, 'build/mac-app');
const out = join(root, 'mac/out');
const version = process.argv[2] ?? '0.0.0';

export const config = (platform: NodeJS.Platform): Configuration => ({
  appId: APP_ID,
  productName: 'Ensydo',
  // No executableName: a Mac app is named after the product (Ensydo.app), not lower case.
  electronVersion,
  // The staged folder holds only the bundles (scripts/stage.ts): nothing to install or rebuild.
  npmRebuild: false,
  nodeGypRebuild: false,
  files: ['**/*'],
  asar: true,
  directories: { app: stage, output: out },
  protocols: [{ name: 'Ensydo', schemes: [LINK_SCHEME] }],
  mac: {
    target: [{ target: platform === 'darwin' ? 'dmg' : 'zip', arch: ['arm64', 'x64'] }],
    // The bare cube, as on Linux and Windows; electron-builder makes the .icns from it.
    icon: join(root, 'icons/icon-512.png'),
    category: 'public.app-category.productivity',
    artifactName: 'ensydo-${version}-${arch}.${ext}',
    // Ad-hoc (no certificate). The hardened runtime needs a real identity or extra entitlements.
    identity: '-',
    hardenedRuntime: false,
  },
  publish: null,
});

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  rmSync(out, { recursive: true, force: true });
  stageApp(stage, version);
  await build({
    targets: Platform.MAC.createTarget(),
    config: config(process.platform),
    publish: 'never',
  });
  console.log(`Built the macOS app in ${out}`);
}
