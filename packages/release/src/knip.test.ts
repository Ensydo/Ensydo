import { describe, expect, it } from 'vitest';
import { findings, problems } from './knip.ts';

const issue = (file: string, kinds: Record<string, unknown>) => ({
  file,
  exports: [],
  types: [],
  files: [],
  dependencies: [],
  ...kinds,
});

describe('knip', () => {
  it("lists every finding of knip's report", () => {
    const report = {
      issues: [
        issue('a.ts', { exports: [{ name: 'x' }, { name: 'y' }], files: [{ name: 'a.ts' }] }),
        issue('p.ts', { duplicates: [[{ name: 'A' }, { name: 'B' }]] }),
        issue('n.ts', { namespaceMembers: { checks: [{ name: 'same' }] } }),
        issue('package.json', { devDependencies: [{ name: 'left-pad' }] }),
      ],
    };
    expect(findings(report)).toEqual([
      'exports: a.ts: x',
      'exports: a.ts: y',
      'files: a.ts: a.ts',
      'duplicates: p.ts: A = B',
      'namespaceMembers: n.ts: same',
      'devDependencies: package.json: left-pad',
    ]);
    expect(findings({})).toEqual([]);
  });

  it('fails on any unused file or dependency', () => {
    expect(problems(['files: a.ts: a.ts'], { exports: 0 })).toEqual(['files: a.ts: a.ts']);
    expect(problems(['dependencies: package.json: x'], {})).toEqual([
      'dependencies: package.json: x',
    ]);
  });

  it('passes pinned kinds at their pin', () => {
    expect(problems(['exports: a.ts: x', 'exports: a.ts: y'], { exports: 2, types: 0 })).toEqual(
      [],
    );
  });

  it('names the new ones when a pinned kind grows', () => {
    const out = problems(['exports: a.ts: x', 'exports: b.ts: z'], { exports: 1 });
    expect(out.slice(0, 2)).toEqual(['exports: a.ts: x', 'exports: b.ts: z']);
    expect(out[2]).toMatch(/unused exports: 2, more than 1/);
  });

  it('asks for a lower pin when a pinned kind shrinks', () => {
    expect(problems([], { exports: 3 })).toEqual([
      'unused exports: 0, fewer than 3: lower PINS.exports in packages/release/src/knip.ts to 0',
    ]);
  });
});
