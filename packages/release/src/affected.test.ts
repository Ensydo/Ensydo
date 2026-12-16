import { describe, expect, it } from 'vitest';
import {
  backward,
  checkArg,
  declaresOnly,
  declarationAt,
  declarations,
  fragments,
  inertLines,
  literals,
  markupText,
  matches,
  messageKeys,
  parseDiff,
  requestMatches,
  routeAt,
  routes,
  sections,
  select,
  specStrings,
  summary,
  type CoverageMap,
  type Repo,
} from './affected.ts';

describe('parseDiff', () => {
  it('reads files, their status and the lines of each hunk', () => {
    const d = parseDiff(
      [
        'diff --git a/src/a.ts b/src/a.ts',
        'index 1..2 100644',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -3 +3,2 @@ ctx',
        '--- a comment that starts like a header',
        '+one',
        '+two',
        '@@ -10,0 +12 @@',
        '+added',
        '\\ No newline at end of file',
        'diff --git a/new.ts b/new.ts',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/new.ts',
        '@@ -0,0 +1 @@',
        '+x',
        'diff --git a/gone.ts b/gone.ts',
        'deleted file mode 100644',
        '@@ -1 +0,0 @@',
        '-y',
        'diff --git a/old.svelte b/moved.svelte',
        'similarity index 90%',
        'rename from old.svelte',
        'rename to moved.svelte',
        'diff --git a/i.png b/i.png',
        'Binary files a/i.png and b/i.png differ',
      ].join('\n'),
    );
    expect(d.map((f) => [f.status, f.oldPath, f.path, f.binary])).toEqual([
      ['M', 'src/a.ts', 'src/a.ts', false],
      ['A', '', 'new.ts', false],
      ['D', 'gone.ts', 'gone.ts', false],
      ['R', 'old.svelte', 'moved.svelte', false],
      ['M', 'i.png', 'i.png', true],
    ]);
    expect(d[0]!.hunks).toEqual([
      {
        oldStart: 3,
        oldLines: 1,
        newStart: 3,
        newLines: 2,
        removed: ['-- a comment that starts like a header'],
        added: ['one', 'two'],
      },
      { oldStart: 10, oldLines: 0, newStart: 12, newLines: 1, removed: [], added: ['added'] },
    ]);
  });
});

describe('backward', () => {
  // old → new: line 3 changed into two lines, 2 lines inserted after old 10, old 20–21 deleted.
  const hunks = [
    { oldStart: 3, oldLines: 1, newStart: 3, newLines: 2, removed: [], added: [] },
    { oldStart: 10, oldLines: 0, newStart: 12, newLines: 2, removed: [], added: [] },
    { oldStart: 20, oldLines: 2, newStart: 22, newLines: 0, removed: [], added: [] },
  ];
  it('moves a new line back by the hunks before it', () => {
    expect(backward(hunks, 2)).toBe(2);
    expect(backward(hunks, 5)).toBe(4);
    expect(backward(hunks, 11)).toBe(10);
    expect(backward(hunks, 14)).toBe(11);
    // Old 20–21 went after new line 22 (old 19).
    expect(backward(hunks, 22)).toBe(19);
    expect(backward(hunks, 23)).toBe(22);
  });
  it('has no old line for one the diff wrote', () => {
    expect(backward(hunks, 3)).toBeNull();
    expect(backward(hunks, 4)).toBeNull();
    expect(backward(hunks, 12)).toBeNull();
    expect(backward(hunks, 13)).toBeNull();
  });
});

describe('strings', () => {
  it('reads string literals, not comments or regexes', () => {
    const src = `const a = 'it\\'s'; // don't
/* "no" */ const b = "two" + \`x \${y ? 'in' : ''} z\`; const r = /'[/"]/g;`;
    // A template's ${…} isn't read (code), its static parts are.
    expect(literals(src).map((l) => l.value)).toEqual(["it's", 'two', 'x ', ' z']);
  });

  it('leaves out test titles and words of no use', () => {
    const src = `test('adds a task', async () => {
  await page.getByRole('button', { name: 'Add a task' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('share-candidate')).toBeVisible();
});
test.describe('phone', () => {});`;
    // A lowercase word (a test id) only matches itself: marked with ~.
    expect(specStrings(src)).toEqual(['add a task', '~share-candidate']);
  });

  it('leaves out event names', () => {
    // helpers.ts's `test` fixture: its 'close' matched a "close" key hint and picked every spec.
    const src = `ctx.on('close', () => opened.delete(ctx));
const d = await page.waitForEvent('download');
el.addEventListener('pointerover', f); el.dispatchEvent(new KeyboardEvent('keydown'));
await page.getByText('close').click();`;
    expect(specStrings(src)).toEqual(['~close']);
  });

  it('matches what a locator would find', () => {
    expect(matches('add a task', 'add a task')).toBe(true);
    // getByRole('button', { name: 'Add' }) finds a button "Add a task" too.
    expect(matches('add a task', 'add')).toBe(true);
    // …but a word of a lowercase string in code, or of a sentence, isn't a label.
    expect(matches('add a task', 'add', false)).toBe(false);
    expect(matches('tap new below to add one', 'add')).toBe(false);
    expect(matches('no lists yet. tap new below to add one.', 'no lists yet')).toBe(true);
    // A test id is one token, found inside a selector.
    expect(matches('share-candidate', '[data-testid=share-candidate] button')).toBe(true);
    expect(matches('share-candidate', '~share-candidate')).toBe(true);
    // getByTestId('task') doesn't find a button "Add a task".
    expect(matches('add a task', '~task')).toBe(false);
    expect(matches('close-back', 'back')).toBe(false);
    expect(matches('padding', 'add')).toBe(false);
  });

  it('reads a .svelte line’s text and the attributes that can be text', () => {
    expect(
      markupText(`<Button variant="ghost" aria-label="Close" data-testid="close-x">Done</Button>`),
    ).toEqual(['Close', 'close-x', 'Done']);
    expect(markupText(`  {open ? 'Hide details' : 'x'} More`)).toEqual([
      'Hide details',
      '    More',
    ]);
    expect(markupText('  Invite someone')).toEqual(['  Invite someone']);
    // One word alone: a capitalised one is text, a lowercase one an attribute.
    expect(markupText('  Invite')).toEqual(['  Invite']);
    expect(markupText('  void lists.confirmLeave()}')).toEqual([]);
    expect(markupText('  disabled')).toEqual([]);
  });

  it('knows a .svelte file’s script and style lines', () => {
    expect([
      ...sections(
        '<script lang="ts">\n  let a = 1;\n</script>\n\n<p>x</p>\n<style>\n  p {}\n</style>',
      ),
    ]).toEqual([
      [1, 'script'],
      [2, 'script'],
      [3, 'script'],
      [6, 'style'],
      [7, 'style'],
      [8, 'style'],
    ]);
  });

  it('finds message keys and the parts of a message worth looking for', () => {
    expect(messageKeys(`aria-label={m.add_task()} {m['list_menu']}`)).toEqual([
      'add_task',
      'list_menu',
    ]);
    expect(fragments('Add a task')).toEqual(['add a task']);
    expect(fragments('The key of {name} was {verb} on another device')).toEqual([
      'on another device',
    ]);
  });
});

describe('routes', () => {
  const src = `new Hono()
  .get('/me', a)
  .post(
    '/spaces/:id/shares',
    b,
  )
  .all('/files/*', c);`;
  it('reads a route module’s routes and which one a line is in', () => {
    expect(routes(src)).toEqual([
      { method: 'GET', path: '/api/me', line: 2 },
      { method: 'POST', path: '/api/spaces/:id/shares', line: 3 },
      { method: 'ALL', path: '/api/files/*', line: 7 },
    ]);
    expect(routeAt(src, 5).map((r) => r.path)).toEqual(['/api/spaces/:id/shares']);
    expect(routeAt(src, 1)).toHaveLength(3);
  });
  it('matches recorded requests, their IDs as :x', () => {
    const r = { method: 'POST', path: '/api/spaces/:id/shares' };
    expect(requestMatches(r, 'POST /api/spaces/:x/shares')).toBe(true);
    expect(requestMatches(r, 'GET /api/spaces/:x/shares')).toBe(false);
    expect(requestMatches(r, 'POST /api/spaces/:x')).toBe(false);
    expect(requestMatches({ method: 'GET', path: '/api/v1/x' }, 'GET /api/:x/x')).toBe(true);
    expect(requestMatches({ method: 'ALL', path: '/api/files/*' }, 'PUT /api/files/:x/:x')).toBe(
      true,
    );
  });
});

describe('inertLines', () => {
  it('finds blank lines, comments, imports of names and types', () => {
    const src = [
      'const a = 1; // set', // 1
      '',
      '/** One. */',
      '/*',
      ' * Two.',
      ' */ go();', // 6: code after a comment
      'import x, { y } from "./y";',
      "import './side.css';", // 8: runs
      'import type {',
      '  A,',
      '  B as C,',
      "} from './t';",
      'export interface P {',
      '  a: { b: string };',
      '}',
      'type Q = string;',
      'export type R =',
      '  | { a: 1 }',
      '  | P;',
    ].join('\n');
    expect([...inertLines(src)]).toEqual([
      2, 3, 4, 5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);
    const svelte =
      '<script lang="ts">\n  import X from "./X.svelte";\n</script>\n\n<!-- A\n  b -->\nimport x from y';
    expect([...inertLines(svelte, sections(svelte))]).toEqual([2, 4, 5, 6]);
  });

  it('reads an import name with a trailing comment in linear time', () => {
    // The old pattern backtracked exponentially on such a line: ~40 characters hung CI.
    const name = 'sortTasksByDueDateAndPriorityForTheWholeWeekAhead';
    const src = ['import {', `  ${name}, // note`, '  b,', "} from './x';", 'go();'].join('\n');
    const start = performance.now();
    // A comment ends the inert names, as before: the rest of the import counts as code.
    expect([...inertLines(src)]).toEqual([1]);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('takes new top-level declarations as declarations only', () => {
    const fn = ['export function a() {', '  return 1;', '}', 'const b = [', '  1,', '];'];
    expect(declaresOnly(fn, 0)).toBe(true);
    expect(
      declaresOnly(
        ['  let open = $state(false);', '  function close() {', '    open = false;', '  }'],
        2,
      ),
    ).toBe(true);
    expect(declaresOnly(['go();'], 0)).toBe(false);
    expect(declaresOnly(['const a = 1;', 'register(a);'], 0)).toBe(false);
    expect(declaresOnly(['  x: 1,'], 0)).toBe(false);
    expect(declaresOnly(['  $effect(() => {', '  });'], 2)).toBe(false);
  });
});

describe('declarations', () => {
  const src = `import { x } from './seed';

/** Opens it */
export const open = async (page) => {
  await x(page);
};
export async function close(page) {
  await open(page);
}
const local = 1;`;
  it('splits a helper file into its top-level declarations', () => {
    expect([...declarations(src).keys()]).toEqual(['open', 'close', 'local']);
    expect(declarations(src).get('close')).toContain('await open(page)');
  });
  it('knows which one a line is in (none for imports)', () => {
    expect(declarationAt(src, 1)).toBeNull();
    expect(declarationAt(src, 5)).toBe('open');
    expect(declarationAt(src, 8)).toBe('close');
  });
});

/**
 * A repo of a few files, a map of three specs over two app files:
 * - src/A.svelte: script lines 1–5 (code on 2 and 4, run by one.spec; line 3 top-level), markup
 *   from 7 (code on 8, run by two.spec; 9 static markup)
 * - src/b.ts: code on 1 (top-level), 3–4 (run by two.spec), 6 (run by nobody), comment on 5
 */
const W = 'apps/web/';
const map: CoverageMap = {
  version: 1,
  commit: 'm',
  built: '2026-11-04',
  specs: [`${W}e2e/one.spec.ts`, `${W}e2e/two.spec.ts`, `${W}e2e/three.spec.ts`],
  sets: [[0], [1], [0, 1], [0, 1, 2]],
  files: {
    [`${W}src/A.svelte`]: {
      loaded: 2,
      code: [
        [2, 4],
        [8, 8],
      ],
      top: [[3, 3]],
      hit: [
        [2, 2, 0],
        [4, 4, 0],
        [8, 8, 1],
      ],
    },
    [`${W}src/b.ts`]: {
      loaded: 3,
      code: [
        [1, 1],
        [3, 4],
        [6, 6],
      ],
      top: [[1, 1]],
      hit: [[3, 4, 1]],
    },
  },
  messages: { add_task: 0 },
  requests: {
    [`${W}e2e/one.spec.ts`]: ['GET /api/spaces/:x/members'],
    [`${W}e2e/two.spec.ts`]: ['GET /api/me', 'POST /api/shares/:x/accept'],
  },
};

const files: Record<string, string> = {
  [`${W}e2e/one.spec.ts`]: `import { test, open } from './helpers';\ntest('x', async ({ page }) => { await open(page); });`,
  [`${W}e2e/two.spec.ts`]: `import { test } from './helpers';\ntest('y', async ({ page }) => { await page.getByRole('button', { name: 'Invite' }).click(); });`,
  [`${W}e2e/three.spec.ts`]: `import { test, keys } from './helpers';\nimport { run } from '../../cli/src/cli';\ntest('z', async () => { run(); await keys(); });`,
  [`${W}e2e/helpers.ts`]: `import { seed } from './seed';\n\nexport const test = base;\nexport const open = (page) => page.getByTestId('share-candidate').click();\nexport const close = (page) => open(page);\nexport const keys = (req) => req.put('/api/keys', { data: 1 });`,
  [`${W}e2e/seed.ts`]: `import { y } from 'y';\nexport const seed = y;`,
  'apps/cli/src/cli.ts': `import { a } from './a';\nexport const run = () => a;`,
  'apps/cli/src/a.ts': `export const a = 1;`,
  'apps/server/src/routes/sharing.ts': `import { a } from '../sharing.ts';
import type { T } from '../mail.ts';
export const r = new Hono()
  .get('/spaces/:id/members', async (c) => {
    return a(c);
  })
  .post(
    '/shares/:id/accept',
    async (c) => c.body(null),
  );`,
  'apps/server/src/routes/keys.ts': `export const k = new Hono().put('/keys', async (c) => c.body(null));`,
  'apps/server/src/sharing.ts': `export const a = 1;`,
  'apps/server/src/mail.ts': `export type T = 1;`,
};

function repo(over: Partial<Repo> = {}): Repo {
  return {
    read: (_side, path) => files[path] ?? null,
    e2eFiles: Object.keys(files).filter((f) => f.startsWith(`${W}e2e/`)),
    messages: {
      base: { add_task: 'Add a task', invite: 'Invite' },
      head: { add_task: 'Add a task', invite: 'Invite' },
    },
    toMap: (path) =>
      path.startsWith(`${W}src/`) && !path.endsWith('new.ts')
        ? Object.assign((l: number) => (path.endsWith('b.ts') && l === 5 ? null : l), { path })
        : undefined,
    importers: () => [],
    serverFiles: Object.keys(files).filter((f) => f.startsWith('apps/server/src/')),
    ...over,
  };
}

const diff = (path: string, ...hunks: string[]) =>
  [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunks].join('\n');
const picked = (d: string, r = repo(), m: CoverageMap | null = map) => {
  const sel = select(parseDiff(d), r, m);
  return {
    all: sel.all,
    specs: [...sel.specs.keys()].map((s) => s.replace(`${W}e2e/`, '')).sort(),
  };
};

describe('select', () => {
  it('runs a changed spec, not a deleted one', () => {
    expect(picked(diff(`${W}e2e/two.spec.ts`, '@@ -1 +1 @@', '-a', '+b')).specs).toEqual([
      'two.spec.ts',
    ]);
    expect(
      picked(
        `diff --git a/${W}e2e/gone.spec.ts b/${W}e2e/gone.spec.ts\ndeleted file mode 100644\n@@ -1 +0,0 @@\n-x`,
      ).specs,
    ).toEqual([]);
  });

  it('runs the whole suite for what the map can’t place', () => {
    for (const p of [
      'pnpm-lock.yaml',
      `${W}package.json`,
      `${W}src/app.html`,
      // A stylesheet without the app's sources to place its rules (CSSsel)
      `${W}src/routes/layout.css`,
      'apps/server/src/sync.ts',
      'dev/compose.e2e.yaml',
      'dev/test-image.sh',
    ])
      expect(picked(diff(p, '@@ -1 +1 @@', '-a', '+b')).all).toHaveLength(1);
    expect(picked(diff(`${W}src/b.ts`, '@@ -3 +3 @@', '-a', '+b'), repo(), null).all).toEqual([
      'no coverage map yet',
    ]);
  });

  it('runs nothing for docs, unit tests or other apps', () => {
    for (const p of [
      'docs/x.md',
      `${W}src/lib/x.test.ts`,
      'apps/android/app/x.kt',
      'packages/release/src/x.ts',
    ])
      expect(picked(diff(p, '@@ -1 +1 @@', '-a', '+b'))).toEqual({ all: [], specs: [] });
  });

  it('picks the specs that ran a changed line, and all that loaded it for top-level code', () => {
    expect(picked(diff(`${W}src/b.ts`, '@@ -3 +3 @@', '-  go();', '+  went();')).specs).toEqual([
      'two.spec.ts',
    ]);
    expect(
      picked(diff(`${W}src/b.ts`, '@@ -1 +1 @@', '-const x = 1;', '+const x = 2;')).specs,
    ).toEqual(['one.spec.ts', 'three.spec.ts', 'two.spec.ts']);
    // Code no spec runs, or a line without code in a .ts file: nothing.
    expect(picked(diff(`${W}src/b.ts`, '@@ -6 +6 @@', '-dead();', '+dead(1);')).specs).toEqual([]);
    expect(picked(diff(`${W}src/b.ts`, '@@ -2 +2 @@', '-// a', '+// b')).specs).toEqual([]);
  });

  it('takes no comment, blank line or import of names as a change; a side-effect import loads', () => {
    const b = (...lines: string[]) => picked(diff(`${W}src/b.ts`, ...lines)).specs;
    expect(b('@@ -2 +2 @@', "-import { a } from './a';", "+import { b as a } from './b';")).toEqual(
      [],
    );
    expect(b('@@ -1,0 +2,2 @@', '+', '+/** Why. */')).toEqual([]);
    expect(b('@@ -2 +2 @@', "-import './a.css';", "+import './b.css';")).toHaveLength(3);
    // A new function runs where it's called, and that's in the diff too.
    expect(b('@@ -1,0 +2,3 @@', '+function c() {', '+  return 1;', '+}')).toEqual([]);
    expect(b('@@ -1,0 +2,1 @@', '+c();')).toHaveLength(3);
    // From the file: the inner lines of a block comment, a multi-line import.
    const src = [
      'const x = 1;',
      '/**',
      ' * Says why.',
      ' */',
      'import {',
      '  a,',
      '  b as c,',
      "} from './a';",
      'go();',
    ].join('\n');
    const own = repo({ read: (_s, p) => (p.endsWith('b.ts') ? src : (files[p] ?? null)) });
    const at = (n: number) => {
      const line = src.split('\n')[n - 1]!;
      return picked(diff(`${W}src/b.ts`, `@@ -${n} +${n} @@`, `-${line}`, `+${line} `), own).specs;
    };
    for (const n of [2, 3, 4, 5, 6, 7, 8]) expect(at(n), `line ${n}`).toEqual([]);
    expect(at(1)).toHaveLength(3);
  });

  it('takes static markup as the nearest lines that ran, style as every spec that loaded it', () => {
    expect(
      picked(diff(`${W}src/A.svelte`, '@@ -8 +8 @@', '-  <p>{x}</p>', '+  <p>{y}</p>')).specs,
    ).toEqual(['two.spec.ts']);
    const component = (p: string) =>
      p.endsWith('A.svelte')
        ? '<script>\n\n\n\n</script>\n\n\n\n\n<style>\n  i {}\n</style>'
        : (files[p] ?? null);
    // Line 9: static markup after line 8, which two.spec ran.
    expect(
      picked(
        diff(`${W}src/A.svelte`, '@@ -9 +9 @@', '-  <i>a</i>', '+  <i>b</i>'),
        repo({ read: (_s, p) => component(p) }),
      ).specs,
    ).toEqual(['two.spec.ts']);
    expect(
      picked(
        diff(`${W}src/A.svelte`, '@@ -11 +11 @@', '-  i {}', '+  i { color: red }'),
        repo({ read: (_s, p) => component(p) }),
      ).specs,
    ).toEqual(['one.spec.ts', 'two.spec.ts']);
  });

  it('takes an insertion, or a line written since the map, as its nearest code lines', () => {
    // After b.ts line 3: lines 3 and 4 are around it.
    expect(picked(diff(`${W}src/b.ts`, '@@ -3,0 +4 @@', '+  more();')).specs).toEqual([
      'two.spec.ts',
    ]);
    // b.ts line 5 is newer than the map: its neighbours 4 (two.spec) and 6 (nobody).
    expect(
      picked(diff(`${W}src/b.ts`, '@@ -5 +5 @@', '-  newer();', '+  newest();')).specs,
    ).toEqual(['two.spec.ts']);
  });

  it('takes a file newer than the map as what its importers’ pages load', () => {
    const add = `diff --git a/${W}src/lib/new.ts b/${W}src/lib/new.ts\nnew file mode 100644\n@@ -0,0 +1 @@\n+export const n = 1;`;
    expect(picked(add, repo({ importers: () => [`${W}src/A.svelte`] })).specs).toEqual([
      'one.spec.ts',
      'two.spec.ts',
    ]);
    // With a map that has elements, an importer the map has: the specs that ran its lines using
    // what it imports (iycdHf3G).
    const withEls: CoverageMap = {
      ...map,
      files: {
        ...map.files,
        [`${W}src/x.svelte`]: {
          loaded: 0,
          code: [],
          top: [],
          hit: [],
          els: [[1, 1, 1, 0, 0, 0, 0, 0]],
        },
      },
    };
    const user = (body: string, target = 'export const n = 1;') =>
      repo({
        importers: () => [`${W}src/A.svelte`],
        read: (_s, p) =>
          p === `${W}src/A.svelte`
            ? `<script>\n  import { n as k } from './lib/new';\n${body}\n</script>\n\n\n\n  <p>{k}</p>`
            : p === `${W}src/lib/new.ts`
              ? target
              : (files[p] ?? null),
      });
    expect(picked(add, user('  const x = 1;'), withEls).specs).toEqual(['two.spec.ts']);
    // A store use ($k) is a use too.
    const store = user('  const x = 1;').read;
    expect(
      picked(
        add,
        {
          ...user('  const x = 1;'),
          read: (sd, p) => store(sd, p)?.replace('{k}', '{$k}') ?? null,
        },
        withEls,
      ).specs,
    ).toEqual(['two.spec.ts']);
    // A use at the top level runs for every page that loads it, so does a module with side
    // effects, or an importer whose use this can't find; and every page with a map before elements.
    const all = ['one.spec.ts', 'two.spec.ts'];
    expect(picked(add, user('  const x = k;'), withEls).specs).toEqual(all);
    expect(
      picked(add, user('  const x = 1;', 'listen();\nexport const n = 1;'), withEls).specs,
    ).toEqual(all);
    const unused = repo({
      importers: () => [`${W}src/A.svelte`],
      read: (_s, p) =>
        p === `${W}src/A.svelte`
          ? `<script>\n  import { n as k } from './lib/new';\n</script>`
          : null,
    });
    expect(picked(add, unused, withEls).specs).toEqual(all);
    expect(picked(add, user('  const x = 1;')).specs).toEqual(all);
    // Nothing imports it, or only unit tests: it runs nowhere; a new route has no importers.
    expect(picked(add).specs).toEqual([]);
    expect(picked(add, repo({ importers: () => [`${W}src/lib/new.test.ts`] })).all).toEqual([]);
    const route = add.replaceAll(`${W}src/lib/new.ts`, `${W}src/routes/new/+page.ts`);
    expect(picked(route).all).toHaveLength(1);
    // A /dev lab the map doesn't have (new, or changed since the map): no spec loaded it.
    const lab = add.replaceAll(`${W}src/lib/new.ts`, `${W}src/routes/dev/new/+page.svelte`);
    expect(picked(lab).all).toEqual([]);
    expect(picked(lab).specs).toEqual([]);
    const labNewer = diff(`${W}src/routes/dev/new/models.ts`, '@@ -1 +1 @@', '-a();', '+b();');
    expect(picked(labNewer).all).toEqual([]);
    // Nor do its strings, though a spec holds the same text ("Invite": two.spec).
    const labText = diff(
      `${W}src/routes/dev/new/+page.svelte`,
      '@@ -1 +1 @@',
      "-  label = 'Add';",
      "+  label = 'Invite';",
    );
    expect(picked(labText).specs).toEqual([]);
    // The same line in an app file does pick it.
    expect(
      picked(diff(`${W}src/b.ts`, '@@ -6 +6 @@', "-  label = 'Add';", "+  label = 'Invite';"))
        .specs,
    ).toEqual(['two.spec.ts']);
    // An importer the diff changes too: its changed lines say where the new file runs.
    const used = `${add}\n${diff(`${W}src/b.ts`, '@@ -6 +6 @@', '-dead();', '+dead(n);')}`;
    expect(picked(used, repo({ importers: () => [`${W}src/b.ts`] })).specs).toEqual([]);
  });

  it('picks the specs holding a string the diff removes or adds', () => {
    // "Invite" gone from a component: two.spec still clicks it.
    expect(
      picked(diff(`${W}src/b.ts`, '@@ -6 +6 @@', "-  label = 'Invite';", "+  label = 'Add';"))
        .specs,
    ).toEqual(['two.spec.ts']);
    // A message used by key: its text (two.spec clicks "Invite").
    expect(
      picked(diff(`${W}src/b.ts`, '@@ -6 +6 @@', '-  x;', '+  t = m.invite();')).specs,
    ).toEqual(['two.spec.ts']);
    // A message's text changed: the specs holding the old or new text, and those whose pages
    // rendered it (add_task: one.spec).
    expect(
      picked(
        diff(
          `${W}messages/en.json`,
          '@@ -2 +2 @@',
          '-  "invite": "Invite",',
          '+  "invite": "Add",',
        ),
      ).specs,
    ).toEqual(['two.spec.ts']);
    expect(
      picked(
        diff(
          `${W}messages/en.json`,
          '@@ -1 +1 @@',
          '-  "add_task": "Add a task",',
          '+  "add_task": "New task",',
        ),
      ).specs,
    ).toEqual(['one.spec.ts']);
  });

  it('follows a changed helper to the specs using it, through other helpers', () => {
    // helpers.ts line 4 is `open`; one.spec uses it (close does too, no spec uses close).
    expect(picked(diff(`${W}e2e/helpers.ts`, '@@ -4 +4 @@', '-a', '+b')).specs).toEqual([
      'one.spec.ts',
    ]);
    // A string an app change removes, held by a helper: the specs using that helper.
    expect(
      picked(
        diff(
          `${W}src/A.svelte`,
          '@@ -9 +9 @@',
          '-  <i data-testid="share-candidate">a</i>',
          '+  <i>b</i>',
        ),
        repo({ toMap: () => undefined }),
      ).specs,
    ).toEqual(['one.spec.ts']);
    // Outside a declaration (the imports): every spec importing the file, also through helpers.
    expect(picked(diff(`${W}e2e/seed.ts`, '@@ -1 +1 @@', '-a', '+b')).specs).toEqual([
      'one.spec.ts',
      'three.spec.ts',
      'two.spec.ts',
    ]);
  });

  it('follows a spec’s imports outside the app (apps/cli for agents.spec)', () => {
    expect(picked(diff('apps/cli/src/a.ts', '@@ -1 +1 @@', '-a', '+b')).specs).toEqual([
      'three.spec.ts',
    ]);
  });

  it('picks the specs calling a changed route, by the route a line is in', () => {
    // routes/sharing.ts line 5 is in GET /spaces/:id/members (one.spec's pages call it), line 9
    // in POST /shares/:id/accept (two.spec).
    expect(
      picked(diff('apps/server/src/routes/sharing.ts', '@@ -5 +5 @@', '-a', '+b')).specs,
    ).toEqual(['one.spec.ts']);
    expect(
      picked(diff('apps/server/src/routes/sharing.ts', '@@ -9 +9 @@', '-a', '+b')).specs,
    ).toEqual(['two.spec.ts']);
    // Above the first route: all of the module's.
    expect(
      picked(diff('apps/server/src/routes/sharing.ts', '@@ -1 +1 @@', '-a', '+b')).specs,
    ).toEqual(['one.spec.ts', 'two.spec.ts']);
  });

  it('follows another server module to the route modules importing it (not by type)', () => {
    expect(picked(diff('apps/server/src/sharing.ts', '@@ -1 +1 @@', '-a', '+b')).specs).toEqual([
      'one.spec.ts',
      'two.spec.ts',
    ]);
    expect(picked(diff('apps/server/src/mail.ts', '@@ -1 +1 @@', '-a', '+b')).all).toEqual([
      'server code no route module imports: apps/server/src/mail.ts',
    ]);
  });

  it('counts a helper’s own requests from Node for the specs using it', () => {
    expect(picked(diff('apps/server/src/routes/keys.ts', '@@ -1 +1 @@', '-a', '+b')).specs).toEqual(
      ['three.spec.ts'],
    );
  });

  it('says what to run', () => {
    const sel = select(parseDiff(diff(`${W}src/b.ts`, '@@ -1 +1 @@', '-a', '+b')), repo(), map);
    expect(checkArg(sel)).toBe('e2e:e2e/one.spec.ts,e2e/three.spec.ts,e2e/two.spec.ts');
    expect(summary(sel, 90)).toBe('3 of 90 specs');
    expect(checkArg({ all: ['x'], specs: new Map() })).toBe('e2e');
    expect(checkArg({ all: [], specs: new Map() })).toBe('');
  });
});

/**
 * Global CSS (CSSsel): a map of three specs, one.spec looking at styles (getComputedStyle), over
 * the app's files:
 * - Pill.svelte gives `.pill-surface` to an element: rendered by one.spec
 * - Row.svelte gives `[data-row]`, `bg-(--row-bg)` (paint) and `p-(--pad)` (a size): one, two
 * - Spin.svelte gives `.spin`, which plays @keyframes turn: three.spec
 * - find.ts only looks for `.pill-surface` (two.spec runs it): it gives it to nothing
 * - drawing.ts imports drawing.css, loaded by three.spec only; +layout.svelte loads layout.css
 */
describe('select: global CSS (CSSsel)', () => {
  const cssMap: CoverageMap = {
    version: 1,
    commit: 'm',
    built: '2026-11-10',
    specs: [`${W}e2e/one.spec.ts`, `${W}e2e/two.spec.ts`, `${W}e2e/three.spec.ts`],
    sets: [[0], [1], [2], [0, 1], [0, 1, 2]],
    files: {
      [`${W}src/Pill.svelte`]: { loaded: 4, code: [[1, 1]], top: [], hit: [[1, 1, 0]] },
      [`${W}src/Row.svelte`]: { loaded: 4, code: [[1, 1]], top: [], hit: [[1, 1, 3]] },
      [`${W}src/Spin.svelte`]: { loaded: 4, code: [[1, 1]], top: [], hit: [[1, 1, 2]] },
      [`${W}src/lib/find.ts`]: { loaded: 4, code: [[1, 1]], top: [], hit: [[1, 1, 1]] },
      [`${W}src/routes/+layout.svelte`]: { loaded: 4, code: [[2, 2]], top: [[2, 2]], hit: [] },
      [`${W}src/lib/drawing.ts`]: {
        loaded: 2,
        code: [[1, 2]],
        top: [[1, 1]],
        hit: [[2, 2, 2]],
      },
    },
    messages: {},
    requests: {},
  };
  const layout = [
    ':root {',
    '  --row-bg: white;',
    '  --pad: 4px;',
    '}',
    '/* The pill */',
    '.pill-surface { padding: 2px; }',
    '[data-row] { cursor: default; }',
    '.spin { animation: turn 1s; }',
    '@keyframes turn { to { rotate: 1turn; } }',
    'body { margin: 0; }',
    '@theme inline { --color-row: var(--row-bg); }',
  ].join('\n');
  const app: Record<string, string> = {
    [`${W}src/Pill.svelte`]: '<div class="pill-surface">x</div>',
    [`${W}src/Row.svelte`]: '<li data-row class="bg-(--row-bg) p-(--pad)">{t}</li>',
    [`${W}src/Spin.svelte`]: '<i class="spin"></i>',
    [`${W}src/lib/find.ts`]: "export const f = () => document.querySelector('.pill-surface');",
    [`${W}src/routes/+layout.svelte`]: "<script>\n  import './layout.css';\n</script>",
    [`${W}src/lib/drawing.ts`]: "import './drawing.css';\nexport const draw = () => 1;",
    [`${W}src/lib/drawing.css`]: '.excalidraw .menu { display: none; }',
    [`${W}src/routes/layout.css`]: layout,
  };
  const specText: Record<string, string> = {
    [`${W}e2e/one.spec.ts`]: `test('a', async ({ page }) => page.evaluate(() => getComputedStyle(document.body)));`,
    [`${W}e2e/two.spec.ts`]: `test('b', async ({ page }) => page.locator('.pill-surface').click());`,
    [`${W}e2e/three.spec.ts`]: `test('c', async ({ page }) => page.goto('/'));`,
    [`${W}e2e/phone-width.spec.ts`]: `test('d', async ({ page }) => page.goto('/'));`,
  };
  /** The repo with `head` replacing files at the head side. */
  const cssRepo = (head: Record<string, string>): Repo => ({
    read: (side, path) =>
      (side === 'head' ? (head[path] ?? app[path]) : app[path]) ?? specText[path] ?? null,
    e2eFiles: Object.keys(specText),
    messages: { base: {}, head: {} },
    toMap: (path) => (cssMap.files[path] ? Object.assign((l: number) => l, { path }) : undefined),
    importers: () => [],
    sources: () =>
      new Map(
        [...new Set([...Object.keys(app), ...Object.keys(head)])].map((p) => [
          p,
          { base: app[p] ?? null, head: head[p] ?? app[p] ?? null },
        ]),
      ),
  });
  const css = (path: string, text: string) => {
    const head = { [`${W}src/${path}`]: text };
    const sel = select(
      parseDiff(diff(`${W}src/${path}`, '@@ -1 +1 @@', '-a', '+b')),
      cssRepo(head),
      cssMap,
    );
    return {
      all: sel.all,
      specs: [...sel.specs.keys()].map((s) => s.replace(`${W}e2e/`, '')).sort(),
      why: sel.specs,
    };
  };
  const edit = (from: string, to: string) => {
    expect(layout).toContain(from);
    return css('routes/layout.css', layout.replace(from, to));
  };

  it('picks the specs that rendered what a changed rule’s selector names, not what only looks for it', () => {
    const sel = edit('padding: 2px', 'padding: 3px');
    expect(sel.all).toEqual([]);
    // one rendered Pill; two names .pill-surface (find.ts only queries it); phone-width is broad.
    expect(sel.specs).toEqual(['one.spec.ts', 'phone-width.spec.ts', 'two.spec.ts']);
    expect(sel.why.get(`${W}e2e/one.spec.ts`)).toEqual([
      'CSS layout.css: .pill-surface { padding }',
    ]);
    expect(sel.why.get(`${W}e2e/two.spec.ts`)).toEqual(['names pill-surface (CSS layout.css)']);
    // An attribute the app sets in markup.
    expect(edit('cursor: default', 'cursor: pointer').specs).toEqual([
      'one.spec.ts',
      'phone-width.spec.ts',
      'two.spec.ts',
    ]);
  });

  it('follows a custom property under :root to its users; paint only, to the specs that look', () => {
    // --pad is a size (p-(--pad)): every spec that rendered Row.
    expect(edit('--pad: 4px', '--pad: 6px').specs).toEqual([
      'one.spec.ts',
      'phone-width.spec.ts',
      'two.spec.ts',
    ]);
    // --row-bg is a colour (bg-(--row-bg), Tailwind's --color-row): only one.spec looks.
    const paint = edit('--row-bg: white', '--row-bg: black');
    expect(paint.specs).toEqual(['one.spec.ts', 'phone-width.spec.ts']);
    expect(paint.why.get(`${W}e2e/one.spec.ts`)![0]).toContain('paint only');
  });

  it('follows @keyframes to the rules playing them', () => {
    expect(edit('rotate: 1turn', 'rotate: 2turn').specs).toEqual([
      'phone-width.spec.ts',
      'three.spec.ts',
    ]);
  });

  it('runs the whole suite for what it can’t place: body, @theme, a sheet it can’t read', () => {
    expect(edit('margin: 0', 'margin: 1px').all).toEqual([
      'global CSS: apps/web/src/routes/layout.css: body { margin }: its selector reaches every page (or names nothing the app sets)',
    ]);
    expect(edit('--color-row: var(--row-bg)', '--color-row: red').all).toHaveLength(1);
    expect(css('routes/layout.css', `${layout}\n.x { color: red;`).all[0]).toMatch(
      /^global CSS: apps\/web\/src\/routes\/layout\.css: can’t read its rules/,
    );
    expect(edit(':root {', '@import "x.css";\n:root {').all).toHaveLength(1);
  });

  it('keeps a sheet only one module imports to that module’s specs', () => {
    // .excalidraw is the library's: nothing to place, but only drawing.ts's pages load the sheet.
    expect(css('lib/drawing.css', '.excalidraw .menu { display: block; }').specs).toEqual([
      'phone-width.spec.ts',
      'three.spec.ts',
    ]);
  });

  it('runs nothing for comments and formatting', () => {
    expect(edit('/* The pill */', '/* The pill, round */')).toMatchObject({ all: [], specs: [] });
    expect(
      edit('.pill-surface { padding: 2px; }', '.pill-surface {\n  padding:   2px;\n}').specs,
    ).toEqual([]);
  });
});

/**
 * Where a mention of a name runs (CSSsel), over a map of three specs (0 and 1 load consts.ts
 * and Mod.svelte):
 * - Mod.svelte: `.mod-x` in its `<script module>` (loaded), `.mod-y` in markup (rendered: two)
 * - consts.ts: `.pill-top` at the top level (loaded), `.pill-run` inside a function (ran: three)
 * - Pill.svelte: rendered by one; New.svelte is newer than the map; Unused.svelte no spec loaded
 * - app.html: on every page; helpers.ts `look` looks at styles, `tap` names `.pill-run`
 */
describe('select: where a CSS name runs (CSSsel)', () => {
  const m: CoverageMap = {
    version: 1,
    commit: 'm',
    built: '2026-11-10',
    specs: [`${W}e2e/one.spec.ts`, `${W}e2e/two.spec.ts`, `${W}e2e/three.spec.ts`],
    sets: [[0], [1], [2], [0, 1], [0, 1, 2]],
    files: {
      [`${W}src/Mod.svelte`]: { loaded: 3, code: [[5, 5]], top: [], hit: [[5, 5, 1]] },
      [`${W}src/lib/consts.ts`]: { loaded: 3, code: [[1, 2]], top: [[1, 1]], hit: [[2, 2, 2]] },
      [`${W}src/Pill.svelte`]: { loaded: 4, code: [[1, 1]], top: [], hit: [[1, 1, 0]] },
      [`${W}src/routes/+layout.svelte`]: { loaded: 4, code: [], top: [], hit: [] },
    },
    messages: {},
    requests: {},
  };
  const sheet = `${W}src/routes/layout.css`;
  const app: Record<string, string> = {
    [`${W}src/Mod.svelte`]:
      '<script module>\n  export const C = \'mod-x\';\n</script>\n\n<b class="mod-y">{C}</b>',
    [`${W}src/lib/consts.ts`]: "export const CLS = 'pill-top';\nexport const g = () => 'pill-run';",
    [`${W}src/Pill.svelte`]: '<div class="pill">x</div>',
    [`${W}src/New.svelte`]: '<i class="fresh"></i>',
    [`${W}src/Unused.svelte`]: '<i class="gone-x"></i>',
    [`${W}src/app.html`]: '<body class="shell-x">',
    [`${W}src/routes/+layout.svelte`]: "<script>\n  import './layout.css';\n</script>",
    [sheet]: '.a { color: red }',
  };
  const e2e: Record<string, string> = {
    [`${W}e2e/helpers.ts`]:
      "export const shade = (page) => page.evaluate(() => getComputedStyle(document.body));\nexport const look = (page) => shade(page);\nexport const tap = (page) => page.locator('.pill-run').click();",
    [`${W}e2e/one.spec.ts`]:
      "import { look } from './helpers';\ntest('a', ({ page }) => look(page));",
    [`${W}e2e/two.spec.ts`]:
      "import { tap } from './helpers';\ntest('b', ({ page }) => tap(page));",
    [`${W}e2e/three.spec.ts`]: "test('c', ({ page }) => page.goto('/'));",
  };
  const pick = (
    rule: string,
    { head = {}, importers = [] as string[], map = m as CoverageMap | null } = {},
  ) => {
    const heads: Record<string, string> = { [sheet]: `.a { color: red }\n${rule}`, ...head };
    const repo: Repo = {
      read: (side, p) => (side === 'head' ? (heads[p] ?? app[p]) : app[p]) ?? e2e[p] ?? null,
      e2eFiles: Object.keys(e2e),
      messages: { base: {}, head: {} },
      toMap: (p) =>
        m.files[p] || p.endsWith('Unused.svelte')
          ? Object.assign((l: number) => l, { path: p })
          : undefined,
      importers: () => importers,
      sources: () =>
        new Map(Object.keys(app).map((p) => [p, { base: app[p]!, head: heads[p] ?? app[p]! }])),
    };
    const sel = select(parseDiff(diff(sheet, '@@ -1 +1 @@', '-a', '+b')), repo, map);
    return {
      all: sel.all,
      specs: [...sel.specs.keys()].map((s) => s.replace(`${W}e2e/`, '')).sort(),
    };
  };

  it('takes a .svelte file’s <script module> as loaded, its markup as rendered', () => {
    expect(pick('.mod-x { margin: 0 }').specs).toEqual(['one.spec.ts', 'two.spec.ts']);
    expect(pick('.mod-y { margin: 0 }').specs).toEqual(['two.spec.ts']);
  });

  it('takes a .ts file’s top level as loaded, a line inside a function as the specs that ran it', () => {
    expect(pick('.pill-top { margin: 0 }').specs).toEqual(['one.spec.ts', 'two.spec.ts']);
    // three ran it; two uses the helper naming it.
    expect(pick('.pill-run { margin: 0 }').specs).toEqual(['three.spec.ts', 'two.spec.ts']);
  });

  it('takes a mention only on the head side as the file’s pages', () => {
    const head = {
      [`${W}src/lib/consts.ts`]: `${app[`${W}src/lib/consts.ts`]}\nexport const h = 'pill-head';`,
      [`${W}src/Pill.svelte`]: '<div class="pill pill-new">x</div>',
    };
    expect(pick('.pill-head { margin: 0 }', { head }).specs).toEqual([
      'one.spec.ts',
      'two.spec.ts',
    ]);
    expect(pick('.pill-new { margin: 0 }', { head }).specs).toEqual(['one.spec.ts']);
  });

  it('takes a file newer than the map as its importers’, one no spec loaded as none', () => {
    expect(pick('.fresh { margin: 0 }', { importers: [`${W}src/Pill.svelte`] }).specs).toEqual([
      'one.spec.ts',
    ]);
    expect(pick('.fresh { margin: 0 }', { importers: [`${W}src/lib/consts.ts`] }).specs).toEqual([
      'one.spec.ts',
      'two.spec.ts',
    ]);
    expect(pick('.fresh { margin: 0 }').all).toHaveLength(1);
    expect(pick('.gone-x { margin: 0 }')).toEqual({ all: [], specs: [] });
    // A sheet only a newer file imports: within its importers' pages.
    const fresh = `${W}src/fresh.css`;
    const files: Record<string, { base: string | null; head: string | null }> = {};
    for (const [p, t] of Object.entries(app)) files[p] = { base: t, head: t };
    const own = '<script>import \'./fresh.css\';</script><i class="fresh"></i>';
    files[`${W}src/New.svelte`] = { base: own, head: own };
    files[fresh] = { base: null, head: '.excalidraw { color: red }' };
    const sel = select(
      parseDiff(`diff --git a/${fresh} b/${fresh}\nnew file mode 100644\n@@ -0,0 +1 @@\n+x`),
      {
        read: () => null,
        e2eFiles: Object.keys(e2e),
        messages: { base: {}, head: {} },
        toMap: (p) => (m.files[p] ? Object.assign((l: number) => l, { path: p }) : undefined),
        importers: () => [`${W}src/lib/consts.ts`],
        sources: () => new Map(Object.entries(files)),
      },
      m,
    );
    expect([...sel.specs.keys()].map((s) => s.replace(`${W}e2e/`, '')).sort()).toEqual([
      'one.spec.ts',
      'two.spec.ts',
    ]);
  });

  it('runs the whole suite for a name the page shell holds, or without a map', () => {
    expect(pick('.shell-x { margin: 0 }').all).toHaveLength(1);
    expect(pick('.pill { margin: 0 }', { map: null }).all).toEqual([
      'no coverage map yet (global CSS)',
    ]);
  });

  it('counts a spec as looking through the helpers it uses', () => {
    // A colour: only one.spec looks (helpers' look → shade → getComputedStyle).
    expect(pick('.pill, .mod-y { color: blue }').specs).toEqual(['one.spec.ts']);
  });
});
