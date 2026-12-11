/**
 * The Android app's releases, served from this server (routes/releases.ts): they live on a
 * GitHub repo (ANDROID_RELEASES; the official one is `REPO` in packages/core/src/forge.ts), which
 * may be private, so phones ask the server they use instead. The server reads the repo's release
 * list, keeps the Android ones and points their assets at itself: a version's release (`v1.2.3`,
 * made by .github/workflows/release.yml; its text names its build, `ensydo-build: <n>`), and the
 * older per-commit `android-<build>` ones (dev builds). Both reach the app as
 * `android-<build>`, the name its update check goes by. It only ever fetches assets that list
 * names, so it can't be used to reach anything else on the repo's host. Nothing here needs
 * trusting the server: APKs are signed with the release key (apps/android/README.md).
 */

import { repoApi } from '@ensydo/core/forge';

export interface ReleasesConfig {
  /** The repo's web URL, e.g. https://github.com/Ensydo/Ensydo */
  repo: URL;
  /** An API token for a private repo (ANDROID_RELEASES_TOKEN) */
  token?: string;
}

/** A release as GitHub's API has it, cut to what the app reads (native/update.ts). */
export interface AppRelease {
  tag_name: string;
  html_url: string;
  published_at: string;
  assets: AppAsset[];
}

export interface AppAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

/** The release a new phone should install, for the download page. */
export interface LatestApp {
  tag: string;
  build: number;
  /** The app's version (`0.556.0`, `0.556.0+3` after it) and commit, from the APK's file name */
  version: string | null;
  commit: string | null;
  apk: AppAsset;
  published: string;
  /**
   * The desktop apps and the watch app of the newest release that has each (null: none yet), for
   * the download pages. The watch app is only built when its code changed, so it's often older.
   */
  linux?: PlatformFile | null;
  windows?: PlatformFile | null;
  wear?: PlatformFile | null;
}

/** The apps besides the phone's: the desktop apps and the Wear OS watch app */
export type Platform = 'linux' | 'windows' | 'wear';

/** Such an app's file in a release: the Flatpak bundle, the Windows installer or the watch APK */
export interface PlatformFile {
  tag: string;
  /** From the file name (`ensydo-0.624.1-x86_64.flatpak`) */
  version: string | null;
  file: AppAsset;
  published: string;
}

/**
 * Their files (release.yml: jobs `desktop` and `windows`; the watch APK from the `android` job,
 * attached only when the watch's code changed, packages/release/src/wear.ts)
 */
const PLATFORM_NAME: Record<Platform, RegExp> = {
  linux: /^ensydo-(\d+\.\d+\.\d+(?:\+\d+)?)-x86_64\.flatpak$/,
  windows: /^ensydo-(\d+\.\d+\.\d+(?:\+\d+)?)-x64-setup\.exe$/,
  wear: /^ensydo-(\d+\.\d+\.\d+(?:\+\d+)?)-[0-9a-f]{7,40}-wear\.apk$/,
};

interface Upstream {
  tag: string;
  published: string;
  /** `api`: GitHub's API URL of the asset, which a private repo's files are read through */
  assets: { name: string; size: number; url: string; api?: string }[];
}

/**
 * How long a read release list is used before asking again; longer without a token, as GitHub's
 * API then allows 60 calls an hour per address (and a server's address may be shared).
 */
const FRESH_MS = 60_000;
const FRESH_ANONYMOUS_MS = 5 * 60_000;
/** After a failure, the old list is served for this long at most */
const STALE_MS = 24 * 60 * 60_000;
const MAX_RELEASES = 50;

export const buildOf = (tag: string) => Number(/^android-(\d+)$/.exec(tag)?.[1]);

/**
 * A release's build: from an `android-<build>` tag, or the `ensydo-build: <n>` line of a version's
 * release (`v1.2.3`); NaN for anything else.
 */
export function releaseBuild(tag: string, body: unknown): number {
  if (/^android-\d+$/.test(tag)) return buildOf(tag);
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || typeof body !== 'string') return NaN;
  return Number(/^ensydo-build: (\d+)\s*$/m.exec(body)?.[1]);
}

/**
 * The phone's APK: `ensydo-<version>-<commit>-<variant>.apk` (release.yml); older ones were
 * `ensydo-<build>.apk`. Never the watch's `…-wear.apk` (see `isApk`).
 */
const APK_NAME = /^ensydo-(\d+\.\d+\.\d+(?:\+\d+)?)-([0-9a-f]{7,40})-[a-z]+\.apk$/;

export class Releases {
  private list: { at: number; releases: Upstream[] } | null = null;
  private pending: Promise<Upstream[]> | null = null;

  constructor(
    private readonly config: ReleasesConfig,
    /** This server's public URL, which the assets are served from */
    private readonly appUrl: URL,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private auth(): Record<string, string> {
    return this.config.token ? { authorization: `token ${this.config.token}` } : {};
  }

  /** The Android releases as `android-<build>`, newest first; throws when they can't be read at all. */
  private async upstream(): Promise<Upstream[]> {
    const now = this.now();
    const fresh = this.config.token ? FRESH_MS : FRESH_ANONYMOUS_MS;
    if (this.list && now - this.list.at < fresh) return this.list.releases;
    this.pending ??= this.read().finally(() => (this.pending = null));
    try {
      const releases = await this.pending;
      this.list = { at: this.now(), releases };
      return releases;
    } catch (err) {
      if (this.list && now - this.list.at < STALE_MS) return this.list.releases;
      throw err;
    }
  }

  private async read(): Promise<Upstream[]> {
    const res = await this.fetchFn(
      `${repoApi(this.config.repo)}/releases?per_page=${MAX_RELEASES}`,
      {
        headers: { accept: 'application/vnd.github+json', ...this.auth() },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) throw new Error(`releases: ${res.status}`);
    const body = (await res.json()) as {
      tag_name?: unknown;
      body?: unknown;
      draft?: unknown;
      prerelease?: unknown;
      published_at?: unknown;
      assets?: { name?: unknown; size?: unknown; browser_download_url?: unknown; url?: unknown }[];
    }[];
    if (!Array.isArray(body)) throw new Error('releases: not a list');
    const releases = body
      .flatMap((r) => {
        if (typeof r.tag_name !== 'string' || r.draft || r.prerelease) return [];
        const build = releaseBuild(r.tag_name, r.body);
        if (!Number.isFinite(build)) return [];
        const version = r.tag_name.startsWith('v');
        const assets = (r.assets ?? []).flatMap((a) =>
          typeof a.name === 'string' && typeof a.browser_download_url === 'string'
            ? [
                {
                  name: a.name,
                  size: Number(a.size) || 0,
                  url: a.browser_download_url,
                  ...(typeof a.url === 'string' ? { api: a.url } : {}),
                },
              ]
            : [],
        );
        // A version's release gets its APK a while after it's made (and none if that build failed).
        if (version && !assets.some(isApk)) return [];
        const published = typeof r.published_at === 'string' ? r.published_at : '';
        return [{ tag: `android-${build}`, version, published, assets }];
      })
      // Newest first; of a version's release and a per-commit one of the same build, the version's.
      .sort((a, b) => buildOf(b.tag) - buildOf(a.tag) || Number(b.version) - Number(a.version));
    return releases
      .filter((r, i) => i === 0 || r.tag !== releases[i - 1]!.tag)
      .map(({ tag, published, assets }) => ({ tag, published, assets }));
  }

  private asset(tag: string, a: Upstream['assets'][number]): AppAsset {
    const path = `/api/app/download/${encodeURIComponent(tag)}/${encodeURIComponent(a.name)}`;
    return { name: a.name, size: a.size, browser_download_url: new URL(path, this.appUrl).href };
  }

  /** The releases with their assets on this server, newest first, for the app's updater. */
  async releases(): Promise<AppRelease[]> {
    const page = new URL('/android', this.appUrl).href;
    return (await this.upstream()).map((r) => ({
      tag_name: r.tag,
      html_url: page,
      published_at: r.published,
      assets: r.assets.map((a) => this.asset(r.tag, a)),
    }));
  }

  /**
   * The newest release with an APK that this server runs the code of (`serverBuild`, its
   * build number, dev/build-number; releases are built from every push to main, the server only runs tagged ones,
   * and a newer app may need what the server doesn't have yet). When it runs none of them (or
   * doesn't know its build), the newest.
   */
  async latest(serverBuild: number): Promise<LatestApp | null> {
    const r = pick(await this.upstream(), isApk, serverBuild);
    if (!r) return null;
    const apk = r.assets.find(isApk)!;
    const name = APK_NAME.exec(apk.name);
    return {
      tag: r.tag,
      build: buildOf(r.tag),
      version: name?.[1] ?? null,
      commit: name?.[2] ?? null,
      apk: this.asset(r.tag, apk),
      published: r.published,
    };
  }

  /**
   * The newest release's file of a desktop app or the watch app, by the same rule as `latest` (the
   * apps talk to this server too); null when no release has one (yet: desktop apps are attached a
   * while after the APK; the watch app only to releases that changed it).
   */
  async file(platform: Platform, serverBuild: number): Promise<PlatformFile | null> {
    const named = (a: { name: string }) => PLATFORM_NAME[platform].test(a.name);
    const r = pick(await this.upstream(), named, serverBuild);
    if (!r) return null;
    const file = r.assets.find(named)!;
    return {
      tag: r.tag,
      version: PLATFORM_NAME[platform].exec(file.name)?.[1] ?? null,
      file: this.asset(r.tag, file),
      published: r.published,
    };
  }

  /** The asset from the repo, if a release in the list has it; null: no such asset. */
  async download(tag: string, name: string): Promise<Response | null> {
    const asset = (await this.upstream())
      .find((r) => r.tag === tag)
      ?.assets.find((a) => a.name === name);
    if (!asset) return null;
    // A private repo's files come only through the API (which redirects to the file, and fetch
    // drops the token on that other host); a public one's from their links.
    const api = this.config.token && asset.api;
    const res = await this.fetchFn(api || asset.url, {
      headers: { ...this.auth(), ...(api ? { accept: 'application/octet-stream' } : {}) },
      signal: AbortSignal.timeout(5 * 60_000),
    });
    if (!res.ok || !res.body) throw new Error(`asset ${tag}/${name}: ${res.status}`);
    const headers = new Headers({
      'content-type': contentType(name),
      'content-disposition': `attachment; filename="${name.replace(/["\\]/g, '')}"`,
      // A release's assets never change (a new build is a new tag).
      'cache-control': 'public, max-age=86400, immutable',
    });
    const length = res.headers.get('content-length');
    if (length) headers.set('content-length', length);
    return new Response(res.body, { headers });
  }
}

/** The phone's APK, not the watch's (`ensydo-<version>-<commit>-wear.apk`) */
const isApk = (a: { name: string }) => a.name.endsWith('.apk') && !a.name.endsWith('-wear.apk');

/**
 * The newest release with such an asset that the server runs the code of (`serverBuild`, see
 * `latest`); when it runs none of them (or doesn't know its build), the newest.
 */
function pick(
  releases: Upstream[],
  has: (a: { name: string }) => boolean,
  serverBuild: number,
): Upstream | undefined {
  const withIt = releases.filter((r) => r.assets.some(has));
  return (serverBuild > 0 && withIt.find((x) => buildOf(x.tag) <= serverBuild)) || withIt[0];
}

function contentType(name: string): string {
  if (name.endsWith('.apk')) return 'application/vnd.android.package-archive';
  if (name.endsWith('.json')) return 'application/json';
  if (name.endsWith('.zip')) return 'application/zip';
  if (name.endsWith('.flatpak')) return 'application/vnd.flatpak';
  if (name.endsWith('.exe')) return 'application/vnd.microsoft.portable-executable';
  return 'application/octet-stream';
}
