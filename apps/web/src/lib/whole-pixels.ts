/**
 * Tailwind's spacing (`p-1`, `mt-5`, `gap-2.5`, `size-4`, `leading-5`, …) in whole pixels: it's
 * `calc(var(--spacing) * n)` with `--spacing: 0.25rem`, and the root text is 14 to 18 px, so
 * most steps land on quarter or half pixels (0.25rem = 4.25 px at 17 px) and everything after
 * them on fractions. Rounded each, so what stands still rests on
 * whole pixels at every text size (docs/motion.md, ENQAlKFk). Runs on Tailwind's output (CSS, or
 * the JS module Vite serves it in during dev); vite.config.ts. Browsers without round() (Chromium
 * before 125) get it taken out again: static/old-css.js.
 */
export function wholePixels(css: string): string {
  return (
    css
      // `calc(var(--spacing) * 4)`, `calc(var(--spacing) * -.5)` (minified or not).
      .replace(
        /calc\(var\(--spacing\)\s*\*\s*(-?[\d.]+)\)/g,
        (_, n: string) => `round(calc(var(--spacing) * ${n}), 1px)`,
      )
      // Step 1 is the variable itself: `margin-top: var(--spacing);`.
      .replace(/(:\s*)var\(--spacing\)(\s*[;}]|\s*!important)/g, '$1round(var(--spacing), 1px)$2')
  );
}
