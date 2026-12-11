import { describe, expect, it } from 'vitest';
import { parsePasted } from './pasted';

const now = new Date(2026, 9, 11, 10, 0);
const parse = (text: string) => parsePasted(text, now, 'en');
const shape = (text: string) =>
  parse(text).tasks.map((t) => ({
    title: t.title,
    parent: t.parentKey,
    section: t.section,
    done: !!t.completedAt,
  }));

/** Copied out of Obsidian (or Notion's "copy as Markdown"): title, sections, nested checkboxes */
const OBSIDIAN = `# Trip to Lisbon

## Before
- [ ] Book flights #travel
- [x] Renew passport
- [ ] Pack
    - [ ] Adapter
    - [ ] Sunscreen
        - [ ] SPF 50

## There
1. Tram 28
2. Pastéis de Belém tomorrow 3pm !high

---
`;

/** Apple Notes as plain text: no bullets, tabs for indentation, a blank line in between */
const NOTES = 'Groceries\n\tMilk\n\tEggs\n\nCall the plumber\r\nWater the plants every monday\n';

/** An email: quoted, with • bullets and two-space indentation */
const EMAIL = `> Hi, here's what's left:
>
> • Send the slides by friday
>   • Ask Ben for the figures
> • Book the room
`;

describe('parsePasted', () => {
  it('reads a Markdown note: title, sections, checkboxes and nesting', () => {
    const p = parse(OBSIDIAN);
    expect(p.title).toBe('Trip to Lisbon');
    expect(p.name).toBe('Trip to Lisbon');
    expect(p.sections).toEqual(['Before', 'There']);
    expect(shape(OBSIDIAN)).toEqual([
      { title: 'Book flights', parent: null, section: 'Before', done: false },
      { title: 'Renew passport', parent: null, section: 'Before', done: true },
      { title: 'Pack', parent: null, section: 'Before', done: false },
      { title: 'Adapter', parent: '2', section: 'Before', done: false },
      { title: 'Sunscreen', parent: '2', section: 'Before', done: false },
      { title: 'SPF 50', parent: '4', section: 'Before', done: false },
      { title: 'Tram 28', parent: null, section: 'There', done: false },
      { title: 'Pastéis de Belém', parent: null, section: 'There', done: false },
    ]);
  });

  it('reads each line like quick add: tags, priority, dates, repeats', () => {
    const p = parse(OBSIDIAN);
    expect(p.tasks[0]!.tags).toEqual(['travel']);
    expect(p.tasks[1]!.completedAt).toBe(now.toISOString());
    const pasteis = p.tasks.at(-1)!;
    expect(pasteis.priority).toBe(3);
    expect(pasteis.start).toEqual({ date: '2026-10-12', time: '15:00' });
    const plants = parse(NOTES).tasks.at(-1)!;
    expect(plants.title).toBe('Water the plants');
    expect(plants.repeat).toMatchObject({ freq: 'weekly', days: [1] });
  });

  it('reads plain text with tabs and blank lines', () => {
    const p = parse(NOTES);
    expect(p.title).toBeNull();
    expect(p.sections).toEqual([]);
    expect(shape(NOTES)).toEqual([
      { title: 'Groceries', parent: null, section: null, done: false },
      { title: 'Milk', parent: '0', section: null, done: false },
      { title: 'Eggs', parent: '0', section: null, done: false },
      { title: 'Call the plumber', parent: null, section: null, done: false },
      { title: 'Water the plants', parent: null, section: null, done: false },
    ]);
  });

  it('reads a quoted email with bullets', () => {
    expect(shape(EMAIL).map((t) => [t.title, t.parent])).toEqual([
      ["Hi, here's what's left:", null],
      ['Send the slides', null],
      ['Ask Ben for the figures', '1'],
      ['Book the room', null],
    ]);
    expect(parse(EMAIL).tasks[1]!.start?.date).toBe('2026-10-16');
  });

  it('keeps every heading as a section when no single one is on top', () => {
    const p = parse('# Work\n- a\n# Home\n- b');
    expect(p.title).toBeNull();
    expect(p.sections).toEqual(['Work', 'Home']);
    expect(p.tasks.map((t) => t.section)).toEqual(['Work', 'Home']);
  });

  it('a lone heading is a section, and a heading ends the subtasks above it', () => {
    const p = parse('## Today\n- a\n  - b\n## Later\n  - c');
    expect(p.title).toBeNull();
    expect(p.tasks.map((t) => [t.title, t.parentKey, t.section])).toEqual([
      ['a', null, 'Today'],
      ['b', '0', 'Today'],
      ['c', null, 'Later'],
    ]);
  });

  it('skips empty bullets, rules and empty input; #tag lines are tasks', () => {
    expect(parse('').tasks).toEqual([]);
    expect(parse('-\n* \n- [ ]\n***\n').tasks).toEqual([]);
    const t = parse('#errand Buy stamps').tasks;
    expect(t.map((x) => [x.title, x.tags])).toEqual([['Buy stamps', ['errand']]]);
  });

  it("reads other checkbox marks and keeps numbers that aren't numbering", () => {
    expect(
      shape('☐ open\n☑ done\n✅ also done\n[X] done too\n2024 taxes').map((t) => t.done),
    ).toEqual([false, true, true, true, false]);
    expect(parse('2024 taxes').tasks[0]!.title).toBe('2024 taxes');
  });

  it('a dedent between two levels goes under the nearest shallower line', () => {
    const p = parse('a\n    b\n  c');
    expect(p.tasks.map((t) => t.parentKey)).toEqual([null, '0', '0']);
  });
});
