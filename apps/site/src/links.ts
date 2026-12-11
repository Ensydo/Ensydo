/** Where the site points. Placeholders until the name and the domains are settled. */
export const APP = 'https://app.ensydo.com';
export const DOCS = '/docs/';
/** What the app does; each feature links to its guide topic. The guide has its own start page, /guide/. */
export const FEATURES = '/features/';
export const guide = (topic: string) => `/guide/${topic}/`;
export const SOURCE = 'https://gitea.schorn.me/chrschorn/ensydo';
/** The public mirror people star and file issues on. Placeholder until the repo exists. */
export const GITHUB_REPO = 'chrschorn/ensydo';
export const GITHUB = `https://github.com/${GITHUB_REPO}`;
const RELEASES = `${SOURCE}/releases/download`;
/** The full "what's encrypted, what the server knows": the docs' Encryption page (docs/crypto.md; details in docs/crypto-details.md). */
export const ENCRYPTION = `${DOCS}encryption/`;

/** Stable links that always give the newest build (the release keeps them in place). */
export const FILES = {
  /** The server redirects to the newest APK (apps/server/src/routes/releases.ts) */
  apk: `${APP}/api/app/latest.apk`,
  /** The server redirects to the newest Windows installer, apps/server/src/routes/releases.ts */
  windows: `${APP}/api/app/latest/windows`,
  /** The server redirects to the newest Flatpak bundle, apps/server/src/routes/releases.ts */
  linux: `${APP}/api/app/latest/linux`,
  /** The server redirects to the newest Wear OS watch APK (only releases whose watch code changed have one) */
  wear: `${APP}/api/app/latest/wear`,
  /** Gitea's `latest` release */
  cli: `${RELEASES}/latest/ensydo.mjs`,
  /** The rolling `extension` release, updated in place (deploy/README.md) */
  chromium: `${RELEASES}/extension/ensydo-extension.zip`,
  firefox: `${RELEASES}/extension/ensydo-extension-firefox.zip`,
};
