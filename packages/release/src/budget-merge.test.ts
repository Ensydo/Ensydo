import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BUDGET_FILE, mergeBudget, rebaseResolving } from './budget-merge.ts';
import { Git } from './git.ts';
import { pickStack } from './land-bisect.ts';

const file = (kb: number, why: string, extra: Record<string, unknown> = {}) =>
  `${JSON.stringify({ kb, why, ...extra }, null, 2)}\n`;
const BASE = 'First. 2026-12-01, 1293: the +.';

describe('mergeBudget (Mq6LglPt)', () => {
  it("adds the branch's growth to main's limit and its entry to main's why", () => {
    const r = mergeBudget(
      file(1293, BASE),
      file(1296, `${BASE} 2026-12-02, 1296: menus (Xt2CW60h).`),
      file(1295, `${BASE} 2026-12-02, 1295: chips (b67UPNpV) measured 1294.1 KB.`),
    );
    expect(r).toEqual({
      text: file(
        1298,
        `${BASE} 2026-12-02, 1296: menus (Xt2CW60h). 2026-12-02, 1298: chips (b67UPNpV) measured 1294.1 KB.`,
      ),
      note: `${BUDGET_FILE}: main's 1296 KB + this branch's 2 KB = 1298 KB (merged by dev/land; main's image build checks it)`,
    });
  });

  it("keeps main's limit when the branch lowered it or left it", () => {
    for (const kb of [1290, 1293]) {
      const r = mergeBudget(file(1293, BASE), file(1296, `${BASE} M.`), file(kb, `${BASE} B.`));
      expect(r).toMatchObject({ text: file(1296, `${BASE} M. B.`) });
      expect('note' in r && r.note).toMatch(/kept main's 1296 KB/);
    }
  });

  it("leaves the entry's text alone when the branch's number isn't named once", () => {
    const r = mergeBudget(
      file(1293, BASE),
      file(1294, `${BASE} M.`),
      file(1295, `${BASE} 1295: a, 1295: b.`),
    );
    expect(r).toMatchObject({ text: file(1296, `${BASE} M. 1295: a, 1295: b.`) });
  });

  it('keeps main’s key order and other keys', () => {
    const r = mergeBudget(
      file(1293, BASE, { x: 1 }),
      `${JSON.stringify({ why: `${BASE} M.`, x: 1, kb: 1294 }, null, 2)}\n`,
      file(1294, `${BASE} B.`, { x: 1 }),
    );
    expect('text' in r && r.text).toBe(
      `${JSON.stringify({ why: `${BASE} M. B.`, x: 1, kb: 1295 }, null, 2)}\n`,
    );
  });

  it('refuses what is a real conflict', () => {
    const cases: [string, string, string][] = [
      [file(1293, BASE), file(1294, `${BASE} M.`), file(1295, 'Rewritten.')],
      [file(1293, BASE), file(1294, `${BASE} M.`), '{ broken'],
      [file(1293, BASE), file(1294, `${BASE} M.`), JSON.stringify({ kb: '1295', why: BASE })],
      [file(1293, BASE, { x: 1 }), file(1294, `${BASE} M.`, { x: 1 }), file(1295, BASE, { x: 2 })],
      [file(1293, BASE), file(1294, `${BASE} M.`), file(1295, BASE, { x: 2 })],
    ];
    for (const [b, m, o] of cases) expect(mergeBudget(b, m, o)).toHaveProperty('error');
  });
});

describe('rebaseResolving and pickStack in a real repo (Mq6LglPt)', () => {
  const root = mkdtempSync(join(tmpdir(), 'budget-merge-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const write = (path: string, text: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = (msg: string, files: Record<string, string>) => {
    for (const [p, t] of Object.entries(files)) write(p, t);
    git('add', '-A');
    git('commit', '-q', '-m', msg);
    return git('rev-parse', 'HEAD');
  };
  const budget = () => JSON.parse(readFileSync(join(root, BUDGET_FILE), 'utf8'));

  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 'T');
  git('config', 'commit.gpgsign', 'false');
  const base = commit('feat: base', { [BUDGET_FILE]: file(1293, BASE), 'a.txt': 'a\n' });
  // main: another landing raised the budget
  const main = commit('feat: menus (X)', {
    [BUDGET_FILE]: file(1296, `${BASE} 2026-12-02, 1296: menus.`),
    'menus.txt': 'm\n',
  });
  // the branch: another author's commit, then two raising it with an unrelated one between
  git('checkout', '-q', '-b', 'chips', base);
  write('w.txt', 'w\n');
  git('add', 'w.txt');
  git('-c', 'user.name=Worker', 'commit', '-q', '-m', 'test: by another author');
  commit('feat: chips (B)', {
    [BUDGET_FILE]: file(1295, `${BASE} 2026-12-02, 1295: chips.`),
    'chips.txt': 'c\n',
  });
  commit('docs: note', { 'note.txt': 'n\n' });
  const tip = commit('feat: more chips (B)', {
    [BUDGET_FILE]: file(1296, `${BASE} 2026-12-02, 1295: chips. 2026-12-02, 1296: more.`),
  });

  it('rebases through every budget conflict, keeping messages and authors', () => {
    const r = rebaseResolving(new Git(root), main);
    expect(r.ok).toBe(true);
    expect(r.notes).toEqual([
      expect.stringMatching(/main's 1296 KB \+ this branch's 2 KB = 1298 KB/),
      expect.stringMatching(/main's 1298 KB \+ this branch's 1 KB = 1299 KB/),
    ]);
    expect(budget()).toEqual({
      kb: 1299,
      why: `${BASE} 2026-12-02, 1296: menus. 2026-12-02, 1298: chips. 2026-12-02, 1299: more.`,
    });
    expect(git('log', '--format=%s', `${main}..HEAD`).split('\n')).toEqual([
      'feat: more chips (B)',
      'docs: note',
      'feat: chips (B)',
      'test: by another author',
    ]);
    expect(git('log', '-1', '--format=%an', 'HEAD~3')).toBe('Worker');
    expect(git('status', '--porcelain')).toBe('');
    expect(git('rev-parse', 'HEAD~4')).toBe(main);
  });

  it('stops, conflict left in place, when another file conflicts too', () => {
    git('checkout', '-q', '-b', 'clash', base);
    commit('feat: clash', {
      [BUDGET_FILE]: file(1294, `${BASE} clash.`),
      'menus.txt': 'other\n',
    });
    const r = rebaseResolving(new Git(root), main);
    expect(r).toEqual({ ok: false, notes: [] });
    expect(git('diff', '--name-only', '--diff-filter=U').split('\n').sort()).toEqual([
      BUDGET_FILE,
      'menus.txt',
    ]);
    git('rebase', '--abort');
  });

  it('stops when the budget itself is a real conflict', () => {
    git('checkout', '-q', '-b', 'rewrite', base);
    commit('feat: rewrite', { [BUDGET_FILE]: file(1294, 'Rewritten.') });
    expect(rebaseResolving(new Git(root), main)).toEqual({ ok: false, notes: [] });
    git('rebase', '--abort');
  });

  it("a batch's stack takes a member that raised the budget too", () => {
    git('checkout', '-q', '--detach', base);
    const s = pickStack(root, [`${base}..${main}`, `${base}..${tip}`])!;
    expect(s.took).toEqual([true]);
    expect(budget().kb).toBe(1299);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('a branch that only lowered it: the rebase drops the emptied commit, the stack skips it', () => {
    git('checkout', '-q', '-b', 'lower', base);
    commit('perf: smaller', { [BUDGET_FILE]: file(1290, BASE) });
    const lowered = commit('feat: after', { 'after.txt': 'z\n' });
    const r = rebaseResolving(new Git(root), main);
    expect(r.ok).toBe(true);
    expect(r.notes).toEqual([expect.stringMatching(/kept main's 1296 KB/)]);
    expect(git('log', '--format=%s', `${main}..HEAD`)).toBe('feat: after');
    expect(budget().kb).toBe(1296);
    git('checkout', '-q', '--detach', main);
    const ours = commit('feat: ours', { 'ours.txt': 'o\n' });
    git('checkout', '-q', '--detach', main);
    const s = pickStack(root, [`${main}..${ours}`, `${base}..${lowered}`]);
    expect(s?.took).toEqual([true]);
    expect(git('log', '--format=%s', `${main}..HEAD`).split('\n')).toEqual([
      'feat: after',
      'feat: ours',
    ]);
    expect(git('status', '--porcelain')).toBe('');
  });
});
