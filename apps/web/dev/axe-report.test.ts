import { describe, expect, it } from 'vitest';
import { known, report, type AxeFinding, type Checked } from './axe-report';

const finding = (rule: string, impact: string, html: string[], targets = html.map(() => 'x')) =>
  ({ rule, impact, help: `${rule} help`, html, targets }) satisfies AxeFinding;

const shot = (name: string, theme: string, axe: AxeFinding[]): Checked => ({
  area: 'Lists',
  name,
  layout: 'phone',
  theme,
  axe,
});

const LIST = [
  { rule: 'color-contrast', task: 'T1' },
  { rule: 'aria-required-attr', html: 'data-testid="grip"', task: 'T2' },
];

describe('known', () => {
  it('covers a whole rule, or one rule on elements whose HTML or selector matches', () => {
    expect(known(finding('color-contrast', 'serious', ['<b>']), 0, LIST)?.task).toBe('T1');
    const f = finding(
      'aria-required-attr',
      'critical',
      ['<div data-testid="grip">', '<div role="x">', '<i>'],
      ['a', 'b', '#c[data-testid="grip"]'],
    );
    expect(known(f, 0, LIST)?.task).toBe('T2');
    expect(known(f, 1, LIST)).toBeUndefined();
    expect(known(f, 2, LIST)?.task).toBe('T2');
    expect(known(finding('label', 'critical', ['<input>']), 0, LIST)).toBeUndefined();
  });
});

describe('report', () => {
  it('fails only on serious and critical findings that are not known, naming the screen', () => {
    const r = report(
      [
        shot('a', 'light', [
          finding('label', 'critical', ['<input id="q">']),
          finding('region', 'moderate', ['<main>']),
          finding('color-contrast', 'serious', ['<p class="muted">']),
        ]),
      ],
      LIST,
    );
    expect(r.fails).toEqual([
      'critical label (label help)\n    <input id="q">\n    on phone/light Lists/a',
    ]);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[2]).toContain('[known: T1]');
  });

  it('lists an element once per rule with every screen it is on', () => {
    const f = finding('label', 'serious', ['<input   id="q"\n>']);
    const shots = ['a', 'b', 'c', 'd', 'e'].map((n) => shot(n, 'dark', [f]));
    const r = report(shots, LIST);
    expect(r.lines).toEqual([
      'serious label (label help)\n    <input id="q" >\n    on phone/dark Lists/a, phone/dark Lists/b, phone/dark Lists/c and 2 more',
    ]);
    expect(r.fails).toHaveLength(1);
    // Another rule on the same element is its own finding.
    expect(
      report([shot('a', 'light', [f, finding('name', 'minor', f.html)])], LIST).lines,
    ).toHaveLength(2);
  });

  it('shows at most 160 characters of an element', () => {
    const long = `<div class="${'x'.repeat(300)}">`;
    const [line] = report([shot('a', 'light', [finding('list', 'serious', [long])])], LIST).lines;
    expect(line!.split('\n')[1]!.trim()).toHaveLength(160);
  });
});
