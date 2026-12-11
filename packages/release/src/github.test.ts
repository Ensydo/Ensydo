import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeGitHub } from './gh-fake.test-helper.ts';
import { GitHub, transientGh } from './github.ts';

const client = (f = fakeGitHub(), opts: { dry?: boolean } = {}) => {
  const logs: string[] = [];
  const gh = new GitHub('o/r', 'tok', {
    fetch: f.fetch,
    sleep: async () => {},
    log: (l) => logs.push(l),
    ...opts,
  });
  return { gh, f, logs };
};

const file = (name: string, content = name) => {
  const p = join(mkdtempSync(join(tmpdir(), 'gh-test-')), name);
  writeFileSync(p, content);
  return p;
};

describe('GitHub', () => {
  it('names the repo and refuses anything but owner/repo', () => {
    expect(new GitHub('Ensydo/Ensydo', 't').web).toBe('https://github.com/Ensydo/Ensydo');
    expect(() => new GitHub('https://github.com/o/r', 't')).toThrow(/owner\/repo/);
  });

  it('sends a Bearer token and the API version', async () => {
    let headers: Record<string, string> = {};
    const gh = new GitHub('o/r', 'tok', {
      fetch: (async (_u: string, init: RequestInit) => {
        headers = init.headers as Record<string, string>;
        return new Response('[]');
      }) as typeof fetch,
    });
    await gh.releases();
    expect(headers.Authorization).toBe('Bearer tok');
    expect(headers['X-GitHub-Api-Version']).toBe('2022-11-28');
  });

  it('tries a read again after a network error, a 5xx and a spent rate limit', async () => {
    const { gh, f, logs } = client();
    f.fail.push('network', 502);
    expect(await gh.releases()).toEqual([]);
    expect(logs).toHaveLength(2);
    expect(transientGh(403, new Headers({ 'x-ratelimit-remaining': '0' }))).toBe(true);
    expect(transientGh(403, new Headers({ 'x-ratelimit-remaining': '12' }))).toBe(false);
    expect(transientGh(401)).toBe(false);
  });

  it("doesn't send a write again on a 5xx unless it can tell it didn't go through", async () => {
    const { gh, f } = client();
    f.fail.push(500);
    await expect(gh.write('POST', '/releases', { tag_name: 'v1' })).rejects.toThrow(/500/);
    expect(f.state.releases).toEqual([]);
  });

  it('gives up on a 4xx at once', async () => {
    const { gh, f } = client();
    f.fail.push(401);
    await expect(gh.releases()).rejects.toThrow(/401/);
    expect(f.calls).toHaveLength(1);
  });

  it('pages through the releases', async () => {
    const { gh, f } = client();
    for (let i = 0; i < 130; i++)
      f.state.releases.push({
        id: i,
        tag_name: `v0.${i}.0`,
        name: '',
        body: '',
        prerelease: false,
        draft: false,
        assets: [],
      });
    expect(await gh.releases()).toHaveLength(130);
    expect(f.calls.filter((c) => c.includes('/releases?'))).toHaveLength(2);
  });

  it('finds a release by tag, or null', async () => {
    const { gh, f } = client();
    f.state.releases.push({
      id: 1,
      tag_name: 'v1.0.0',
      name: '',
      body: '',
      prerelease: false,
      draft: false,
      assets: [],
    });
    expect((await gh.release('v1.0.0'))?.id).toBe(1);
    expect(await gh.release('v2.0.0')).toBeNull();
  });

  describe('createTag', () => {
    it('makes the ref', async () => {
      const { gh, f } = client();
      expect(await gh.createTag('v1.0.0', 'a'.repeat(40))).toBe('made');
      expect(f.state.refs['refs/tags/v1.0.0']).toBe('a'.repeat(40));
    });
    it('takes the tag on the same commit as done (a rerun)', async () => {
      const { gh, f } = client();
      f.state.refs['refs/tags/v1.0.0'] = 'a'.repeat(40);
      expect(await gh.createTag('v1.0.0', 'a'.repeat(40))).toBe('there');
    });
    it('fails when the tag is on another commit', async () => {
      const { gh, f } = client();
      f.state.refs['refs/tags/v1.0.0'] = 'b'.repeat(40);
      await expect(gh.createTag('v1.0.0', 'a'.repeat(40))).rejects.toThrow(/on bbbbbbb/);
    });
    it('counts a 5xx after which the tag is there as done', async () => {
      const f = fakeGitHub();
      f.fail.push(502);
      // The fake made nothing on the 502; the ref shows up by the time it's asked again.
      const orig = f.fetch;
      let asked = 0;
      const gh2 = new GitHub('o/r', 't', {
        sleep: async () => {},
        log: () => {},
        fetch: (async (u: string, init?: RequestInit) => {
          if (String(u).includes('/git/ref/tags/') && asked++ === 0)
            f.state.refs['refs/tags/v1.0.0'] = 'a'.repeat(40);
          return orig(u, init);
        }) as typeof fetch,
      });
      expect(await gh2.createTag('v1.0.0', 'a'.repeat(40))).toBe('there');
      expect(f.state.refs['refs/tags/v1.0.0']).toBe('a'.repeat(40));
    });
  });

  it('uploads assets to the uploads host, renames and deletes them', async () => {
    const { gh, f } = client();
    f.state.releases.push({
      id: 7,
      tag_name: 'v1',
      name: '',
      body: '',
      prerelease: false,
      draft: false,
      assets: [],
    });
    const a = await gh.upload(7, file('x.apk'), 'tmp.x.apk');
    expect(f.calls.at(-1)).toBe('POST UPLOAD /repos/o/r/releases/7/assets?name=tmp.x.apk');
    await gh.renameAsset(a.id, 'x.apk');
    expect(f.state.releases[0]!.assets.map((x) => x.name)).toEqual(['x.apk']);
    await gh.deleteAsset(a.id);
    expect(f.state.releases[0]!.assets).toEqual([]);
  });

  it("a broken upload (not `uploaded`) doesn't count as there after a 5xx", async () => {
    const f = fakeGitHub();
    f.state.releases.push({
      id: 7,
      tag_name: 'v1',
      name: '',
      body: '',
      prerelease: false,
      draft: false,
      assets: [],
    });
    const orig = f.fetch;
    let n = 0;
    const gh = new GitHub('o/r', 't', {
      sleep: async () => {},
      log: () => {},
      retryFor: 5_000,
      fetch: (async (u: string, init?: RequestInit) => {
        if (init?.method === 'POST' && n++ === 0) {
          f.state.releases[0]!.assets.push({
            id: 1,
            name: 'x.apk',
            url: '',
            browser_download_url: '',
            state: 'starter',
          });
          return new Response('', { status: 502 });
        }
        return orig(u, init);
      }) as typeof fetch,
    });
    await expect(gh.upload(7, file('x.apk'))).rejects.toThrow(/: (502|422) /);
  });

  it('runs: the push and the merge queue runs, asked for by event', async () => {
    const { gh, f } = client();
    const s = 'a'.repeat(40);
    f.state.runs.push(
      {
        id: 1,
        name: 'CI',
        path: '.github/workflows/ci.yml',
        event: 'push',
        head_sha: s,
        status: 'completed',
        conclusion: 'success',
        created_at: '',
        html_url: '',
      },
      {
        id: 2,
        name: 'Bot',
        path: '.github/workflows/bot.yml',
        event: 'issues',
        head_sha: s,
        status: 'completed',
        conclusion: 'success',
        created_at: '',
        html_url: '',
      },
      {
        id: 3,
        name: 'CI',
        path: '.github/workflows/ci.yml',
        event: 'merge_group',
        head_sha: s,
        status: 'completed',
        conclusion: 'success',
        created_at: '',
        html_url: '',
      },
    );
    expect((await gh.runs(s)).map((r) => r.id)).toEqual([1, 3]);
  });

  it('downloads an asset through the API', async () => {
    const { gh, f } = client();
    f.state.releases.push({
      id: 7,
      tag_name: 'v1',
      name: '',
      body: '',
      prerelease: false,
      draft: false,
      assets: [],
    });
    const a = await gh.upload(7, file('b.aab'));
    const dir = mkdtempSync(join(tmpdir(), 'gh-dl-'));
    const out = await gh.download(a.url, dir, 'b.aab');
    expect(readFileSync(out, 'utf8')).toBe('bytes of b.aab');
  });

  it('dry: logs writes, sends none', async () => {
    const { gh, f, logs } = client(fakeGitHub(), { dry: true });
    await gh.write('POST', '/releases', { tag_name: 'v1', body: 'long text' });
    await gh.createTag('v1', 'a'.repeat(40));
    await gh.upload(1, '/x/y.apk');
    await gh.graphql('mutation { x }', { id: 1 });
    expect(f.calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
    expect(logs.join('\n')).toMatch(/DRY: POST \/releases \{"tag_name":"v1","body":"…"\}/);
    expect(logs).toHaveLength(4);
  });

  it('graphql: errors throw', async () => {
    const gh = new GitHub('o/r', 't', {
      fetch: (async () =>
        new Response(JSON.stringify({ errors: [{ message: 'nope' }] }))) as unknown as typeof fetch,
    });
    await expect(gh.graphql('mutation { x }', {})).rejects.toThrow(/nope/);
  });
});
