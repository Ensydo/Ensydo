// The command list (commands.ts) is what `ensydo help` prints and the docs site's command
// reference shows: it must name every command run() takes and every flag it parses, and nothing
// that isn't there.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { options, run } from './cli';
import { ENV_PREFIX } from '@ensydo/kernel';
import { COMMAND_GROUPS, COMMAND_NOTES, commandSlug, flagsOf, helpText } from './commands';

const all = COMMAND_GROUPS.flatMap((g) => g.commands);
const source = readFileSync(new URL('./cli.ts', import.meta.url), 'utf8');
const dispatch = source.slice(source.indexOf('async function dispatch('));
/** The top-level commands: dispatch()'s cases (4 spaces in: its own switch), and `mcp` (main.ts). */
const cases = [
  ...new Set(
    [...dispatch.slice(0, dispatch.indexOf('\n}\n')).matchAll(/^ {4}case '([a-z-]+)':/gm)].map(
      (m) => m[1]!,
    ),
  ),
  'mcp',
];
const documented = new Set(all.map((c) => c.usage[0].split(' ')[0]!));

/**
 * The subcommands run() tells apart: `action === 'add'`, `args[0] !== 'add'`, and feedback's
 * own switch (6 spaces in).
 */
const actions = new Set(
  [
    ...source.matchAll(/\baction [!=]== '([a-z]+)'/g),
    ...source.matchAll(/\bargs\[0\] [!=]== '([a-z]+)'/g),
    ...source
      .slice(source.indexOf('async function feedback('), source.indexOf('async function dispatch('))
      .matchAll(/^ {6}case '([a-z]+)':/gm),
  ].map((m) => m[1]!),
);
const subcommands = new Set(
  all
    .map((c) => c.usage[0].split(' '))
    .flatMap((w) => (/^[a-z]+$/.test(w[1] ?? '') ? [w[1]!] : [])),
);

describe('the command list', () => {
  it('has every subcommand run() takes', () => {
    expect([...actions].filter((a) => !subcommands.has(a))).toEqual([]);
    expect([...subcommands].filter((a) => !actions.has(a))).toEqual([]);
  });

  it('imports nothing (the site reads it on its own) and uses the app prefix', () => {
    const own = readFileSync(new URL('./commands.ts', import.meta.url), 'utf8');
    expect(own).not.toMatch(/^import /m);
    expect(own).toContain(`const ENV = '${ENV_PREFIX}';`);
  });

  it('has every command run() takes', () => {
    expect(cases.filter((c) => !documented.has(c))).toEqual([]);
  });

  it('has only commands that exist', () => {
    expect([...documented].filter((c) => !cases.includes(c))).toEqual([]);
  });

  it('mentions every flag the CLI parses', () => {
    const mentioned = flagsOf(all);
    const missing = Object.keys(options).filter((o) => o !== 'help' && !mentioned.has(o));
    expect(missing).toEqual([]);
  });

  it('mentions only flags that exist', () => {
    const notes = flagsOf(COMMAND_NOTES.map((n) => ({ usage: [n], text: '' })));
    const known = (f: string) => f in options;
    expect([...flagsOf(all), ...notes].filter((f) => !known(f))).toEqual([]);
  });

  it('is what ensydo help prints', async () => {
    const out: string[] = [];
    const code = await run(['help'], {
      home: '/nowhere',
      fetch,
      out: (l) => out.push(l),
      err: () => {},
      password: () => Promise.reject(new Error('no')),
    });
    expect(code).toBe(0);
    expect(out.join('\n')).toBe(helpText());
    for (const c of all) expect(out.join('\n')).toContain(`ensydo ${c.usage[0]}`);
  });

  it('gives each command an anchor of its own words', () => {
    expect(commandSlug({ usage: ['agent add <name>'], text: '' })).toBe('agent-add');
    expect(commandSlug({ usage: ['ls [<list>] (every list in it)'], text: '' })).toBe('ls');
    expect(commandSlug({ usage: ['sync'], text: '' })).toBe('sync');
  });

  it('has every group on the docs page', () => {
    const page = readFileSync(
      new URL('../../site/src/content/docs/docs/cli/commands.mdx', import.meta.url),
      'utf8',
    );
    const missing = COMMAND_GROUPS.map((g) => g.title).filter(
      (title) => !page.includes(`## ${title}\n\n<CommandTable group="${title}" />`),
    );
    expect(missing).toEqual([]);
  });
});
