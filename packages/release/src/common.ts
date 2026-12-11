/**
 * What the release steps share: a release as play.ts and wear.ts read it (GitHub's, cut to the
 * fields they use), the retry rules of API calls, a step's refusal, version order.
 */

export interface Asset {
  id: number;
  name: string;
  /** Where its bytes are (with the token) */
  browser_download_url?: string;
}
export interface Release {
  id: number;
  tag_name: string;
  name: string;
  body: string;
  prerelease: boolean;
  assets: Asset[];
}

/** Answers worth another try: 401 now and then to a good token, 408, 429 and 5xx. */
export const transient = (status: number) =>
  status === 401 || status === 408 || status === 429 || status >= 500;

/** The wait before try `n` (1-based): 2 s, doubling, at most 60 s. */
export const backoff = (n: number) => Math.min(60_000, 2_000 * 2 ** (n - 1));

/** A step that refuses: its message is the reason, shown as the job's last line. */
export class Refused extends Error {}

/** Whether version a is newer than b (dotted numbers). */
export function newer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}
