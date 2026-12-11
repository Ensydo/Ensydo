import { describe, expect, it } from 'vitest';
import { forgeOf, forgeUrl, teaTokenFor } from './forge.ts';

describe('forge', () => {
  it('reads a clone URL: API, web page and image name', () => {
    expect(forgeOf('https://git.example.org/Owner/ensydo.git\n')).toEqual({
      server: 'https://git.example.org',
      host: 'git.example.org',
      repo: 'Owner/ensydo',
      web: 'https://git.example.org/Owner/ensydo',
      api: 'https://git.example.org/api/v1/repos/Owner/ensydo',
      image: 'git.example.org/owner/ensydo',
    });
  });

  it('drops credentials and keeps a port', () => {
    const f = forgeOf('https://bot:secret@git.example.org:3000/o/r');
    expect(f.web).toBe('https://git.example.org:3000/o/r');
    expect(f.image).toBe('git.example.org:3000/o/r');
    expect(JSON.stringify(f)).not.toContain('secret');
  });

  it('maps ssh clone URLs to the https server', () => {
    expect(forgeOf('ssh://git@git.example.org:2222/o/r.git').api).toBe(
      'https://git.example.org/api/v1/repos/o/r',
    );
    expect(forgeOf('git@git.example.org:o/r.git').web).toBe('https://git.example.org/o/r');
    expect(() => forgeOf('file:///srv/o/r')).toThrow(/ENSYDO_FORGE/);
  });

  it('refuses a URL without owner and repo', () => {
    expect(() => forgeOf('https://git.example.org/')).toThrow(/not a repo URL/);
  });

  it('takes ENSYDO_FORGE, then CI, then the origin remote', () => {
    const origin = () => 'https://git.example.org/o/from-remote.git';
    expect(forgeUrl({ ENSYDO_FORGE: 'https://a.example/o/r' }, origin)).toBe(
      'https://a.example/o/r',
    );
    expect(
      forgeUrl({ GITHUB_SERVER_URL: 'https://ci.example/', GITHUB_REPOSITORY: 'o/r' }, origin),
    ).toBe('https://ci.example/o/r');
    expect(forgeUrl({ GITHUB_SERVER_URL: 'https://ci.example' }, origin)).toBe(origin());
  });

  it("finds the tea login of the forge's server, not another one", () => {
    const config = () =>
      [
        'logins:',
        '    - name: other',
        '      url: https://other.example',
        '      token: wrong',
        '    - name: ours',
        '      url: https://git.example.org',
        '      token: right',
      ].join('\n');
    expect(teaTokenFor('https://git.example.org', config)).toBe('right');
    expect(() => teaTokenFor('https://none.example', config)).toThrow(/no tea login/);
  });
});
