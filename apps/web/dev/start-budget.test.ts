import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SLACK_KB, verdict, type Budget } from './start-budget.ts';

const budget: Budget = { kb: 1000, why: 'test' };

describe('start-budget', () => {
  it('fails over the budget, and says how to go on', () => {
    const { error } = verdict(1000.5 * 1024, budget);
    expect(error).toMatch(/1000\.5 KB gzipped, over the budget of 1000 KB/);
    expect(error).toMatch(/start-budget\.json/);
  });

  it('passes at the budget and just under it', () => {
    expect(verdict(1000 * 1024, budget).error).toBeUndefined();
    expect(verdict((1000 - SLACK_KB) * 1024, budget).note).not.toMatch(/lower/);
  });

  it('asks for a lower limit when the start got smaller, without failing', () => {
    const { error, note } = verdict(990.2 * 1024, budget);
    expect(error).toBeUndefined();
    expect(note).toMatch(/lower "kb" in apps\/web\/start-budget\.json to 993/);
  });

  it("keeps the repo's budget a whole number with a reason", () => {
    const repo = JSON.parse(
      readFileSync(new URL('../start-budget.json', import.meta.url), 'utf8'),
    ) as Budget;
    expect(Number.isInteger(repo.kb) && repo.kb > 0).toBe(true);
    expect(repo.why.length).toBeGreaterThan(10);
  });
});
