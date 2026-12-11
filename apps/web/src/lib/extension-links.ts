/**
 * Where the browser extension comes from (apps/extension/README.md, "Build and install"). Until
 * it's in the Chrome Web Store and on addons.mozilla.org (B4Wph02B; listing
 * texts in apps/extension/store/listing.md and privacy.md), the rolling `extension` release of
 * each build: a zip to load unpacked in Chromium browsers, and Firefox's build. Once listed, the
 * store links go in `STORE` and the page leads with them.
 */
const RELEASE = 'https://gitea.schorn.me/chrschorn/ensydo/releases/download/extension';
export const EXTENSION_FILES = {
  chromium: `${RELEASE}/ensydo-extension.zip`,
  /** Unsigned (Mozilla's signature waits on the AMO key, bh6p3Jpn): a temporary add-on only */
  firefox: `${RELEASE}/ensydo-extension-firefox.zip`,
};

/** The store listings, once they exist */
export const STORE: { chrome: string | null; firefox: string | null } = {
  chrome: null,
  firefox: null,
};
