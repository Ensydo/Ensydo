/** How long a page waits for /api/health before it sends its spans without a release */
const HEALTH_WAIT_MS = 10_000;

/** Calls `then` once the page is hidden or going away (its spans go out then, with keepalive) */
function whenHidden(then: () => void): () => void {
  const hidden = () => {
    if (document.visibilityState === 'hidden') then();
  };
  document.addEventListener('visibilitychange', hidden);
  addEventListener('pagehide', then);
  return () => {
    document.removeEventListener('visibilitychange', hidden);
    removeEventListener('pagehide', then);
  };
}

/**
 * The release a web page's build is from (0.677.0), for telemetry's `ensydo.release` resource
 * attribute; undefined when it can't tell. `service.version` is SvelteKit's `version`, the
 * build's time. Builds that know their release (`__APP_TAG__`: the Android app and its live
 * updates, the desktop apps) don't ask.
 *
 * An image is built once per commit and released by re-tagging it, so the release comes from the
 * server (/api/health), but only when the server's web build (`web`) is this page's `build`: the
 * service worker may still run an older one after a deploy.
 *
 * Telemetry waits for this before its first export (an async resource attribute): never longer
 * than `waitMs`, and not once the page is hidden or closing (the export on hiding must go out in
 * that event). A failed or odd answer is no release.
 */
export async function buildRelease(
  build: string,
  health: () => Promise<Response> = () => fetch('/api/health', { cache: 'no-store' }),
  waitMs = HEALTH_WAIT_MS,
  hidden: (then: () => void) => () => void = whenHidden,
): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  const gaveUp = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), waitMs);
    stop = hidden(() => resolve(undefined));
  });
  const asked = health()
    .then((r) => r.json() as Promise<{ version?: unknown; web?: unknown }>)
    .then((h) =>
      h.web === build && typeof h.version === 'string' && /^\d+\.\d+\.\d+$/.test(h.version)
        ? h.version
        : undefined,
    )
    .catch(() => undefined);
  try {
    return await Promise.race([asked, gaveUp]);
  } finally {
    clearTimeout(timer);
    stop?.();
  }
}
