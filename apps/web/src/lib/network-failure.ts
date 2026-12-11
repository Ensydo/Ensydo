/**
 * Whether an error is the network's, not the app's: offline, a name that doesn't resolve, a
 * request that ran out of time, or the server restarting (502/503/504 during a deploy). Reported
 * as warnings, so an error in the log is something to fix. Duck-typed: the page and the service
 * worker both use it, with their own copies of the error classes.
 */
export function isNetworkFailure(err: unknown): boolean {
  if (!(err instanceof Error) && !(err instanceof DOMException)) return false;
  const e = err as Error & { status?: unknown };
  if (e.name === 'TimeoutError' || e.name === 'AbortError' || e.name === 'NetworkError')
    return true;
  if (typeof e.status === 'number' && [502, 503, 504].includes(e.status)) return true;
  return NETWORK_MESSAGES.some((pattern) => pattern.test(e.message));
}

const NETWORK_MESSAGES = [
  /^Failed to fetch/,
  /^Load failed/,
  /^NetworkError when attempting to fetch/,
  /^The network connection was lost/,
  /signal timed out/,
  /Unable to resolve host/,
  /^HTTP 50[234]\b/,
];
