import { describe, expect, it } from 'vitest';
import {
  bannerWhere,
  buildReport,
  cleanMessage,
  cleanStack,
  reportRows,
  screenOf,
  type ReportContext,
} from './asked-report';

const ctx: ReportContext = {
  version: '0.700.0',
  platform: 'web',
  pathname: '/today',
  now: Date.UTC(2026, 10, 20, 8),
  uptime: 61_234.5,
};

/** Task details a person typed: none of them may be in a report. */
const TITLE = 'Buy milk for Anna';
const NOTE = 'Call the doctor about the results';
const TAG = 'Familie';
const LIST = 'Geheimprojekt';
const FILE = 'Kontoauszug-2026.pdf';
const SEARCH = 'divorce lawyer';
const EMAIL = 'anna@example.com';
const DETAILS = [TITLE, NOTE, TAG, LIST, FILE, SEARCH, EMAIL];

function stackWith(...frames: string[]) {
  return ['Error: whatever', ...frames.map((f) => `    ${f}`)].join('\n');
}

describe('a report carries no task details', () => {
  const cases: [string, unknown, string?][] = [
    ['a quoted title', new Error(`Cannot save "${TITLE}"`)],
    ['single quotes', new TypeError(`Cannot read properties of '${NOTE}'`)],
    ['typographic quotes', new Error(`Liste „${LIST}“ fehlt`)],
    ['backticks', new Error(`tag \`${TAG}\` unknown`)],
    ['an object printed as JSON', new Error(`bad row {"title":"${TITLE}","tags":["${TAG}"]}`)],
    ['an email', new Error(`invite failed for ${EMAIL}`)],
    ['a URL with a search', new Error(`fetch https://app.ensydo.com/search?q=${SEARCH} failed`)],
    ['a tag path', new Error(`no route /tag/${TAG}`)],
    ['a quoted file name', new Error(`upload of '${FILE}' failed`)],
    ['a thrown string', `"${TITLE}" broke`],
    // An object thrown: only its type goes, it could be a task.
    ['a thrown object', { title: TITLE, note: NOTE }],
    ['a thrown array', [TITLE, NOTE]],
  ];

  for (const [name, err] of cases)
    it(name, () => {
      const sent = JSON.stringify(buildReport('uncaught', 'uncaught', err, ctx));
      for (const detail of DETAILS) expect(sent).not.toContain(detail);
    });

  it('a stack whose frames hold a title, a search and an ID', () => {
    const err = new Error('boom');
    err.stack = stackWith(
      `at save (https://app.ensydo.com/l/AbCdEfGh?q=${encodeURIComponent(SEARCH)}:1:2)`,
      `at Object.<anonymous> ("${TITLE}":3:4)`,
      `at https://app.ensydo.com/tag/${TAG}/x.js:5:6`,
    );
    const sent = JSON.stringify(buildReport('crash', 'list-view', err, ctx));
    for (const detail of [...DETAILS, encodeURIComponent(SEARCH), 'AbCdEfGh'])
      expect(sent).not.toContain(detail);
  });

  it('lines of a stack that are not frames (a message spread over lines) are dropped', () => {
    const err = new Error(`first\n${TITLE}\n${NOTE}`);
    const report = buildReport('crash', 'x', err, ctx);
    expect(report.stack.join('\n')).not.toContain(TITLE);
    expect(report.stack.join('\n')).not.toContain(NOTE);
  });

  it("a banner's key built from a file name sends only its stem", () => {
    expect(bannerWhere(`attach:${FILE}`)).toBe('attach');
    const sent = JSON.stringify(buildReport('banner', `attach:${FILE}`, undefined, ctx));
    expect(sent).not.toContain('Kontoauszug');
  });

  it('a where that a person could have typed keeps only our characters', () => {
    expect(buildReport('crash', `Part ${TITLE}!`, new Error('x'), ctx).where).toMatch(
      /^[a-z0-9 :._-]+$/,
    );
  });

  it('the screen is the path’s shape, never the path', () => {
    const shapes: [string, string][] = [
      ['/', '/'],
      ['/today', '/today'],
      ['/routines', '/routines'],
      ['/habits', '/other'],
      ['/l/AbCdEfGh', '/l/:id'],
      ['/t/AbCdEfGh/anything', '/t/:id'],
      [`/tag/${TAG}`, '/tag'],
      [`/search/${SEARCH}`, '/search'],
      ['/settings/privacy', '/settings/privacy'],
      [`/settings/${TITLE}`, '/settings'],
      [`/${LIST}`, '/other'],
      ['/today?q=x#y', '/today'],
    ];
    for (const [path, shape] of shapes) expect(screenOf(path)).toBe(shape);
  });

  it('has exactly the fields it declares, and the rows show every one sent', () => {
    const report = buildReport('crash', 'list-view', new TypeError('x is undefined'), ctx);
    expect(Object.keys(report).sort()).toEqual(
      [
        'at',
        'kind',
        'message',
        'platform',
        'screen',
        'source',
        'stack',
        'uptime',
        'version',
        'where',
      ].sort(),
    );
    const shown = reportRows(report).map((r) => r.field);
    // `kind` is derived from where, the name and the first frame, all shown.
    for (const field of Object.keys(report))
      if (field !== 'kind' && field !== 'source' && field !== 'platform')
        expect(shown).toContain(field);
  });
});

describe('what a report keeps', () => {
  it('the error’s name and message, our words intact', () => {
    expect(buildReport('crash', 'x', new TypeError("can't read x of undefined"), ctx).message).toBe(
      "TypeError: can't read x of undefined",
    );
  });

  it('version, platform, screen, when and how long since start', () => {
    const r = buildReport('banner', 'save', undefined, { ...ctx, pathname: '/l/AbCdEfGh' });
    expect(r).toMatchObject({
      source: 'banner',
      where: 'save',
      version: '0.700.0',
      platform: 'web',
      screen: '/l/:id',
      at: ctx.now,
      uptime: 61_235,
    });
  });

  it('the frames of a Chrome and a Firefox stack', () => {
    expect(
      cleanStack(
        stackWith(
          'at f (https://app.ensydo.com/_app/immutable/chunks/abc.js:12:345)',
          'at g (x.js:1:2)',
        ),
      ),
    ).toEqual([
      'at f (https://app.ensydo.com/_app/immutable/chunks/abc.js:12:345)',
      'at g (x.js:1:2)',
    ]);
    expect(cleanStack('f@https://app.ensydo.com/_app/abc.js:1:2\n@x.js:3:4')).toEqual([
      'f@https://app.ensydo.com/_app/abc.js:1:2',
      '@x.js:3:4',
    ]);
  });

  it('a long message and a long stack are cut short', () => {
    expect(cleanMessage('a '.repeat(1000)).length).toBeLessThanOrEqual(300);
    const err = new Error('x');
    err.stack = stackWith(...Array.from({ length: 100 }, (_, i) => `at f${i} (x.js:${i}:1)`));
    expect(buildReport('crash', 'x', err, ctx).stack).toHaveLength(30);
  });
});

describe('kinds', () => {
  const at = (line: number, message: string) => {
    const err = new TypeError(message);
    err.stack = stackWith(`at f (https://app.ensydo.com/_app/abc.js:${line}:9)`);
    return err;
  };

  it('the same bug with another value is the same kind', () => {
    expect(buildReport('crash', 'list', at(12, 'a'), ctx).kind).toBe(
      buildReport('crash', 'list', at(12, 'b'), ctx).kind,
    );
  });

  it('another place in the code, another part or another source is another kind', () => {
    const kind = buildReport('crash', 'list', at(12, 'a'), ctx).kind;
    expect(buildReport('crash', 'list', at(13, 'a'), ctx).kind).not.toBe(kind);
    expect(buildReport('crash', 'board', at(12, 'a'), ctx).kind).not.toBe(kind);
    expect(buildReport('uncaught', 'list', at(12, 'a'), ctx).kind).not.toBe(kind);
  });
});

describe('banners and kinds as sent', () => {
  it('only banners of things that failed ask, by their key’s stem', async () => {
    const { reportedBanner } = await import('./asked-report');
    for (const key of ['save', 'read', `attach:${FILE}`, 'task-not-saved'])
      expect(reportedBanner(key)).toBe(true);
    for (const key of ['plan-sync', 'reset-revoked', 'passkey-offer', 'support'])
      expect(reportedBanner(key)).toBe(false);
  });

  it('a kind has only our characters and fits the server’s limit, however long the frame', () => {
    const err = new Error('x');
    err.stack = stackWith(`at f (https://x/${'VeryLongChunkName'.repeat(30)}.js:1:2)`);
    const kind = buildReport('crash', 'list', err, ctx).kind;
    expect(kind.length).toBeLessThanOrEqual(200);
    expect(kind).toMatch(/^[a-z0-9 :._-]+$/);
  });

  it('a thrown string sends its type, not its text', () => {
    expect(buildReport('uncaught', 'unhandled', 'Buy milk broke', ctx).message).toBe('string');
  });
});
