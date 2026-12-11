import { describe, expect, it } from 'vitest';
import type { Status } from './gitea.ts';
import {
  feedbackFiled,
  landedAt,
  notPassed,
  pickRelease,
  redBreaks,
  type Candidate,
  type PickInput,
} from './release-pick.ts';

const NOW = Date.parse('2026-11-10T22:00:00Z');
const H = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** A status set at `at` (ms). */
const st = (context: string, status = 'success', at = NOW - 4 * H): Status => ({
  context,
  status,
  description: '',
  target_url: '',
  created_at: iso(at),
});

/** Everything main runs on a push's last commit, green, pushed `ago` ms before NOW. */
const green = (ago = 4 * H): Status[] => [
  st('CI / check (push)', 'success', NOW - ago + 5 * 60_000),
  st('CI / site (push)', 'success', NOW - ago),
  st('CI / image (push)', 'success', NOW - ago + 3 * 60_000),
  st('motion 1/2', 'success', NOW - ago + 15 * 60_000),
  st('motion', 'success', NOW - ago + 16 * 60_000),
  st('e2e', 'success', NOW - ago + 25 * 60_000),
];

const c = (sha: string, statuses: Status[], subject = `feat(web): ${sha}`): Candidate => ({
  sha: sha.padEnd(40, '0'),
  subject,
  statuses,
});

/** First-parent history, oldest first: a1 ← b2 ← c3 ← d4 ← e5 (tip). */
const ORDER = ['a1', 'b2', 'c3', 'd4', 'e5'];
const idx = (s: string) => ORDER.findIndex((o) => s.startsWith(o));
const input = (commits: Candidate[], o: Partial<PickInput> = {}): PickInput => ({
  commits,
  now: NOW,
  reds: [],
  feedback: [],
  contains: (b, a) => idx(a) >= 0 && idx(a) <= idx(b),
  same: (a, b) => idx(a) === idx(b),
  ...o,
});

describe('notPassed', () => {
  it('passes a commit with CI, e2e and motion green', () => {
    expect(notPassed(green())).toBeNull();
  });

  it('names what is missing or not green', () => {
    expect(notPassed([])).toBe('no CI of its own');
    expect(notPassed(green().filter((s) => s.context !== 'e2e'))).toBe('no e2e yet');
    expect(notPassed(green().filter((s) => s.context !== 'motion'))).toBe('no motion yet');
    expect(notPassed([...green(), st('visual', 'failure')])).toBe('visual failure');
    expect(notPassed([...green(), st('Android unit / test (push)', 'pending')])).toBe(
      'Android unit / test (push) pending',
    );
    // e2e-main couldn't test it (error): not a pass.
    expect(notPassed([...green().filter((s) => s.context !== 'e2e'), st('e2e', 'error')])).toBe(
      'e2e error',
    );
  });

  it("ignores motion's shards once motion itself passed, and the repo's shared statuses", () => {
    expect(
      notPassed([
        ...green(),
        st('motion 2/2', 'failure'),
        st('motion-nightly 1/2', 'failure'),
        st('land-queue/x', 'pending'),
      ]),
    ).toBe(null);
  });
});

describe('landedAt', () => {
  it('is the first CI status, not a later gate', () => {
    expect(landedAt(green(4 * H))).toBe(NOW - 4 * H);
    expect(landedAt([st('e2e')])).toBeNull();
  });
});

describe('redBreaks', () => {
  it('reads the commits main-red task titles name, open tasks only', () => {
    expect(
      redBreaks([
        { code: 'AAAAaaa1', title: 'e2e red on main: a.spec.ts › x since c3000000' },
        { code: 'BBBBbbb2', title: 'e2e red on main: 2 tests since b2000000..d4000000' },
        { code: 'CCCCccc3', title: 'e2e red on main: y (also on a1000000, the last green)' },
        { code: 'DDDDddd4', title: 'e2e red on main, not reproduced (flaky): z' },
        { code: 'EEEEeee5', title: 'e2e red on main: w since e5000000', done: true },
        { code: 'FFFFfff6', title: 'Fix the since 12345678 thing' },
      ]),
    ).toEqual([
      { sha: 'c3000000', after: false, task: 'AAAAaaa1' },
      { sha: 'b2000000', after: true, task: 'BBBBbbb2' },
      { sha: 'a1000000', after: false, task: 'CCCCccc3' },
    ]);
  });
});

describe('feedbackFiled', () => {
  it("dates an item by its first comment, an unanswered one now; skips the user's questions", () => {
    expect(
      feedbackFiled(
        [
          {
            code: 'fb1',
            title: 'x',
            comments: [
              { createdAt: '2026-11-10T20:00:00Z' },
              { createdAt: '2026-11-10T19:00:00Z' },
            ],
          },
          { code: 'fb2', title: 'y', comments: '[]' },
          { code: 'fb3', title: 'z', assigneeEmail: 'owner@example.com' },
          { code: 'fb4', title: 'w', done: true },
        ],
        NOW,
        'owner@example.com',
      ),
    ).toEqual([
      { code: 'fb1', at: Date.parse('2026-11-10T19:00:00Z') },
      { code: 'fb2', at: NOW },
    ]);
  });

  it('without an owner, an assigned item holds the release like any other', () => {
    const items = [{ code: 'fb3', title: 'z', assigneeEmail: 'owner@example.com' }];
    expect(feedbackFiled(items, NOW, undefined)).toEqual([{ code: 'fb3', at: NOW }]);
  });
});

describe('pickRelease', () => {
  it('picks the newest commit that passed everything, however fresh', () => {
    const r = pickRelease(
      input([
        c('e5', green(10 * 60_000)), // tip: pushed 10 min ago, gates already green
        c('d4', []), // inside a push
        c('c3', green(5 * H)),
      ]),
    );
    expect(r.sha).toBe('e5'.padEnd(40, '0'));
    expect(r.lines.at(-1)).toMatch(/picked e5000000 .*on main for 0\.2 h/);
  });

  it('skips a commit with a red or missing gate', () => {
    const red = [...green(6 * H).filter((s) => s.context !== 'e2e'), st('e2e', 'failure')];
    const r = pickRelease(
      input([
        c('e5', red),
        c(
          'd4',
          green(6 * H).filter((s) => s.context !== 'motion'),
        ),
        c('c3', green(7 * H)),
      ]),
    );
    expect(r.sha).toBe('c3'.padEnd(40, '0'));
    expect(r.lines[0]).toMatch(/not e5000000 .*: e2e failure/);
    expect(r.lines[1]).toMatch(/not d4000000 .*: no motion yet/);
  });

  it('holds back every commit since the last green nightly from a red one until a newer one passes', () => {
    const nightly = (status: string) => ({
      ...st('motion-nightly', status),
      target_url: 'https://n',
    });
    const commits = [
      c('e5', green(1 * H)),
      c('d4', green(2 * H)),
      c('c3', [...green(5 * H), nightly('failure'), st('motion-nightly 1/2', 'failure')]),
      // (Before the red night, after the last green one: it had only an affected-only motion:check,
      // and the break the nightly found may be its own.)
      c('b2', green(7 * H)),
      c('a1', [...green(9 * H), nightly('success')]),
    ];
    const r = pickRelease(input(commits));
    expect(r.sha).toBe('a1'.padEnd(40, '0'));
    expect(r.lines[3]).toBe(
      `  not b2000000 feat(web): b2: the nightly full motion:check is red on c3000000 (https://n)`,
    );
    expect(r.lines[0]).toBe(
      `  not e5000000 feat(web): e5: the nightly full motion:check is red on c3000000 (https://n)`,
    );
    expect(r.lines[2]).toMatch(/not c3000000 .*: motion-nightly failure$/);
    // The next night passes on e5: e5 goes, d4 (between the two) stays held.
    commits[0] = c('e5', [...green(1 * H), nightly('success')]);
    const next = pickRelease(input(commits));
    expect(next.sha).toBe('e5'.padEnd(40, '0'));
    // A pending nightly holds back only its own commit.
    commits[0] = c('e5', [...green(1 * H), nightly('pending')]);
    commits[2] = c('c3', green(5 * H));
    const pending = pickRelease(input(commits));
    expect(pending.sha).toBe('d4'.padEnd(40, '0'));
    expect(pending.lines[0]).toMatch(/not e5000000 .*: motion-nightly pending$/);
  });

  it('holds back commits from a red nightly accessibility check on too, naming it (BJoidY8h)', () => {
    const a11y = (status: string) => ({ ...st('a11y-nightly', status), target_url: 'https://a' });
    const commits = [
      c('e5', green(1 * H)),
      c('d4', [...green(2 * H), a11y('failure')]),
      c('c3', [...green(5 * H), a11y('success')]),
    ];
    const r = pickRelease(input(commits));
    expect(r.sha).toBe('c3'.padEnd(40, '0'));
    expect(r.lines[0]).toBe(
      `  not e5000000 feat(web): e5: the nightly accessibility check is red on d4000000 (https://a)`,
    );
    expect(r.lines[1]).toMatch(/not d4000000 .*: a11y-nightly failure$/);
    // A green night on e5 releases it.
    commits[0] = c('e5', [...green(1 * H), a11y('success')]);
    expect(pickRelease(input(commits)).sha).toBe('e5'.padEnd(40, '0'));
  });

  it('skips commits that contain the break an open main-red task names', () => {
    const commits = [c('e5', green(6 * H)), c('d4', green(7 * H)), c('b2', green(9 * H))];
    // c3 broke it: d4 and e5 have it, b2 doesn't.
    const r = pickRelease(
      input(commits, { reds: [{ sha: 'c3000000', after: false, task: 'T1' }] }),
    );
    expect(r.sha).toBe('b2'.padEnd(40, '0'));
    expect(r.lines[0]).toMatch(
      /e2e red on main since c3000000 \(https:\/\/app\.ensydo\.com\/t\/T1\)/,
    );
    // A range after the green d4: d4 itself is fine.
    expect(
      pickRelease(input(commits, { reds: [{ sha: 'd4000000', after: true, task: 'T2' }] })).sha,
    ).toBe('d4'.padEnd(40, '0'));
    // The breaking commit itself is out too.
    expect(
      pickRelease(input(commits, { reds: [{ sha: 'd4000000', after: false, task: 'T3' }] })).sha,
    ).toBe('b2'.padEnd(40, '0'));
  });

  it('skips commits that landed before a Todo Feedback item was filed', () => {
    const commits = [c('e5', green(4 * H)), c('c3', green(10 * H))];
    // Filed 5 h ago: after c3 landed, before e5.
    const r = pickRelease(input(commits, { feedback: [{ code: 'fb1', at: NOW - 5 * H }] }));
    expect(r.sha).toBe('e5'.padEnd(40, '0'));
    // Filed 1 h ago: both were on ensydo-dev then.
    const none = pickRelease(input(commits, { feedback: [{ code: 'fb2', at: NOW - 1 * H }] }));
    expect(none.sha).toBeNull();
    expect(none.lines.join('\n')).toMatch(
      /Todo Feedback since it landed \(https:\/\/app\.ensydo\.com\/t\/fb2\)/,
    );
  });

  it('picks nothing when no commit qualifies, and says why for each', () => {
    const red = [...green(1 * H).filter((s) => s.context !== 'e2e'), st('e2e', 'failure')];
    const r = pickRelease(input([c('e5', red), c('d4', []), c('c3', [])]));
    expect(r.sha).toBeNull();
    expect(r.lines).toEqual([
      expect.stringMatching(/not e5000000 .*: e2e failure/),
      '  (2 commits inside pushes have no checks of its own)',
    ]);
  });
});
