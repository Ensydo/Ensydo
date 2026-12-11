import { Hono } from 'hono';
import { appSetting } from '../env';
import { type Platform, Releases } from '../releases';
import type { RouteContext } from './context';

/**
 * The Android app's releases through this server (releases.ts): the list the app's updater reads,
 * their assets, and the newest APK, desktop apps and watch app for the download pages (/android in
 * the web app, the website's /download). 404 when the
 * instance has no release repo (ANDROID_RELEASES=off), 502 when the repo can't be read.
 */
export function releaseRoutes(
  { config }: Pick<RouteContext, 'config'>,
  /** Tests pass their own (fake repo, server build) */
  deps: { releases?: Releases; serverBuild?: () => number } = {},
) {
  const releases =
    deps.releases ??
    (config.androidReleases ? new Releases(config.androidReleases, config.appUrl) : null);
  const serverBuild = deps.serverBuild ?? (() => Number(appSetting('BUILD')) || 0);
  const off = { error: 'not_found' } as const;
  const failed = (err: unknown) => {
    console.warn('android releases:', err instanceof Error ? err.message : err);
    return { error: 'unavailable' } as const;
  };

  return (
    new Hono()
      .get('/app/releases', async (c) => {
        if (!releases) return c.json(off, 404);
        try {
          const list = await releases.releases();
          c.header('cache-control', 'public, max-age=60');
          return c.json(list);
        } catch (err) {
          return c.json(failed(err), 502);
        }
      })
      .get('/app/latest', async (c) => {
        if (!releases) return c.json(off, 404);
        try {
          const build = serverBuild();
          const [latest, linux, windows, wear] = await Promise.all([
            releases.latest(build),
            releases.file('linux', build),
            releases.file('windows', build),
            releases.file('wear', build),
          ]);
          if (!latest) return c.json(off, 404);
          c.header('cache-control', 'public, max-age=60');
          return c.json({ ...latest, linux, windows, wear });
        } catch (err) {
          return c.json(failed(err), 502);
        }
      })
      // A link that stays the same: the download page's button, a QR code, Obtainium's
      // "direct APK link".
      .get('/app/latest.apk', async (c) => {
        if (!releases) return c.json(off, 404);
        try {
          const latest = await releases.latest(serverBuild());
          if (!latest) return c.json(off, 404);
          c.header('cache-control', 'no-cache');
          return c.redirect(latest.apk.browser_download_url, 302);
        } catch (err) {
          return c.json(failed(err), 502);
        }
      })
      // The same for the desktop apps and the watch app: the website's download buttons.
      .get('/app/latest/:platform{linux|windows|wear}', async (c) => {
        if (!releases) return c.json(off, 404);
        try {
          const file = await releases.file(c.req.param('platform') as Platform, serverBuild());
          if (!file) return c.json(off, 404);
          c.header('cache-control', 'no-cache');
          return c.redirect(file.file.browser_download_url, 302);
        } catch (err) {
          return c.json(failed(err), 502);
        }
      })
      .get('/app/download/:tag/:name', async (c) => {
        if (!releases) return c.json(off, 404);
        try {
          const res = await releases.download(c.req.param('tag'), c.req.param('name'));
          return res ?? c.json(off, 404);
        } catch (err) {
          return c.json(failed(err), 502);
        }
      })
  );
}
