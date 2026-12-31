import { describe, expect, it } from 'vitest';
import { choiceAt } from './choice-keys';

describe('the arrows in a group of choices', () => {
  it('go on and back, around the ends', () => {
    expect(choiceAt('ArrowDown', 0, 3)).toBe(1);
    expect(choiceAt('ArrowRight', 2, 3)).toBe(0);
    expect(choiceAt('ArrowUp', 1, 3)).toBe(0);
    expect(choiceAt('ArrowLeft', 0, 3)).toBe(2);
  });
  it('Home and End go to the ends; other keys are not ours', () => {
    expect(choiceAt('Home', 2, 3)).toBe(0);
    expect(choiceAt('End', 0, 3)).toBe(2);
    expect(choiceAt('a', 0, 3)).toBeNull();
    expect(choiceAt('Enter', 0, 3)).toBeNull();
  });
});
