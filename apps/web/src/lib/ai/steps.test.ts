import { describe, expect, it } from 'vitest';
import { MAX_STEPS, readSteps, stepsRequest } from './steps';

describe('Suggest steps (a9p7Ewvq)', () => {
  it('sends the task, its list and the steps it has', () => {
    const r = stepsRequest({
      title: 'Move flat',
      body: 'By the\nend of January',
      checklist: ['Find van'],
      subtasks: ['Pack books'],
      list: 'Home',
      today: '2026-12-03',
      language: 'German',
    });
    const text = r.messages[0]!.content;
    expect(text).toContain('Task: Move flat');
    expect(text).toContain('Description: By the end of January');
    expect(text).toContain('Checklist: Find van');
    expect(text).toContain('Subtasks it has: Pack books');
    expect(r.system).toContain('German');
    expect(r.schema).toMatchObject({ required: ['steps'] });
  });

  it('reads steps: trimmed, no bullets, no repeats or ones it has, at most 8', () => {
    expect(
      readSteps(
        { steps: [' 1. Book a van ', '- Pack books', 'book a van', 3, '', ...'abcdefghij'] },
        ['Pack books'],
      ),
    ).toEqual(['Book a van', 'a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(readSteps({ steps: 'no' })).toEqual([]);
    expect(readSteps(null)).toEqual([]);
    expect(MAX_STEPS).toBe(8);
  });
});
