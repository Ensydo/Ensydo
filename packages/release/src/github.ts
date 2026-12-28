/**
 * GitHub's REST API for one repo, for the release workflow on GitHub Actions (P0eiKjae,
 * .github/workflows/release.yml; gh-release.ts drives it): Bearer tokens, tags as git refs, assets
 * on uploads.github.com, check state from workflow runs.
 * With `dry`, writes are only logged (the rehearsal's dry release, a try by hand).
 */
import { openAsBlob, createWriteStream } from 'node:fs';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { setTimeout as delay } from 'node:timers/promises';
import { backoff } from './common.ts';

export interface GhAsset {
  id: number;
  name: string;
  /** The API's URL of the asset: its bytes with `Accept: application/octet-stream` */
  url: string;
  browser_download_url: string;
  /** `uploaded` once its bytes are all there (a broken upload stays as `starter`) */
  state?: string;
}

export interface GhRelease {
  id: number;
  tag_name: string;
  name: string;
  body: string;
  prerelease: boolean;
  draft: boolean;
  /** The commit (or branch) its tag is made on when it's published; a draft has no tag yet */
  target_commitish?: string;
  assets: GhAsset[];
}

/** A workflow run, cut to what the release pick reads. */
export interface GhRun {
  id: number;
  /** The workflow's name (`CI`) */
  name: string;
  /** The workflow's file (`.github/workflows/ci.yml`) */
  path: string;
  event: string;
  head_sha: string;
  /** The branch it ran for (a push: the one pushed to) */
  head_branch?: string | null;
  /** queued, in_progress, completed, … */
  status: string;
  /** success, failure, cancelled, skipped, neutral, timed_out, action_required, … or null */
  conclusion: string | null;
  created_at: string;
  html_url: string;
}

/** A run's job, cut to the same. */
export interface GhJob {
  /** Its `name:`, else its key; in a called workflow `<caller> / <job>` */
  name: string;
  status: string;
  conclusion: string | null;
}

/**
 * Answers worth another try: 5xx, 429, and 403 when the rate limit ran out (GitHub answers that
 * with 403 and `x-ratelimit-remaining: 0`). A 401 is a real refusal.
 */
export const transientGh = (status: number, headers?: Headers) =>
  status === 408 ||
  status === 429 ||
  status >= 500 ||
  (status === 403 && headers?.get('x-ratelimit-remaining') === '0');

export interface GhOpts {
  dry?: boolean;
  log?: (line: string) => void;
  /** https://api.github.com (GHES: https://host/api/v3) */
  api?: string;
  /** https://uploads.github.com */
  uploads?: string;
  /** https://github.com */
  server?: string;
  /** How long to try again in all, ms (default 10 min) */
  retryFor?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
}

export class GitHub {
  readonly repo: string;
  /** The repo's web page */
  readonly web: string;
  readonly dry: boolean;
  private api: string;
  private uploads: string;
  private token: string;
  private log: (line: string) => void;
  private retryFor: number;
  private fetch: typeof fetch;
  private sleep: (ms: number) => Promise<unknown>;

  constructor(repo: string, token: string, opts: GhOpts = {}) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`not owner/repo: ${repo}`);
    this.repo = repo;
    this.token = token;
    this.dry = !!opts.dry;
    this.log = opts.log ?? ((l) => console.error(l));
    this.api = (opts.api ?? 'https://api.github.com').replace(/\/+$/, '');
    this.uploads = (opts.uploads ?? 'https://uploads.github.com').replace(/\/+$/, '');
    this.web = `${(opts.server ?? 'https://github.com').replace(/\/+$/, '')}/${repo}`;
    this.retryFor = opts.retryFor ?? 10 * 60_000;
    this.fetch = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? delay;
  }

  /** `/repos/<owner>/<repo>` + path, or an absolute URL as it is. */
  private url(path: string): string {
    return /^https?:\/\//.test(path) ? path : `${this.api}/repos/${this.repo}${path}`;
  }

  /**
   * One request, tried again with backoff on a network error or a transient answer (`transientGh`):
   * reads always, writes only with `happened`, which is asked after each wait whether the failed
   * try went through anyway (a yes counts as done: an empty 204). `ok`: further accepted statuses.
   */
  private async call(
    method: string,
    path: string,
    init: {
      body?: string | Blob;
      type?: string;
      accept?: string;
      ok?: number[];
      happened?: () => Promise<boolean>;
    } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: init.accept ?? 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (init.type) headers['Content-Type'] = init.type;
    const safe = method === 'GET';
    let waited = 0;
    for (let n = 1; ; n++) {
      let res: Response | null = null;
      let error = '';
      try {
        res = await this.fetch(this.url(path), { method, headers, body: init.body });
      } catch (err) {
        error = `${method} ${path}: ${err instanceof Error ? err.message : String(err)}`;
      }
      if (res) {
        if (res.ok || init.ok?.includes(res.status)) return res;
        error = `${method} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`;
        if (!transientGh(res.status, res.headers)) throw new Error(error);
      }
      const wait = backoff(n);
      if ((!safe && !init.happened) || waited + wait > this.retryFor) throw new Error(error);
      this.log(`${error.split('\n')[0]!.trim()}; trying again in ${wait / 1000} s`);
      await this.sleep(wait);
      waited += wait;
      if (!safe && (await init.happened!())) return new Response(null, { status: 204 });
    }
  }

  async get<T>(path: string): Promise<T> {
    return (await (await this.call('GET', path)).json()) as T;
  }

  /** null on 404. */
  async find<T>(path: string): Promise<T | null> {
    const res = await this.call('GET', path, { ok: [404] });
    return res.status === 404 ? null : ((await res.json()) as T);
  }

  /**
   * A write; `data` goes as JSON. Returns the answer's JSON (dry: `{id: 0}`, an empty answer `{}`).
   * `ok`: statuses that count as an answer rather than an error (their JSON is returned).
   */
  async write<T = { id: number }>(
    method: string,
    path: string,
    data?: unknown,
    { happened, ok }: { happened?: () => Promise<boolean>; ok?: number[] } = {},
  ): Promise<T> {
    if (this.dry) {
      const shown =
        data && typeof data === 'object' && 'body' in data ? { ...data, body: '…' } : data;
      this.log(`DRY: ${method} ${path}${shown === undefined ? '' : ' ' + JSON.stringify(shown)}`);
      return { id: 0 } as T;
    }
    const res = await this.call(method, path, {
      body: data === undefined ? undefined : JSON.stringify(data),
      type: 'application/json',
      happened,
      ok,
    });
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** Every release, newest first (up to 500). */
  async releases(): Promise<GhRelease[]> {
    const all: GhRelease[] = [];
    for (let page = 1; page <= 5; page++) {
      const batch = await this.get<GhRelease[]>(`/releases?per_page=100&page=${page}`);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  }

  /** The (published) release of a tag, or null. */
  release(tag: string): Promise<GhRelease | null> {
    return this.find<GhRelease>(`/releases/tags/${encodeURIComponent(tag)}`);
  }

  /** The drafts (GitHub lists them only to a token that may push), newest first. */
  async drafts(): Promise<GhRelease[]> {
    return (await this.releases()).filter((r) => r.draft);
  }

  /** The commit a tag names, or null (annotated tags are followed to theirs). */
  async tagSha(tag: string): Promise<string | null> {
    const ref = await this.find<{ object: { sha: string; type: string } }>(
      `/git/ref/tags/${encodeURIComponent(tag)}`,
    );
    if (!ref) return null;
    if (ref.object.type !== 'tag') return ref.object.sha;
    return (await this.get<{ object: { sha: string } }>(`/git/tags/${ref.object.sha}`)).object.sha;
  }

  /**
   * Tags `sha` as `tag` (a lightweight tag: a ref). The tag on this commit already (a rerun, or a
   * try GitHub answered with an error after it made the ref) counts as done; on another commit
   * it throws (another release took the version).
   */
  async createTag(tag: string, sha: string): Promise<'made' | 'there'> {
    const ours = async () => (await this.tagSha(tag)) === sha;
    const res = await this.write<{ ref?: string; message?: string }>(
      'POST',
      '/git/refs',
      { ref: `refs/tags/${tag}`, sha },
      { happened: ours, ok: [422] },
    );
    if (res.ref || this.dry) return 'made';
    if (await ours()) return 'there';
    const at = await this.tagSha(tag);
    throw new Error(
      `can't tag ${sha.slice(0, 7)} as ${tag}: ${at ? `it's on ${at.slice(0, 7)}` : res.message}`,
    );
  }

  /** Uploads a file as an asset of the release, under `name` (default the file's). */
  async upload(releaseId: number, file: string, name = basename(file)): Promise<GhAsset> {
    const path = `${this.uploads}/repos/${this.repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`;
    if (this.dry) {
      this.log(`DRY: POST …/releases/${releaseId}/assets?name=${name} (${file})`);
      return { id: 0, name, url: '', browser_download_url: '' };
    }
    // (Only a whole one: GitHub keeps a broken upload as an asset that isn't `uploaded`.)
    const there = async () =>
      (await this.get<GhAsset[]>(`/releases/${releaseId}/assets?per_page=100`)).some(
        (a) => a.name === name && a.state === 'uploaded',
      );
    const res = await this.call('POST', path, {
      body: await openAsBlob(file),
      type: 'application/octet-stream',
      happened: there,
    });
    if (res.status === 204) {
      const found = (await this.get<GhAsset[]>(`/releases/${releaseId}/assets?per_page=100`)).find(
        (a) => a.name === name && a.state === 'uploaded',
      );
      if (!found) throw new Error(`uploaded ${name}, but it isn't there`);
      return found;
    }
    return (await res.json()) as GhAsset;
  }

  async deleteAsset(id: number): Promise<void> {
    await this.write('DELETE', `/releases/assets/${id}`);
  }

  async renameAsset(id: number, name: string): Promise<void> {
    await this.write('PATCH', `/releases/assets/${id}`, { name });
  }

  /** Downloads an asset (its API `url`) into `dir` as `name`; returns the file. */
  async download(url: string, dir: string, name: string): Promise<string> {
    const res = await this.call('GET', url, { accept: 'application/octet-stream' });
    if (!res.body) throw new Error(`GET ${url}: no body`);
    const file = join(dir, name);
    await pipeline(Readable.fromWeb(res.body as WebStream), createWriteStream(file));
    return file;
  }

  /**
   * The workflow runs on a commit for its push and its merge queue run, newest first. By event:
   * every scheduled run and issue event lands on main's newest commit too, and would push them
   * off one page.
   */
  async runs(sha: string): Promise<GhRun[]> {
    const of = async (event: string) =>
      (
        await this.get<{ workflow_runs: GhRun[] }>(
          `/actions/runs?head_sha=${sha}&event=${event}&per_page=100`,
        )
      ).workflow_runs;
    return [...(await of('push')), ...(await of('merge_group'))];
  }

  /** The jobs of a run's newest attempt, those made so far; null when there are more than a page. */
  async jobs(run: number): Promise<GhJob[] | null> {
    const r = await this.get<{ total_count: number; jobs: GhJob[] }>(
      `/actions/runs/${run}/jobs?filter=latest&per_page=100`,
    );
    return r.jobs.length < r.total_count ? null : r.jobs;
  }

  /** A workflow's newest completed runs on main for an event (`schedule`), newest first. */
  async workflowRuns(file: string, event: string, count = 10): Promise<GhRun[]> {
    const r = await this.find<{ workflow_runs: GhRun[] }>(
      `/actions/workflows/${encodeURIComponent(file)}/runs?branch=main&event=${event}&status=completed&per_page=${count}`,
    );
    // (A typo would otherwise switch the hold off without a word.)
    if (!r) throw new Error(`no workflow ${file} in ${this.repo} (a file name like nightly.yml)`);
    return r.workflow_runs;
  }
}
