import { app } from '#lib/app.svelte.js';
import { isNative } from '#lib/native/platform.js';

/** The versions Settings shows under its sections, as they come in (`loadAppVersion`). */
export const appVersion = $state({
  /** The release the server serving these files says it is (the browser, without a baked-in tag) */
  served: null as string | null,
});

/**
 * In the browser the release (0.570.0) comes from the server serving these files: an image is
 * built once per commit and released by re-tagging it, so the build itself knows only its commit.
 * Settings is signed in, as /api/version wants. Not in local mode: that sends nothing to a server.
 */
export function loadAppVersion() {
  if (!isNative && !__APP_TAG__ && !app.local)
    void fetch('/api/version')
      .then((r) => r.json() as Promise<{ version?: string }>)
      .then((h) => {
        if (h.version && /^\d+\.\d+\.\d+$/.test(h.version)) appVersion.served = h.version;
      })
      .catch(() => {});
}
