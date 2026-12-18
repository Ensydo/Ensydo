import { REPO, latestReleaseFile, releaseFile } from '../../../packages/core/src/forge.ts';

/** Where the site points */
export const APP = 'https://app.ensydo.com';
export const DOCS = '/docs/';
/** What the app does; each feature links to its guide topic. The guide has its own start page, /guide/. */
export const FEATURES = '/features/';
export const guide = (topic: string) => `/guide/${topic}/`;
/** The repo's web page (packages/core/src/forge.ts): source, issues, releases, stars (GITHUB_REPO) */
export const GITHUB = REPO;
export const GITHUB_REPO = new URL(GITHUB).pathname.slice(1);
/** The full "what's encrypted, what the server knows": the docs' Encryption page (docs/crypto.md; details in docs/crypto-details.md). */
export const ENCRYPTION = `${DOCS}encryption/`;

/** Stable links that always give the newest build (the release keeps them in place). */
export const FILES = {
  /** The server redirects to the newest APK (crates/ensydo-server/src/routes/releases.rs) */
  apk: `${APP}/api/app/latest.apk`,
  /** The server redirects to the newest Windows installer (the server's routes/releases.rs) */
  windows: `${APP}/api/app/latest/windows`,
  /** The server redirects to the newest Flatpak bundle (the server's routes/releases.rs) */
  linux: `${APP}/api/app/latest/linux`,
  /** The server redirects to the newest Wear OS watch APK (only releases whose watch code changed have one) */
  wear: `${APP}/api/app/latest/wear`,
  /** The newest version release (forge.ts spells it per forge) */
  cli: latestReleaseFile('ensydo.mjs'),
  /** The rolling `extension` release, updated in place (deploy/README.md) */
  chromium: releaseFile('extension', 'ensydo-extension.zip'),
  firefox: releaseFile('extension', 'ensydo-extension-firefox.zip'),
};
