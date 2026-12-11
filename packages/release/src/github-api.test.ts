import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  appJwt,
  appKey,
  BOT_APP_ID,
  githubRepoOf,
  gitAuthEnv,
  graphql,
  NO_TOKEN,
  parseRepo,
  rest,
  token,
  type TokenSources,
} from './github-api.ts';
import { fakeFetch } from './fake-fetch.ts';

describe('githubRepoOf', () => {
  it.each([
    ['https://github.com/Ensydo/Ensydo.git', 'Ensydo/Ensydo'],
    ['https://github.com/Ensydo/Ensydo', 'Ensydo/Ensydo'],
    ['https://x-access-token:abc@github.com/acme/widgets.git', 'acme/widgets'],
    ['git@github.com:Ensydo/Ensydo.git', 'Ensydo/Ensydo'],
    ['ssh://git@github.com/Ensydo/Ensydo', 'Ensydo/Ensydo'],
  ])('%s', (url, slug) => {
    const r = githubRepoOf(url)!;
    expect(`${r.owner}/${r.name}`).toBe(slug);
  });
  it('is null for other hosts', () => {
    expect(githubRepoOf('https://git.example.org/someone/ensydo.git')).toBeNull();
    expect(githubRepoOf('https://github.com.evil.example/a/b')).toBeNull();
  });
  it('parseRepo takes owner/name only', () => {
    expect(parseRepo('acme/widgets')).toEqual({
      owner: 'acme',
      name: 'widgets',
    });
    expect(() => parseRepo('https://github.com/a/b')).toThrow(/owner\/name/);
  });
});

describe('the App token', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const dir = mkdtempSync(join(tmpdir(), 'gh-key-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('signs a JWT GitHub can check: RS256, the App as issuer, under 10 min, iat back 60 s', () => {
    const now = 1_765_000_000_000;
    const jwt = appJwt('42', pem, now);
    const [h, b, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    const body = JSON.parse(Buffer.from(b!, 'base64url').toString());
    expect(body).toEqual({ iss: '42', iat: now / 1000 - 60, exp: now / 1000 - 60 + 600 });
    expect(
      createVerify('RSA-SHA256')
        .update(`${h}.${b}`)
        .verify(publicKey, Buffer.from(s!, 'base64url')),
    ).toBe(true);
  });

  const sources = (over: Partial<TokenSources> = {}): TokenSources => ({
    env: {},
    helper: () => null,
    keyDir: join(dir, 'none'),
    ...over,
  });
  const repo = { owner: 'Ensydo', name: 'Ensydo' };

  it('takes ENSYDO_GH_TOKEN first, then the helper; GH_TOKEN only in CI', async () => {
    const { f, calls } = fakeFetch({});
    const at = 1_765_000_000_000;
    const e = sources({ env: { ENSYDO_GH_TOKEN: 'e', GH_TOKEN: 'g' }, helper: () => 'h' });
    expect(await token(f, repo, e, at)).toEqual({
      value: 'e',
      source: 'ENSYDO_GH_TOKEN',
      expiresAt: null,
    });
    const h = sources({ env: { GH_TOKEN: 'g' }, helper: () => 'h' });
    expect(await token(f, repo, h, at)).toEqual({
      value: 'h',
      source: 'ensydo-gh-token',
      expiresAt: at + 50 * 60_000,
    });
    // outside CI GH_TOKEN may be someone's own account
    await expect(token(f, repo, sources({ env: { GH_TOKEN: 'g' } }))).rejects.toThrow(NO_TOKEN);
    const ci = sources({ env: { GH_TOKEN: 'g', CI: 'true' } });
    expect((await token(f, repo, ci)).value).toBe('g');
    expect(calls).toEqual([]);
  });

  it('trades the App key for an installation token of the repo', async () => {
    const keyDir = join(dir, 'bot');
    mkdirSync(keyDir);
    writeFileSync(join(keyDir, 'ensydo-bot.2026-12-09.private-key.pem'), pem);
    expect(appKey(sources({ keyDir }))!.appId).toBe(BOT_APP_ID);
    writeFileSync(join(keyDir, 'app-id'), '7\n');
    const { f, calls } = fakeFetch({
      'GET /repos/Ensydo/Ensydo/installation': [200, { id: 99 }],
      'POST /app/installations/99/access_tokens': [
        201,
        { token: 'ghs_x', expires_at: '2026-12-09T20:00:00Z' },
      ],
    });
    expect(await token(f, repo, sources({ keyDir }))).toEqual({
      value: 'ghs_x',
      source: 'the App key (App 7)',
      expiresAt: Date.parse('2026-12-09T20:00:00Z'),
    });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /repos/Ensydo/Ensydo/installation',
      'POST /app/installations/99/access_tokens',
    ]);
    const jwt = calls[0]!.auth.replace('Bearer ', '');
    expect(JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()).iss).toBe('7');
  });

  it('says where the App is missing, and what to do without any token', async () => {
    const keyDir = join(dir, 'bot');
    const { f } = fakeFetch({});
    await expect(token(f, { owner: 'Ensydo', name: 'other' }, sources({ keyDir }))).rejects.toThrow(
      /isn't installed on Ensydo\/other: GET .* 404 Not Found/,
    );
    await expect(token(f, repo, sources())).rejects.toThrow(NO_TOKEN);
  });

  it('refuses to guess between two keys', () => {
    const keyDir = join(dir, 'two');
    mkdirSync(keyDir);
    writeFileSync(join(keyDir, 'a.pem'), pem);
    writeFileSync(join(keyDir, 'b.pem'), pem);
    expect(() => appKey(sources({ keyDir }))).toThrow(/ENSYDO_GH_APP_KEY/);
    expect(
      appKey(sources({ keyDir, env: { ENSYDO_GH_APP_KEY: join(keyDir, 'a.pem') } }))!.pem,
    ).toBe(pem);
  });
});

describe('calls', () => {
  it('rest throws the status and GitHub’s messages', async () => {
    const { f } = fakeFetch({
      'POST /repos/o/r/pulls': [
        422,
        { message: 'Validation Failed', errors: [{ message: 'A pull request already exists' }] },
      ],
    });
    await expect(rest(f, 't', 'POST', '/repos/o/r/pulls', {})).rejects.toThrow(
      'POST /repos/o/r/pulls: 422 Validation Failed; A pull request already exists',
    );
  });
  it('graphql throws on errors in a 200', async () => {
    const { f } = fakeFetch({ 'POST /graphql': [200, { errors: [{ message: 'nope' }] }] });
    await expect(graphql(f, 't', 'q')).rejects.toThrow('GraphQL: nope');
  });
});

describe('gitAuthEnv', () => {
  it('adds an auth header for github.com after the config entries already there, the token in no argument', () => {
    const env = gitAuthEnv('ghs_x', {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'a.b',
      GIT_CONFIG_VALUE_0: 'c',
    });
    expect(env.GIT_CONFIG_COUNT).toBe('2');
    expect(env.GIT_CONFIG_KEY_0).toBe('a.b');
    expect(env.GIT_CONFIG_KEY_1).toBe('http.https://github.com/.extraheader');
    expect(env.GIT_CONFIG_VALUE_1).toBe(
      `AUTHORIZATION: basic ${Buffer.from('x-access-token:ghs_x').toString('base64')}`,
    );
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
  });
});
