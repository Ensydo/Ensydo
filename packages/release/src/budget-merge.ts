/**
 * dev/land resolves a conflict in apps/web/start-budget.json by itself (Mq6LglPt): two branches
 * that each raise the start budget always conflict there (both change `kb` and append to `why`),
 * and every such conflict cost a worker round-trip and a queue slot (four landings on
 * 2026-12-01/02). Any other conflicted file is a real conflict: then nothing is resolved.
 *
 * The merge: main's `kb` plus this branch's own growth (its `kb` minus the one it started from),
 * and main's `why` plus the text the branch appended to it. The budget measures gzipped bytes of
 * the start's files, so two changes' growth adds up (each raise keeps its own ~1 KB headroom);
 * main's image build (START_BUDGET=enforce) still checks the sum.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Git } from './git.ts';
import { squashBase } from './squash.ts';

export const BUDGET_FILE = 'apps/web/start-budget.json';

type Budget = { kb: number; why: string } & Record<string, unknown>;

function parse(text: string, side: string): Budget {
  const b = JSON.parse(text) as Budget;
  if (typeof b.kb !== 'number' || typeof b.why !== 'string')
    throw new Error(`${side}: no numeric "kb" and string "why"`);
  return b;
}

/**
 * The three sides of a conflict (`base`: where the branch's commit started; `main`: what the
 * commit is replayed onto; `branch`: the commit's version): the merged file, or why it can't be.
 */
export function mergeBudget(
  base: string,
  main: string,
  branch: string,
): { text: string; note: string } | { error: string } {
  let b: Budget, m: Budget, o: Budget;
  try {
    b = parse(base, 'base');
    m = parse(main, 'main');
    o = parse(branch, 'branch');
  } catch (err) {
    return { error: `not a start budget: ${err instanceof Error ? err.message : String(err)}` };
  }
  const keys = (x: Budget) => JSON.stringify(Object.keys(x).sort());
  if (keys(b) !== keys(m) || keys(b) !== keys(o)) return { error: 'the sides have different keys' };
  for (const k of Object.keys(b))
    if (k !== 'kb' && k !== 'why' && JSON.stringify(o[k]) !== JSON.stringify(b[k]))
      return { error: `the branch changed "${k}"` };
  if (!o.why.startsWith(b.why))
    return { error: 'the branch rewrote "why" instead of adding to it' };
  const grew = Math.round((o.kb - b.kb) * 10) / 10;
  // A branch that lowered the limit measured without main's new code: keep main's (the build
  // says when it can go lower).
  const kb = grew > 0 ? Math.round((m.kb + grew) * 10) / 10 : m.kb;
  let added = o.why.slice(b.why.length);
  // The branch's entry names the limit it set ("2026-12-02, 1296: …"): now it's the merged one.
  const named = new RegExp(`(^|[^\\d.])${String(o.kb).replace('.', '\\.')}(?=:)`, 'g');
  if (grew > 0 && kb !== o.kb && (added.match(named) ?? []).length === 1)
    added = added.replace(named, `$1${kb}`);
  const text = `${JSON.stringify({ ...m, kb, why: m.why + added }, null, 2)}\n`;
  const note =
    grew > 0
      ? `${BUDGET_FILE}: main's ${m.kb} KB + this branch's ${grew} KB = ${kb} KB (merged by dev/land; main's image build checks it)`
      : `${BUDGET_FILE}: kept main's ${m.kb} KB, the branch didn't raise it (merged by dev/land)`;
  return { text, note };
}

/**
 * In a conflicted rebase or cherry-pick: when start-budget.json is the only unmerged file, writes
 * the merge, stages it and returns what it did; otherwise (another file, or a budget it can't
 * merge) changes nothing and returns null.
 */
export function resolveBudget(git: Git): string | null {
  let unmerged: string[];
  try {
    unmerged = [
      ...new Set(git.run('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)),
    ];
  } catch {
    return null;
  }
  if (unmerged.length !== 1 || unmerged[0] !== BUDGET_FILE) return null;
  let sides: string[];
  try {
    sides = [1, 2, 3].map((n) => git.run('show', `:${n}:${BUDGET_FILE}`));
  } catch {
    return null; // added or deleted on one side: not a raise
  }
  const r = mergeBudget(sides[0]!, sides[1]!, sides[2]!);
  if ('error' in r) return null;
  const file = join(git.run('rev-parse', '--show-toplevel'), BUDGET_FILE);
  writeFileSync(file, r.text);
  git.run('add', file);
  return r.note;
}

/**
 * `git rebase <onto>` (only the branch's own commits `--onto` it when <onto> is the squashed
 * history, squash.ts), resolving start-budget.json's conflicts on the way: whether it's through
 * (false: a conflict it can't resolve, left in place for the caller to show and abort), and the
 * notes of what it merged.
 */
export function rebaseResolving(git: Git, onto: string): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  // A branch from before the squash: only its own commits, onto the new history (squash.ts).
  let from: string | null;
  try {
    from = squashBase(git, onto);
  } catch (e) {
    return { ok: false, notes: [(e as Error).message] };
  }
  if (from)
    notes.push(
      `${onto} is the squashed history: rebased this branch's commits beyond the old main (${from.slice(0, 12)}) onto it`,
    );
  let ok = git.ok('rebase', ...(from ? ['--onto', onto, from] : [onto]));
  for (let i = 0; !ok && i < 100; i++) {
    const note = resolveBudget(git);
    if (!note) break;
    notes.push(note);
    ok = git.ok('rebase', '--continue');
  }
  return { ok, notes };
}
