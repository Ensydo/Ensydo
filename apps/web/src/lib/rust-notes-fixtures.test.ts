import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { formatHlc, noteTasks, PAYLOAD_SCHEMA, project, type LocalRecord } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { arrangeNotes, defaultConfig, groupings, sortings, type ViewConfig } from './arrange';
import { notePreview } from './notes';

/**
 * Vectors for the Rust core's Notes view (`crates/ensydo-core/src/screens/notes.rs`,
 * `tests/screens_notes.rs`): the web's real `noteTasks` and `arrangeNotes` for every grouping
 * and sorting it offers, and `notePreview` on Markdown that tries its every rule.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-notes` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/notes.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const TODAY = '2026-12-15';
const NOW = Date.parse(`${TODAY}T12:00:00Z`);
const DAY = 86_400_000;

let seq = 0;
/** A record changed `ago` days before now (and a little later for each record) */
const record = (id: string, spaceId: string, payload: Record<string, unknown>, ago = 1) => ({
  id,
  spaceId,
  payload: {
    schema: PAYLOAD_SCHEMA,
    t: formatHlc({ wall: NOW - ago * DAY + 60_000 * ++seq, counter: 0, device: 'dev1' }),
    ...payload,
  },
});
const note = (id: string, ago: number, fields: Record<string, unknown> = {}, list = 'l') =>
  record(
    id,
    list,
    { type: 'item', fields: { kind: 'note', title: id, order: `a${seq}`, body: '', ...fields } },
    ago,
  );

const RECORDS = [
  record('u1', 'u1', {
    type: 'list',
    fields: { name: '', inbox: true, order: 'a', deletedAt: null },
  }),
  record('l', 'l', { type: 'list', fields: { name: 'Journal', order: 'a0', deletedAt: null } }),
  record('m', 'm', { type: 'list', fields: { name: 'Ideas', order: 'a1', deletedAt: null } }),
  record('old', 'old', {
    type: 'list',
    fields: { name: 'Old', order: 'a2', deletedAt: null, archivedAt: '2026-12-01T00:00:00.000Z' },
  }),
  note('today', 0, {
    title: 'Banana bread',
    body: '# Recipe\n\n- [x] flour\n- sugar',
    tags: ['Food'],
  }),
  note('yesterday', 1, { title: 'apple', priority: 2, body: 'Plain **bold** and `code`' }),
  note('six days', 6.9, { title: 'Écrire', tags: ['work'], body: '> quoted\n> more' }, 'm'),
  note('eight days', 8, { title: 'cherry', priority: 1, body: '```\ncode\n```\nafter' }),
  note('a month', 30, { title: 'date', tags: ['Food'] }, 'm'),
  note('pinned old', 40, { title: 'Pinned', pinnedAt: '2026-12-01T00:00:00.000Z' }),
  note('pinned new', 2, { title: 'pinned 2', pinnedAt: '2026-12-10T00:00:00.000Z' }, 'm'),
  note('inboxed', 3, { title: '' }, 'u1'),
  note('done', 0, { title: 'done note', completedAt: '2026-12-15T10:00:00.000Z' }),
  note('archived', 0, { title: 'in an archived list' }, 'old'),
  record('task', 'l', { type: 'item', fields: { kind: 'task', title: 'a task', order: 'z' } }),
];

/** Markdown for `notePreview`, each with the cases its rules tell apart */
const BODIES = [
  '',
  'one line',
  '\n\n  \nfirst\n\nsecond\nthird\nfourth',
  '# Title\n## Sub\n###### six\n####### seven\n#nospace',
  '> quote\n>> nested\n> # heading in a quote\n  > indented',
  '- item\n* star\n+ plus\n1. one\n2) two\n-nospace\n10. ten',
  '- [ ] open\n- [x] done\n- [X] Done\n- [x]nospace\n* [ ]  two spaces',
  '---\n***\n-----  \n--\n--- text\n```js\ncode\n```\n```a\rb',
  '**bold** and __under__ and *it* and _it_ and ~~gone~~ and `code`',
  '** not ** and *a * and * b* and **unclosed and `a`b` and ***three***',
  'snake_case_name and 2*3*4 and a__b__c',
  '![alt](img.png) and ![](x) and ![broken] and ![a](b and [link](https://x.org/a) text',
  '[safe](https://example.org) and [bad](javascript:alert(1)) and [x]',
  '  \t indented\r\nwindows line\r\n nbsp sep',
  'emoji 🎉 **🎉** _é_ and ä*b*c',
  '# \n- \n> \n1. \n',
  '24\\. Dec\n\\- x and \\# y\nz\\. B. \\+ and \\= and \\*',
  '*x* or *y* and _a_ and _b_ and `a` and `bc` and **a** and **b** and *a*b*',
];

const CONFIGS: (ViewConfig | null)[] = [null];
for (const group of groupings('notes'))
  for (const sort of sortings('notes'))
    for (const dir of ['asc', 'desc'] as const) CONFIGS.push({ group, sort, dir });

describe('notes.fixture.json', () => {
  it('holds the Notes view as the web lays it out', () => {
    const view = project(
      RECORDS.map(
        (r) =>
          ({
            ...r,
            keyId: `${r.spaceId}:1`,
            seq: 1,
            dirty: false,
            rev: 1,
            synced: null,
            pending: null,
          }) as unknown as LocalRecord,
      ),
    );
    const notes = noteTasks(view);
    const cases = CONFIGS.map((config) => ({
      config,
      groups: arrangeNotes(notes, config ?? defaultConfig('notes'), {
        lists: view.lists,
        today: TODAY,
        now: NOW,
      }).map((g) => ({ key: g.key, ids: g.tasks.map((t) => t.id) })),
    }));
    const previews = notes.map((t) => ({ id: t.id, lines: notePreview(t.body, 3) }));
    const bodies = BODIES.map((body) => ({
      body,
      one: notePreview(body, 1),
      three: notePreview(body, 3),
      all: notePreview(body, 100),
    }));
    const now = JSON.parse(
      JSON.stringify({ now: NOW, today: TODAY, records: RECORDS, cases, previews, bodies }),
    ) as unknown;
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
