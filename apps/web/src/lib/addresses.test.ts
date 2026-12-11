import { describe, expect, it } from 'vitest';
import { isAddress, pathClass } from './addresses';

describe('isAddress', () => {
  it('takes the paths the app shows, not its start or the share target', () => {
    for (const p of ['/today', '/l/nc5HhW0p', '/t/iUai2eiN', '/l/abc/t/def', '/tag/a%20b', '/f/x'])
      expect(isAddress(p), p).toBe(true);
    for (const p of ['/', '/share', '/api/x', '/l/a/b', '/l/a:b', '/l/*', '/_app/immutable/x.js'])
      expect(isAddress(p), p).toBe(false);
    expect(isAddress(`/l/${'a'.repeat(300)}`)).toBe(false);
  });
});

describe('pathClass', () => {
  it('names the kind of address without its codes', () => {
    expect(pathClass('/')).toBe('root');
    expect(pathClass('/l/nc5HhW0p')).toBe('list');
    expect(pathClass('/t/iUai2eiN')).toBe('task');
    expect(pathClass('/l/abc/t/def')).toBe('task');
    expect(pathClass('/today')).toBe('view');
    expect(pathClass('/tag/work')).toBe('view');
    expect(pathClass('/settings/account')).toBe('other');
    expect(pathClass('/dev/motion')).toBe('other');
  });
});
