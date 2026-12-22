import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// The steps of native-inspect.yml (apps/android/native/inspect): read and checked before the emulator boots.
const inspect = join(import.meta.dirname, '../../../apps/android/native/inspect');
const dir = mkdtempSync(join(tmpdir(), 'native-inspect-'));
afterAll(() => rmSync(dir, { recursive: true }));

const python = (script: string, ...args: string[]) =>
  spawnSync('python3', [join(inspect, script), ...args], { encoding: 'utf8' });
const file = (text: string) => {
  const path = join(dir, 'input');
  writeFileSync(path, text);
  return path;
};

describe('the inspection steps', () => {
  it.each(readdirSync(join(inspect, 'steps')))('%s holds steps that exist', (name) => {
    const { status, stdout } = python('words.py', join(inspect, 'steps', name));
    expect(stdout).toBe('');
    expect(status).toBe(0);
  });

  it.each([
    'tap',
    'tap row:Call the dentist',
    'tap about-version 20',
    'see Nope 5s',
    "see zzz 'cli[$(id)]'",
    'finger move 6%,6% 0800',
    'back-start 45',
    'fill card-title "Milk & eggs"',
    'type "$(id)"',
    'other login',
    "tap ~Don't",
    'fly',
  ])('refuses %s', (step) => {
    expect(python('words.py', file(step)).status).toBe(1);
  });

  it('splits quotes, keeps an empty word and expands nothing', () => {
    const steps = file(
      '# a comment\nfill card-title ""\nother add "Käse $HOME" --list Groceries\n',
    );
    expect(python('words.py', steps, '1').stdout).toBe('');
    expect(python('words.py', steps, '2').stdout).toBe('fill\0card-title\0\0');
    expect(python('words.py', steps, '3').stdout).toBe(
      'other\0add\0Käse $HOME\0--list\0Groceries\0',
    );
  });
});

describe('where a step points', () => {
  const row = (id: string, top: number) =>
    `<node resource-id="task-${id}" bounds="[0,${top}][100,${top + 20}]"><node text="Milk &amp; eggs" bounds="[10,${top}][50,${top + 20}]" /></node>`;
  const at = (where: string) =>
    python(
      'at.py',
      file(row('a', 0) + row('b', 40)),
      '100',
      '200',
      '50',
      '50',
      where,
    ).stdout.trim();

  it.each([
    ['row:Milk & eggs', '50 10'],
    ['row:Milk & eggs[2]', '50 50'],
    ['row:Milk & eggs[3]', ''],
    ['~& eggs[2]', '30 50'],
    ['row:Milk & eggs@10%,50%', '10 10'],
    ['+10%,-5%', '60 40'],
  ])('%s is at "%s"', (where, place) => {
    expect(at(where)).toBe(place);
  });
});
