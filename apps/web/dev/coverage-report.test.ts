import { describe, expect, it } from 'vitest';
import { coveredBytes, intervals } from '../e2e/coverage';
import { decodeMappings, e2eLines, rows, sourcePath, unitLines } from './coverage-report';

describe('coveredBytes', () => {
  it('lets the innermost range decide, whatever order V8 lists them in', () => {
    const c = coveredBytes(10, [
      { ranges: [{ startOffset: 2, endOffset: 4, count: 0 }] },
      { ranges: [{ startOffset: 0, endOffset: 10, count: 1 }] },
      { ranges: [{ startOffset: 3, endOffset: 4, count: 2 }] },
    ]);
    expect([...c]).toEqual([1, 1, 0, 1, 1, 1, 1, 1, 1, 1]);
  });

  it('is run-length coded as [start, end) pairs', () => {
    expect(intervals(new Uint8Array([1, 1, 0, 1, 0, 0, 1]))).toEqual([
      [0, 2],
      [3, 4],
      [6, 7],
    ]);
    expect(intervals(new Uint8Array(3))).toEqual([]);
  });
});

describe('decodeMappings', () => {
  it('reads columns, sources and lines, relative from segment to segment', () => {
    // Line 1: col 0 → src 0 line 0, col 4 → src 1 line 2; line 2: col 2 → src 1 line 3; one
    // segment without a source.
    expect(decodeMappings('AAAA,ICEA;EACA,C')).toEqual([
      [
        [0, 0, 0],
        [4, 1, 2],
      ],
      [[2, 1, 3]],
    ]);
  });
});

describe('sourcePath', () => {
  it('keeps the web app’s own files, relative to apps/web', () => {
    const script = '/_app/immutable/chunks/a.js';
    expect(sourcePath(script, '../../../../../../src/lib/drag.ts')).toBe('src/lib/drag.ts');
    expect(sourcePath(script, '../../../../../../src/routes/+page.svelte')).toBe(
      'src/routes/+page.svelte',
    );
    expect(sourcePath(script, '../../../../../../../../packages/kernel/src/x.ts')).toBeUndefined();
    expect(sourcePath(script, '../../../../node_modules/svelte/src/a.js')).toBeUndefined();
  });
});

describe('e2eLines and rows', () => {
  // Two generated lines; "AAAA" maps line 1 col 0 to src/a.ts line 1, "AACA" line 2 col 0 to
  // line 2, "IAAA" line 2 col 4 to line 2 too.
  const raw = {
    path: '/_app/immutable/chunks/a.js',
    source: 'f();\nif(x)g();',
    map: JSON.stringify({ sources: ['../../../../../../src/a.ts'], mappings: 'AAAA;AACA,IAAA' }),
    covered: [[0, 4]] as [number, number][],
  };

  it('counts a source line covered when code mapped to it ran', () => {
    const e = e2eLines([raw]).get('src/a.ts')!;
    expect([...e.all]).toEqual([1, 2]);
    expect([...e.hit]).toEqual([1]);
    // Code at the second line's column 4 ran too: line 2 is covered.
    const e2 = e2eLines([{ ...raw, covered: [[9, 12]] }]).get('src/a.ts')!;
    expect([...e2.hit]).toEqual([2]);
  });

  it('splits each file’s lines into unit only, e2e only, both and neither', () => {
    const unit = unitLines(
      {
        '/w/src/a.ts': {
          path: '/w/src/a.ts',
          statementMap: {
            0: { start: { line: 1 } },
            1: { start: { line: 2 } },
            2: { start: { line: 3 } },
          },
          s: { 0: 1, 1: 1, 2: 0 },
        },
        '/w/other/b.ts': { path: '/w/other/b.ts', statementMap: {}, s: {} },
      },
      '/w',
    );
    expect([...unit.keys()]).toEqual(['src/a.ts']);
    const e2e = e2eLines([{ ...raw, covered: [[0, 4]] }]);
    const [a, svelte] = rows(unit, e2e, ['src/a.ts', 'src/C.svelte']);
    expect(a).toMatchObject({
      lines: 3,
      unit: 2,
      e2e: 1,
      both: 1,
      unitOnly: 1,
      e2eOnly: 0,
      neither: 1,
      loaded: true,
    });
    expect(svelte).toMatchObject({ lines: 0, loaded: false });
  });
});
