import { describe, expect, it } from 'vitest';
import {
  addressLike,
  anyAddress,
  findLinks,
  replaceLinks,
  replaceMarks,
  type LinkForm,
} from './text-marks';

const TOKENS = [
  '[',
  '![',
  ']',
  '](',
  '[a](b)',
  '(',
  ')',
  '*',
  '**',
  '***',
  '_',
  '__',
  '~~',
  '`',
  ' ',
  '\n',
  '\r',
  'a',
  'é',
  '!',
  '"',
  'http://x.y',
  'www.',
  '<',
  '>',
  '\\',
];

/** Short texts of these signs, always the same ones */
function* texts(count: number) {
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let k = 0; k < count; k++)
    yield Array.from({ length: 1 + random(14) }, () => TOKENS[random(TOKENS.length)]).join('');
}

/** What a regular expression alone finds, which is what's meant (only slow on some texts) */
const wrapped = (inside: string) => `{${inside}}`;

describe('links and marks in one pass', () => {
  it('finds the links an expression for them does', () => {
    const plain =
      /\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\b((?:https?:\/\/|www\.)[^\s<>]*[^\s<>.])/gi;
    const form: LinkForm = {
      address: addressLike(/((?:[^()\s]|\([^()\s]*\))+)\)/y),
      other: /\b(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.]/gi,
    };
    for (const text of texts(40_000)) {
      const found = [...findLinks(text, form)].map((l) => [
        l.index,
        text.slice(l.index, l.end),
        l.label,
        l.url ?? l.other?.[0],
      ]);
      const meant = [...text.matchAll(plain)].map((m) => [m.index, m[0], m[1], m[2] ?? m[3]]);
      expect(found, JSON.stringify(text)).toEqual(meant);
    }
  });

  it('writes links and pictures anew as an expression would', () => {
    const cases: [RegExp, LinkForm['pictures']][] = [
      [/\[([^\]]*)\]\([^)]*\)/g, undefined],
      [/!\[([^\]]*)\]\([^)]*\)/g, 'only'],
      [/!?\[([^\]]*)\]\([^)]*\)/g, 'too'],
    ];
    for (const text of texts(30_000))
      for (const [plain, pictures] of cases)
        expect(
          replaceLinks(text, { loose: true, pictures, address: anyAddress() }, wrapped),
          `${pictures} ${JSON.stringify(text)}`,
        ).toBe(text.replace(plain, '{$1}'));
  });

  it('writes marks anew as an expression would', () => {
    const word = (char: string) => !/[*\w]/.test(char);
    for (const text of texts(30_000)) {
      const at = JSON.stringify(text);
      expect(replaceMarks(text, { signs: ['**', '__'] }, wrapped), at).toBe(
        text.replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '{$2}'),
      );
      expect(
        replaceMarks(text, { signs: ['**', '__', '*', '_', '~~', '`'], long: true }, wrapped),
        at,
      ).toBe(text.replace(/(\*\*|__|\*|_|~~|`)(\S(?:.*?\S)?)\1/g, '{$2}'));
      expect(
        replaceMarks(text, { signs: ['*', '_'], after: word, before: word }, wrapped),
        at,
      ).toBe(text.replace(/(^|[^*\w])([*_])(?=\S)(.+?)(?<=\S)\2(?![*\w])/g, '$1{$3}'));
    }
  });

  it('leaves a mark as it is when it is told to', () => {
    expect(replaceMarks('**a** **b**', { signs: ['**'] }, (t) => (t === 'a' ? null : t))).toBe(
      '**a** b',
    );
  });
});
