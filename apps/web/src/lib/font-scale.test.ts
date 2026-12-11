import { describe, expect, it } from 'vitest';
import { fontScale } from './font-scale';

describe('fontScale', () => {
  const root = (scale?: string) => {
    const el = { dataset: {} as DOMStringMap } as HTMLElement;
    if (scale !== undefined) el.dataset.fontScale = scale;
    return el;
  };
  it('is what app.html measured', () => {
    expect(fontScale(root('1.5'))).toBe(1.5);
    expect(fontScale(root('0.85'))).toBe(0.85);
  });
  it('is 1 where nothing zooms the text', () => {
    expect(fontScale(root())).toBe(1);
    expect(fontScale(root(''))).toBe(1);
    expect(fontScale(root('nonsense'))).toBe(1);
  });
});
