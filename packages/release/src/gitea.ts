import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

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
export interface Status {
  context: string;
  status: string;
  description: string;
  target_url: string;
  /** When it was set (ISO) */
  created_at?: string;
}
/** The state of a commit's CI run (ci.yaml's `CI / …` statuses). */
export type CiState = 'success' | 'failure' | 'pending' | 'missing';

/**
 * Answers worth another try: Gitea now and then answers 401 "invalid username, password or token"
 * to a good token (even in the middle of an ensydo-ship run), 500 with an empty body for an hour,
 * and 429/502–504 while restarting.
 */
export const transient = (status: number) =>
  status === 401 || status === 408 || status === 429 || status >= 500;

/** Requests that changed nothing when Gitea answered this (safe to send again). */
const refused = (status: number) => status === 401 || status === 429;

export interface RetryOpts {
  /** How long to wait between tries in all, in ms (default 30 min, like the bash ensydo-ship). */
  retryFor?: number;
  /** For tests: the fetch and the wait between tries. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
}

/** The wait before try `n` (1-based): 2 s, doubling, at most 60 s. */
export const backoff = (n: number) => Math.min(60_000, 2_000 * 2 ** (n - 1));

/**
 * Gitea's API for one repo (`api`: …/api/v1/repos/<owner>/<repo>). With `dry`, writes are only
 * logged (to try a step against the real repo).
 */
export class Gitea {
  readonly api: string;
  readonly web: string;
  private token: string;
  private dry: boolean;
  private log: (line: string) => void;
  private retryFor: number;
  private fetch: typeof fetch;
  private sleep: (ms: number) => Promise<unknown>;

  constructor(
    api: string,
    token: string,
    opts: { dry?: boolean; log?: (line: string) => void } & RetryOpts = {},
  ) {
    this.api = api.replace(/\/$/, '');
    this.web = this.api.replace('/api/v1/repos', '');
    this.token = token;
    this.dry = !!opts.dry;
    this.log = opts.log ?? ((l) => console.error(l));
    this.retryFor = opts.retryFor ?? 30 * 60_000;
    this.fetch = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? delay;
  }

  /**
   * One request, tried again with backoff (`backoff`, for `retryFor`) on a network error or an
   * answer in `transient`. Reads (GET) always; writes on 401/429 (Gitea refused them), and on a 5xx or
   * a dropped connection only with `happened`: such a write may have gone through, so it is asked
   * after each wait, and a yes counts as done (an empty answer). `ok` lists further accepted
   * statuses.
   */
  private async call(
    method: string,
    path: string,
    body?: string | FormData,
    json = false,
    { ok = [], happened }: { ok?: number[]; happened?: () => Promise<boolean> } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `token ${this.token}` };
    if (json) headers['Content-Type'] = 'application/json';
    let waited = 0;
    for (let n = 1; ; n++) {
      let error: string;
      let status = 0;
      try {
        const res = await this.fetch(this.api + path, { method, headers, body });
        if (res.ok || ok.includes(res.status)) return res;
        const text = (await res.text()).slice(0, 300);
        status = res.status;
        error = `${method} ${path}: ${status} ${text}`;
        if (!transient(status)) throw new Error(error);
      } catch (err) {
        if (status) throw err;
        error = `${method} ${path}: ${err instanceof Error ? err.message : String(err)}`;
      }
      const wait = backoff(n);
      const safe = method === 'GET' || refused(status);
      if ((!safe && !happened) || waited + wait > this.retryFor) throw new Error(error);
      this.log(`${error.split('\n')[0]!.trim()}; trying again in ${wait / 1000} s`);
      await this.sleep(wait);
      waited += wait;
      // Asked after the wait, so whatever the failed write did has had time to show.
      if (!safe && (await happened!())) return new Response(null, { status: 204 });
    }
  }

  /** A plain-text answer (a job's log). */
  async text(path: string): Promise<string> {
    return (await this.call('GET', path)).text();
  }

  async get<T>(path: string): Promise<T> {
    return (await (await this.call('GET', path)).json()) as T;
  }

  /** null when Gitea answers 404. */
  async find<T>(path: string): Promise<T | null> {
    const res = await this.call('GET', path, undefined, false, { ok: [404] });
    return res.status === 404 ? null : ((await res.json()) as T);
  }

  /**
   * A write; `data` is sent as JSON. Returns the answer's JSON (dry: `{id: 0}`; `{}` when
   * `happened` said a failed try went through). Without `happened` it isn't sent again after a 5xx
   * or a network error (see `call`).
   */
  async write<T = { id: number }>(
    method: string,
    path: string,
    data?: unknown,
    happened?: () => Promise<boolean>,
  ): Promise<T> {
    if (this.dry) {
      const shown = data && typeof data === 'object' ? { ...data, body: undefined } : data;
      this.log(`DRY: ${method} ${path}${shown === undefined ? '' : ' ' + JSON.stringify(shown)}`);
      return { id: 0 } as T;
    }
    const res = await this.call(
      method,
      path,
      data === undefined ? undefined : JSON.stringify(data),
      true,
      { happened },
    );
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  async upload(releaseId: number, file: string): Promise<void> {
    const name = basename(file);
    const path = `/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`;
    if (this.dry) return this.log(`DRY: POST ${path} (${file})`);
    const form = new FormData();
    form.append('attachment', await openAsBlob(file), name);
    await this.call('POST', path, form);
  }

  async statuses(sha: string): Promise<Status[]> {
    return (await this.get<{ statuses: Status[] | null }>(`/commits/${sha}/status`)).statuses ?? [];
  }

  /** A gate's commit status (`e2e`, `visual`), or null. */
  async status(sha: string, context: string): Promise<Status | null> {
    return (await this.statuses(sha)).find((s) => s.context === context) ?? null;
  }

  async ci(sha: string): Promise<CiState> {
    const st = (await this.statuses(sha))
      .filter((s) => s.context.startsWith('CI / '))
      .map((s) => s.status);
    if (!st.length) return 'missing';
    if (st.some((s) => s === 'failure' || s === 'error')) return 'failure';
    return st.every((s) => s === 'success') ? 'success' : 'pending';
  }

  async releases(): Promise<Release[]> {
    return this.get<Release[]>('/releases?limit=50');
  }

  release(tag: string): Promise<Release | null> {
    return this.find<Release>(`/releases/tags/${encodeURIComponent(tag)}`);
  }
}
