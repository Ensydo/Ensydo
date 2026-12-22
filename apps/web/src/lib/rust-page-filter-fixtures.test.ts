import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { fold, fuzzyMatches } from './fuzzy';

/**
 * Vectors for the Rust core's page filter (`crates/ensydo-core/src/screens/list_filter.rs`
 * `PageQuery` and `fold`, `tests/screens_page_filter.rs`): the web's real `fuzzyMatches` and
 * `fold` on each case.
 *
 * After changing them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-page-filter` in `apps/web`
 * (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/page-filter.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const CASES: [query: string, title: string, rest: string[]][] = [
  ['rpt', 'Write report', []],
  ['tpr', 'Write report', []],
  ['wrt rep', 'Write report', []],
  ['call report', 'Call mum', []],
  ['', 'Anything', []],
  ['   ', 'Anything', []],
  ['CAFE', 'Café Müller', []],
  ['müller', 'Cafe Muller', []],
  ['olkanne', 'Café', ['Bring the Ölkanne']],
  ['olknne', 'Café', ['Bring the Ölkanne']],
  ['mother', 'Call', ['', 'Family/Mother']],
  ['ölkannefamily', 'x', ['Ölkanne', 'family']],
  ['straße', 'Strasse', []],
  ['strasse', 'Straße', []],
  ['σας', 'ΣΑΣ', []],
  ['σασ', 'ΣΑΣ', []],
  ['i̇', 'İstanbul', []],
  ['ist', 'İstanbul', []],
  ['😀😀', 'a😀b😀c', []],
  ['😀😀😀', 'a😀b😀c', []],
  ['e\u0301', 'Résumé', []],
  ['resume cv', 'Résumé', ['My CV']],
  ['a\u3000b', 'ab', []],
  ['a\ufeffb', 'xaybz', []],
  ['ﬁle', 'ﬁle', []],
  ['fi', 'ﬁle', []],
];

describe('page filter fixtures', () => {
  it('match the file', () => {
    const now = CASES.map(([query, title, rest]) => ({
      query,
      title,
      rest,
      matches: fuzzyMatches(query, title, rest),
      folded: fold(title),
    }));
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
