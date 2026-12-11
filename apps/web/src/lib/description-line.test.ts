import { describe, expect, it } from 'vitest';
import { descriptionLine } from './description-line.js';

describe('descriptionLine', () => {
  it('joins lines with a dot and drops empty ones', () => {
    expect(descriptionLine('Call first\n\n  then write \n')).toBe('Call first · then write');
  });
  it('drops leading Markdown marks', () => {
    expect(descriptionLine('# Plan\n- [ ] milk\n- [x] eggs\n* bread\n2. jam\n> quote')).toBe(
      'Plan · milk · eggs · bread · jam · quote',
    );
  });
  it('keeps a line that only looks like one', () => {
    expect(descriptionLine('-5 degrees\n#hashtag')).toBe('-5 degrees · #hashtag');
  });
  it('is empty without a description', () => {
    expect(descriptionLine('  \n ')).toBe('');
  });
});
