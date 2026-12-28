/**
 * GitHub's REST API in memory, behind a `fetch` (for github.test.ts and gh-release.test.ts): the
 * endpoints the release uses, with GitHub's quirks (422 for a ref or an asset name that exists,
 * uploads on their own host). `calls` records every request, `fail` makes the next ones fail.
 */
import type { GhAsset, GhJob, GhRelease, GhRun } from './github.ts';

export interface FakeRepo {
  /** `make_latest` as the last write set it (GitHub keeps it, its API shows it only as the `latest` release) */
  releases: (GhRelease & { make_latest?: string })[];
  /** refs/tags/x, refs/heads/y → sha */
  refs: Record<string, string>;
  runs: GhRun[];
  /** Run ID → its jobs */
  jobs: Record<number, GhJob[]>;
  /** Workflow files the repo has (`nightly.yml`) */
  workflows: string[];
}

/** A request's JSON, as the endpoints here read it. */
interface Body {
  tag_name: string;
  name: string;
  body: string;
  target_commitish: string;
  prerelease?: boolean;
  draft?: boolean;
  /** 'true', 'false' or 'legacy' (GitHub's own default) */
  make_latest?: string;
  ref: string;
  sha: string;
}

export function fakeGitHub(repo = 'o/r') {
  const state: FakeRepo = {
    releases: [],
    refs: {},
    runs: [],
    jobs: {},
    workflows: ['ci.yml', 'nightly.yml'],
  };
  const calls: string[] = [];
  /** Answers for the next requests (status, or 'network'), before the fake's own. */
  const fail: (number | 'network')[] = [];
  let nextId = 100;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
  const base = `/repos/${repo}`;

  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    calls.push(
      `${method} ${url.host === 'uploads.github.com' ? 'UPLOAD ' : ''}${url.pathname}${url.search}`,
    );
    const f = fail.shift();
    if (f === 'network') throw new TypeError('fetch failed');
    if (f) return json(f, { message: 'boom' });
    const body = (typeof init.body === 'string' ? JSON.parse(init.body) : {}) as Body;
    let p = url.pathname;
    if (!p.startsWith(base)) return json(404, { message: 'Not Found' });
    p = p.slice(base.length);
    const q = url.searchParams;
    let m: RegExpExecArray | null;
    if (p === '/releases' && method === 'GET') {
      const page = Number(q.get('page') ?? 1);
      const per = Number(q.get('per_page') ?? 30);
      return json(200, state.releases.slice((page - 1) * per, page * per));
    }
    if ((m = /^\/releases\/tags\/(.+)$/.exec(p))) {
      const r = state.releases.find((x) => x.tag_name === decodeURIComponent(m![1]!) && !x.draft);
      return r ? json(200, r) : json(404, { message: 'Not Found' });
    }
    if (p === '/releases' && method === 'POST') {
      // Drafts may share a tag name (they have no tag yet); a published release may not.
      if (!body.draft && state.releases.some((r) => r.tag_name === body.tag_name && !r.draft))
        return json(422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] });
      const r: GhRelease & { make_latest?: string } = {
        id: nextId++,
        tag_name: body.tag_name,
        name: body.name,
        body: body.body,
        prerelease: !!body.prerelease,
        draft: !!body.draft,
        target_commitish: body.target_commitish,
        assets: [],
        ...(body.make_latest ? { make_latest: body.make_latest } : {}),
      };
      state.releases.unshift(r);
      // A published release makes its tag when there's none yet; a draft has no tag.
      if (!r.draft) state.refs[`refs/tags/${body.tag_name}`] ??= body.target_commitish;
      return json(201, r);
    }
    if ((m = /^\/releases\/(\d+)$/.exec(p))) {
      const i = state.releases.findIndex((r) => r.id === Number(m![1]));
      if (i < 0) return json(404, { message: 'Not Found' });
      if (method === 'DELETE') {
        state.releases.splice(i, 1);
        return new Response(null, { status: 204 });
      }
      const r = state.releases[i]!;
      Object.assign(r, body);
      if (!r.draft) state.refs[`refs/tags/${r.tag_name}`] ??= r.target_commitish ?? '';
      return json(200, r);
    }
    if ((m = /^\/releases\/(\d+)\/assets$/.exec(p))) {
      const r = state.releases.find((x) => x.id === Number(m![1]));
      if (!r) return json(404, { message: 'Not Found' });
      if (method === 'GET') return json(200, r.assets);
      const name = q.get('name')!;
      if (r.assets.some((a) => a.name === name))
        return json(422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] });
      const id = nextId++;
      const a: GhAsset = {
        id,
        name,
        url: `https://api.github.com${base}/releases/assets/${id}`,
        browser_download_url: `https://github.com/${repo}/releases/download/${r.tag_name}/${name}`,
        state: 'uploaded',
      };
      r.assets.push(a);
      return json(201, a);
    }
    if ((m = /^\/releases\/assets\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      for (const r of state.releases) {
        const i = r.assets.findIndex((a) => a.id === id);
        if (i < 0) continue;
        if (method === 'DELETE') {
          r.assets.splice(i, 1);
          return new Response(null, { status: 204 });
        }
        if (method === 'PATCH') {
          if (r.assets.some((a) => a.name === body.name && a.id !== id))
            return json(422, { message: 'Validation Failed' });
          r.assets[i]!.name = body.name;
          return json(200, r.assets[i]);
        }
        return new Response(`bytes of ${r.assets[i]!.name}`, { status: 200 });
      }
      return json(404, { message: 'Not Found' });
    }
    if ((m = /^\/git\/ref\/(.+)$/.exec(p))) {
      const ref = `refs/${decodeURIComponent(m[1]!)}`;
      const s = state.refs[ref];
      return s
        ? json(200, { ref, object: { sha: s, type: 'commit' } })
        : json(404, { message: 'Not Found' });
    }
    if (p === '/git/refs' && method === 'POST') {
      if (state.refs[body.ref]) return json(422, { message: 'Reference already exists' });
      state.refs[body.ref] = body.sha;
      return json(201, { ref: body.ref, object: { sha: body.sha, type: 'commit' } });
    }
    if (p === '/actions/runs') {
      const h = q.get('head_sha');
      const ev = q.get('event');
      return json(200, {
        workflow_runs: state.runs.filter((r) => r.head_sha === h && (!ev || r.event === ev)),
      });
    }
    if ((m = /^\/actions\/runs\/(\d+)\/jobs$/.exec(p))) {
      const jobs = state.jobs[Number(m[1])] ?? [];
      return json(200, { total_count: jobs.length, jobs: jobs.slice(0, 100) });
    }
    if ((m = /^\/actions\/workflows\/([^/]+)\/runs$/.exec(p))) {
      const file = decodeURIComponent(m[1]!);
      if (!state.workflows.includes(file)) return json(404, { message: 'Not Found' });
      const runs = state.runs.filter(
        (r) =>
          r.path === `.github/workflows/${file}` &&
          r.event === q.get('event') &&
          r.status === 'completed',
      );
      return json(200, { workflow_runs: runs });
    }
    return json(404, { message: `fake: no ${method} ${p}` });
  };
  return { state, calls, fail, fetch: fetch as typeof globalThis.fetch };
}

/** A workflow run for the fake. */
export function run(o: Partial<GhRun> & { head_sha: string }): GhRun {
  return {
    id: 1,
    name: 'CI',
    path: '.github/workflows/ci.yml',
    event: 'push',
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-12-09T10:00:00Z',
    html_url: 'https://github.com/o/r/actions/runs/1',
    ...o,
  };
}
