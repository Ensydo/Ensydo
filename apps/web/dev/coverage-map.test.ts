import { describe, expect, it } from 'vitest';
import { apiRequest, functionBytes, intervals, topBytes, unpack } from '../e2e/coverage';
import { buildMap, depths, repoPath, runs } from './coverage-map';

// A module of 30 bytes: top-level code around two functions, f [5, 15) (called, with a block
// [8, 10) that didn't run) and g [18, 25) (never called).
const fns = [
  { ranges: [{ startOffset: 0, endOffset: 30, count: 1 }] },
  {
    ranges: [
      { startOffset: 5, endOffset: 15, count: 1 },
      { startOffset: 8, endOffset: 10, count: 0 },
    ],
  },
  { ranges: [{ startOffset: 18, endOffset: 25, count: 0 }] },
];

describe('the recorder (e2e/coverage.ts)', () => {
  it('counts only what ran inside a function for a spec', () => {
    expect(intervals(functionBytes(30, fns))).toEqual([
      [5, 8],
      [10, 15],
    ]);
  });

  it('marks the module’s top-level code, outside every function, called or not', () => {
    expect(intervals(topBytes(30, fns))).toEqual([
      [0, 5],
      [15, 18],
      [25, 30],
    ]);
  });

  it('packs a script’s bytes one bit each and back', () => {
    const bytes = new Uint8Array([1, 0, 1, 1, 0, 0, 0, 0, 1, 1]);
    const packed = new Uint8Array(2);
    for (let i = 0; i < bytes.length; i++) if (bytes[i]) packed[i >> 3]! |= 1 << (i & 7);
    expect([...unpack(packed, 10)]).toEqual([...bytes]);
  });

  it('keeps API requests by route, IDs as :x', () => {
    expect(apiRequest('GET', 'http://localhost:8080/api/spaces/AbC12xyz/members')).toBe(
      'GET /api/spaces/:x/members',
    );
    expect(apiRequest('POST', 'http://localhost:8080/api/auth/login?x=1')).toBe(
      'POST /api/auth/login',
    );
    expect(apiRequest('GET', 'http://localhost:8080/_app/immutable/a.js')).toBeUndefined();
  });
});

describe('repoPath', () => {
  const script = '/_app/immutable/chunks/a.js';
  it('resolves a map’s sources from the script’s folder in apps/web/build', () => {
    expect(repoPath(script, '../../../../src/lib/drag.ts')).toBe('apps/web/src/lib/drag.ts');
    expect(repoPath(script, '../../../../src/routes/+page.svelte')).toBe(
      'apps/web/src/routes/+page.svelte',
    );
    expect(repoPath(script, '../../../../../../packages/kernel/src/x.ts')).toBe(
      'packages/kernel/src/x.ts',
    );
  });
  it('leaves out dependencies and generated code', () => {
    expect(repoPath(script, '../../../../../../node_modules/.pnpm/svelte/a.js')).toBeUndefined();
    expect(repoPath(script, '../../../../.svelte-kit/generated/client/app.js')).toBeUndefined();
    expect(repoPath(script, '\0vite/preload')).toBeUndefined();
  });
});

describe('buildMap', () => {
  // A script mapping into two files: generated line 1 "abc();" → a.ts line 1 (top level),
  // line 2 "function f(){g()}" → a.ts line 3 at col 0 and b.svelte line 7 at col 13, line 3
  // "m();" → the message add_task's module.
  const source = 'abc();\nfunction f(){g()}\nm();';
  const map = JSON.stringify({
    sources: [
      '../../../../src/a.ts',
      '../../../../src/B.svelte',
      '../../../../src/lib/paraglide/messages/add_task.js',
    ],
    // line 1: [0, src 0, line 0]; line 2: [0, src 0, line 2], [13, src 1, line 6]; line 3: [0, src 2, line 0]
    mappings: 'AAAA;AAEA,aCIA;ACNA',
  });
  const raw = (specs: Record<string, [number, number][]>) => ({
    path: '/_app/immutable/chunks/x.js',
    source,
    map,
    top: [[0, 7] as [number, number]],
    // f (bytes 7–24) and, as if it were one, the message's call (25–29).
    fns: [
      [7, 24],
      [25, 29],
    ] as [number, number][],
    specs,
  });

  it('lists per line the specs that ran it, and per file those that loaded it', () => {
    // one.spec ran f's call to g (byte 20 = line 2 col 13); two.spec ran f's start (byte 7)
    // and m (byte 25) on another worker; three.spec only loaded the script.
    const m = buildMap(
      [
        raw({ 'one.spec.ts': [[20, 24]] }),
        raw({
          'two.spec.ts': [
            [7, 8],
            [25, 28],
          ],
          'three.spec.ts': [],
        }),
      ],
      [{ 'one.spec.ts': ['GET /api/me'] }, { 'one.spec.ts': ['GET /api/me', 'POST /api/x'] }],
      'c0ffee',
      '2026-11-04T00:00:00Z',
    );
    expect(m.specs).toEqual([
      'apps/web/e2e/one.spec.ts',
      'apps/web/e2e/three.spec.ts',
      'apps/web/e2e/two.spec.ts',
    ]);
    const set = (i: number) => m.sets[i]!.map((s) => m.specs[s]!.replace('apps/web/e2e/', ''));
    const a = m.files['apps/web/src/a.ts']!;
    expect(a.code).toEqual([
      [1, 1],
      [3, 3],
    ]);
    expect(a.top).toEqual([[1, 1]]);
    expect(a.hit.map(([from, to, s]) => [from, to, set(s)])).toEqual([[3, 3, ['two.spec.ts']]]);
    expect(set(a.loaded)).toEqual(['one.spec.ts', 'three.spec.ts', 'two.spec.ts']);
    const b = m.files['apps/web/src/B.svelte']!;
    expect(b.hit.map(([from, to, s]) => [from, to, set(s)])).toEqual([[7, 7, ['one.spec.ts']]]);
    // Messages by key, not as files.
    expect(set(m.messages.add_task!)).toEqual(['two.spec.ts']);
    expect(Object.keys(m.files)).not.toContain('apps/web/src/lib/paraglide/messages/add_task.js');
    expect(m.requests['apps/web/e2e/one.spec.ts']).toEqual(['GET /api/me', 'POST /api/x']);
  });

  it('takes a line’s specs from the deepest code on it anyone ran', () => {
    // One generated line: `x = h(() => y)` → src/c.ts line 1, the arrow (bytes 6–13) its own
    // function inside the component's (0–14). in.spec ran the arrow, mount.spec only the call.
    const one = (specs: Record<string, [number, number][]>) => ({
      path: '/_app/immutable/chunks/c.js',
      source: 'x = h(() => y)',
      map: JSON.stringify({ sources: ['../../../../src/c.ts'], mappings: 'AAAA,MAAA,MAAA' }),
      top: [],
      fns: [
        [0, 14],
        [6, 13],
      ] as [number, number][],
      specs,
    });
    const set = (m: ReturnType<typeof buildMap>) =>
      m.sets[m.files['apps/web/src/c.ts']!.hit[0]![2]]!.map((i) => m.specs[i]);
    expect(
      set(buildMap([one({ 'in.spec.ts': [[0, 14]], 'mount.spec.ts': [[0, 6]] })], [], 'c')),
    ).toEqual(['apps/web/e2e/in.spec.ts']);
    // Nobody ran the arrow: the line is the mount's.
    expect(set(buildMap([one({ 'mount.spec.ts': [[0, 6]] })], [], 'c'))).toEqual([
      'apps/web/e2e/mount.spec.ts',
    ]);
  });

  it('counts how deep in functions each segment is', () => {
    const segs = [0, 5, 7, 12, 20].map((at) => ({ at, depth: -1 }));
    depths(segs, [
      [4, 15],
      [6, 10],
      [6, 10],
    ]);
    expect(segs.map((s) => s.depth)).toEqual([0, 1, 2, 1, 0]);
  });

  it('writes lines as runs', () => {
    expect(runs([5, 1, 2, 3, 7, 6, 2])).toEqual([
      [1, 3],
      [5, 7],
    ]);
  });
});
