import { describe, expect, it } from 'vitest';
import { ALL_SCENARIOS, LAB_SCENARIOS, SCENARIOS, SMOKE } from './scenarios';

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
