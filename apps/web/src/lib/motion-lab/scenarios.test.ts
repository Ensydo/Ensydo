import { describe, expect, it } from 'vitest';
import {
  ALL_SCENARIOS,
  DEMO_HABITS,
  DEMO_LISTS,
  LAB_SCENARIOS,
  PATH_LISTS,
  SCENARIOS,
  SMOKE,
  matchesTitle,
} from './scenarios';

describe('the scenarios motion:check plays (SMOKE)', () => {
  it('are all on the stage, each named once', () => {
    const named = Object.values(SMOKE).flat();
    expect(new Set(named).size, 'a scenario named twice').toBe(named.length);
    const staged = new Set(ALL_SCENARIOS.map((s) => s.id));
    expect(named.filter((id) => !staged.has(id))).toEqual([]);
    expect(SCENARIOS.map((s) => s.id).sort()).toEqual([...named].sort());
  });

  it('leave the rest to the playground, the labs and the specs, never a scenario twice', () => {
    const ids = ALL_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(SCENARIOS.length + LAB_SCENARIOS.length).toBe(ids.length);
  });
});

describe('every scenario', () => {
  // A list or task renamed in the demo data but not where a scenario names it left the stage
  // without a list to show: the scenario timed out waiting for it.
  it('names a list and tasks the stage seeds for it', () => {
    const missing = ALL_SCENARIOS.flatMap((s) => {
      const path = PATH_LISTS.some((l) => l.name === s.list) ? PATH_LISTS : [];
      const lists = [...DEMO_LISTS, ...path, ...(s.lists ?? [])];
      const names = lists.map((l) => l.name);
      const tasks = lists.flatMap((l) => [
        ...(l.tasks ?? []),
        ...(l.sections ?? []).flatMap((x) => x.tasks),
      ]);
      const habits = [...DEMO_HABITS, ...(s.habitsIn ?? []).map((h) => h.name)];
      const titles = [...tasks.flatMap((t) => [t.title, ...(t.subtasks ?? [])]), ...habits];
      return [
        ...[s.list, s.otherList].filter((n) => n !== undefined && !names.includes(n)),
        ...[s.task, s.other].filter((t) => !titles.some((x) => matchesTitle(x, t))),
      ].map((what) => `${s.id}: ${what}`);
    });
    expect(missing).toEqual([]);
  });
});
