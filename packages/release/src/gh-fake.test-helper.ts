/**
 * GitHub's REST API in memory, behind a `fetch` (for github.test.ts and gh-release.test.ts): the
 * endpoints the release uses, with GitHub's quirks (422 for a ref or an asset name that exists,
 * uploads on their own host). `calls` records every request, `fail` makes the next ones fail.
 */
import type { GhAsset, GhRelease, GhRun } from './github.ts';

export interface FakeRepo {
  default_branch: string;
  releases: GhRelease[];
  /** refs/tags/x, refs/heads/y → sha */
  refs: Record<string, string>;
  runs: GhRun[];
  /** branch → path → content */
  files: Record<string, Record<string, string>>;
  pulls: {
    number: number;
    node_id: string;
    html_url: string;
    head: string;
    base: string;
    title: string;
    body: string;
    assignees: string[];
  }[];
  automerge: string[];
  /** Workflow files the repo has (`nightly.yml`) */
  workflows: string[];
  /** Fail the auto-merge mutation with this message */
  automergeError?: string;
}

/** A request's JSON, as the endpoints here read it. */
interface Body {
  tag_name: string;
  name: string;
  body: string;
  target_commitish: string;
  prerelease?: boolean;
  ref: string;
  sha: string;
  branch: string;
  content: string;
  message: string;
  head: string;
  base: string;
  title: string;
  assignees: string[];
  variables: { id: string };
}

export function fakeGitHub(repo = 'o/r') {
  const state: FakeRepo = {
    default_branch: 'main',
    releases: [],
    refs: {},
    runs: [],
    files: { main: {} },
    pulls: [],
    automerge: [],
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
  const sha = (n: number) => n.toString(16).padStart(40, '0');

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
    if (url.host === 'api.github.com' && p === '/graphql') {
      if (state.automergeError) return json(200, { errors: [{ message: state.automergeError }] });
      state.automerge.push(body.variables.id);
      return json(200, { data: { enablePullRequestAutoMerge: { clientMutationId: null } } });
    }
    if (!p.startsWith(base)) return json(404, { message: 'Not Found' });
    p = p.slice(base.length);
    const q = url.searchParams;
    let m: RegExpExecArray | null;
    if (p === '' && method === 'GET') return json(200, { default_branch: state.default_branch });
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
      if (state.releases.some((r) => r.tag_name === body.tag_name))
        return json(422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] });
      const r: GhRelease = {
        id: nextId++,
        tag_name: body.tag_name,
        name: body.name,
        body: body.body,
        prerelease: !!body.prerelease,
        draft: false,
        assets: [],
      };
      state.releases.unshift(r);
      const t = `refs/tags/${body.tag_name}`;
      state.refs[t] ??= body.target_commitish;
      return json(201, r);
    }
    if ((m = /^\/releases\/(\d+)$/.exec(p))) {
      const i = state.releases.findIndex((r) => r.id === Number(m![1]));
      if (i < 0) return json(404, { message: 'Not Found' });
      if (method === 'DELETE') {
        state.releases.splice(i, 1);
        return new Response(null, { status: 204 });
      }
      Object.assign(state.releases[i]!, body);
      return json(200, state.releases[i]);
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
      if (body.ref.startsWith('refs/heads/'))
        state.files[body.ref.slice(11)] = { ...state.files[state.default_branch] };
      return json(201, { ref: body.ref, object: { sha: body.sha, type: 'commit' } });
    }
    if ((m = /^\/contents\/(.+)$/.exec(p))) {
      const path = decodeURIComponent(m[1]!);
      const branch = method === 'GET' ? (q.get('ref') ?? state.default_branch) : body.branch;
      const files = state.files[branch];
      if (!files) return json(404, { message: 'No commit found for the ref' });
      const blob = (c: string) => sha(c.length * 7919 + c.charCodeAt(c.length - 1));
      if (method === 'GET') {
        const c = files[path];
        return c === undefined
          ? json(404, { message: 'Not Found' })
          : json(200, { content: Buffer.from(c).toString('base64'), sha: blob(c) });
      }
      if (body.sha !== blob(files[path] ?? '')) return json(409, { message: 'sha mismatch' });
      files[path] = Buffer.from(body.content, 'base64').toString('utf8');
      return json(200, { commit: { message: body.message } });
    }
    if (p === '/pulls' && method === 'GET') {
      const head = q.get('head')!.split(':')[1];
      return json(
        200,
        state.pulls.filter((x) => x.head === head),
      );
    }
    if (p === '/pulls' && method === 'POST') {
      const n = state.pulls.length + 1;
      const pr = {
        number: n,
        node_id: `PR_${n}`,
        html_url: `https://github.com/${repo}/pull/${n}`,
        head: body.head,
        base: body.base,
        title: body.title,
        body: body.body,
        assignees: [],
      };
      state.pulls.push(pr);
      return json(201, pr);
    }
    if ((m = /^\/issues\/(\d+)\/assignees$/.exec(p))) {
      state.pulls[Number(m[1]) - 1]!.assignees.push(...body.assignees);
      return json(201, {});
    }
    if (p === '/actions/runs') {
      const h = q.get('head_sha');
      const ev = q.get('event');
      return json(200, {
        workflow_runs: state.runs.filter((r) => r.head_sha === h && (!ev || r.event === ev)),
      });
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
