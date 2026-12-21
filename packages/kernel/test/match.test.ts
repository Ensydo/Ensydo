import { describe, expect, it } from 'vitest';
import {
  countHits,
  fold,
  folded,
  foldUmlauts,
  hasAll,
  oneEdit,
  queryWords,
  ranges,
  withTypos,
} from './internal';

/** Hits in [brackets], for reading */
const show = (text: string, query: string, typos = false) => {
  const words = typos ? withTypos(queryWords(query)) : queryWords(query);
  let out = '';
  let at = 0;
  for (const [a, b] of ranges(text, words)) {
    out += `${text.slice(at, a)}[${text.slice(a, b)}]`;
    at = b;
  }
  return out + text.slice(at);
};

describe('match', () => {
  it('folds case, accents, ß and umlauts', () => {
    expect(fold('Straße Café ÆØ')).toBe('strasse cafe aeo');
    expect(fold('Müll')).toBe('mull');
    expect(foldUmlauts('Müll Öl Bär')).toBe('muell oel baer');
    // Already decomposed (u + combining diaeresis), as some keyboards and pastes write it.
    expect(foldUmlauts('Müll')).toBe('muell');
    expect(foldUmlauts('Zoë')).toBe('zoe');
    expect(fold('ΟΔΟΣ')).toBe(fold('οδοσ'));
  });

  it('matches ß as ss and umlauts as ae/oe/ue, both ways', () => {
    const finds = (text: string, query: string) => hasAll(text, queryWords(query));
    expect(finds('Straße', 'strasse')).toBe(true);
    expect(finds('Strasse', 'Straße')).toBe(true);
    expect(finds('Müll rausbringen', 'muell')).toBe(true);
    expect(finds('Muell rausbringen', 'Müll')).toBe(true);
    expect(finds('Müll', 'mull')).toBe(true);
    expect(finds('Mull', 'müll')).toBe(true);
    expect(finds('Größe', 'groesse')).toBe(true);
    expect(finds('Ärger', 'aerger')).toBe(true);
    // Only where one side has the umlaut: "due" isn't "du".
    expect(finds('During the week', 'due')).toBe(false);
    expect(finds('Due today', 'during')).toBe(false);
  });

  it('marks what matched as written', () => {
    expect(show('Müll rausbringen', 'muell')).toBe('[Müll] rausbringen');
    expect(show('Müll rausbringen', 'mu')).toBe('[Mü]ll rausbringen');
    expect(show('Große Straße', 'strasse gro')).toBe('[Gro]ße [Straße]');
    expect(show('Muell und Müll', 'müll')).toBe('[Muell] und [Müll]');
    expect(show('Report the port', 'port')).toBe('Re[port] the [port]');
    expect(show('Müll', 'muell')).toBe('[Müll]');
  });

  it('allows one typo in long words, against the start of a word', () => {
    expect(oneEdit('meeting', 'meetnig')).toBe(true);
    expect(oneEdit('meeting', 'meting')).toBe(true);
    expect(oneEdit('meeting', 'meeeting')).toBe(true);
    expect(oneEdit('meeting', 'meetinx')).toBe(true);
    expect(oneEdit('meeting', 'mteeign')).toBe(false);
    const typo = (text: string, query: string) => hasAll(text, withTypos(queryWords(query)));
    expect(typo('Team meeting tomorrow', 'meetnig')).toBe(true);
    expect(typo('Team meetings tomorrow', 'meetnig')).toBe(true);
    expect(typo('Team meeting', 'mteeign')).toBe(false);
    expect(typo('Dentist appointment', 'apointment')).toBe(true);
    expect(typo('Dentist appointment', 'appointmnet')).toBe(true);
    // Short words need to match as typed.
    expect(typo('Call Mum', 'mun')).toBe(false);
    // Against a word's start, not inside one.
    expect(typo('Prereport', 'repotr')).toBe(false);
    expect(show('Team meetings tomorrow', 'meetnig', true)).toBe('Team [meeting]s tomorrow');
  });

  it('folds non-ASCII runs as folding the whole text did', () => {
    // The fold before X5I8Y5Dw, over the whole text at once
    const LETTERS: Record<string, string> = {
      ß: 'ss',
      æ: 'ae',
      œ: 'oe',
      ø: 'o',
      ł: 'l',
      đ: 'd',
      ς: 'σ',
    };
    const whole = (s: string, digraphs: boolean) => {
      let d = s.normalize('NFKD');
      if (digraphs) d = d.replace(/([aou])\u0308/gi, '$1e');
      return d
        .toLowerCase()
        .replace(/\p{M}/gu, '')
        .replace(/[ßæœøłđς]/g, (c) => LETTERS[c]!);
    };
    const texts = [
      'Straße Café ÆØ — done → next',
      'Mu\u0308ll und Mu\u0308\u0301ll, ÖL, Bär',
      'ΟΔΟΣ οδός',
      'ﬁle ½ ² Ⅻ',
      'emoji 🎉 then Zoë and Ǖber',
      'Ünïcödé at the start, an ä at the end ä',
      'plain ascii only',
      'u\u0308',
      '\u0308 alone, and o\u0323\u0308',
    ];
    for (const text of texts) {
      expect(fold(text), text).toBe(whole(text, false));
      expect(foldUmlauts(text), text).toBe(whole(text, true));
    }
  });

  it('finds a single character only where a word starts', () => {
    const finds = (text: string, query: string) => hasAll(text, queryWords(query));
    expect(finds('Report the bug', 'r')).toBe(true);
    expect(finds('Report the bug', 'p')).toBe(false);
    expect(finds('the (port)', 'p')).toBe(true);
    expect(finds('Ärger', 'ä')).toBe(true);
    expect(finds('Bär', 'ä')).toBe(false);
    expect(finds('Ergebnis 2026', '2')).toBe(true);
    expect(finds('Ergebnis 2026', '6')).toBe(false);
    // Two letters or more: anywhere, as before.
    expect(finds('Report the bug', 'po')).toBe(true);
    expect(show('Report the port', 'p')).toBe('Report the [p]ort');
    expect(show('Report the port', 'r p')).toBe('[R]eport the [p]ort');
  });

  it('counts the places words are in, overlapping ones once, up to a cap', () => {
    const count = (text: string, query: string, cap?: number) =>
      countHits(folded(text), queryWords(query), cap);
    expect(count('port report sport', 'port')).toBe(3);
    expect(count('port report sport', 'por ort')).toBe(3);
    expect(count('Müll und Muell', 'muell')).toBe(2);
    expect(count('Müll', 'mu')).toBe(1);
    expect(count('a a a a a a', 'a', 4)).toBe(4);
    expect(count('nothing here', 'port')).toBe(0);
    // From an offset on (a task's text after its title)
    expect(countHits(folded('port | port port'), queryWords('port'), 99, 5)).toBe(2);
  });
});
