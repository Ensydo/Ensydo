import { describe, expect, it } from 'vitest';
import { wholePixels } from './whole-pixels';

describe('wholePixels', () => {
  it('rounds every spacing step, minified or not', () => {
    expect(wholePixels('.mt-5{margin-top:calc(var(--spacing) * 5)}')).toBe(
      '.mt-5{margin-top:round(calc(var(--spacing) * 5), 1px)}',
    );
    expect(wholePixels('.-mx-0\\.5 {\n  margin-inline: calc(var(--spacing)*-.5);\n}')).toBe(
      '.-mx-0\\.5 {\n  margin-inline: round(calc(var(--spacing) * -.5), 1px);\n}',
    );
  });

  it('rounds step 1, which is the variable on its own', () => {
    expect(wholePixels('.mt-1{margin-top:var(--spacing)}.p-1{padding:var(--spacing);}')).toBe(
      '.mt-1{margin-top:round(var(--spacing), 1px)}.p-1{padding:round(var(--spacing), 1px);}',
    );
    expect(wholePixels('.p-1{padding: var(--spacing) !important}')).toBe(
      '.p-1{padding: round(var(--spacing), 1px) !important}',
    );
  });

  it('leaves the variable itself and other uses alone', () => {
    const css =
      ':root{--spacing:.25rem}.x{--tw-enter-translate-y:calc(1*var(--spacing)*-1);width:calc(100% - 1rem)}';
    expect(wholePixels(css)).toBe(css);
  });
});
