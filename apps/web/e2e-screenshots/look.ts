/**
 * `LOOK_CHECK=1 pnpm screenshots`: a run made to be compared with another one, element by element
 * and pixel by pixel (dev/look-diff.ts), to show that a change to the code changes nothing on the
 * screen. The account has the same name in every run, phones have a notch and a home indicator (the
 * insets are 0 in a browser, so a wrong safe-area padding would look right), and beside each
 * picture lies what every element of the page looks like: a picture shows one screenful, this
 * also what's scrolled away.
 */
import type { Page } from '@playwright/test';

export const LOOK = process.env.LOOK_CHECK === '1';

/** A phone's status bar and home indicator (CSS px) */
export const INSETS = { top: 47, bottom: 34 };

/**
 * Every element: its tag, its box and all its computed styles with ::before and ::after. The
 * styles are numbers into a list of the distinct ones, so a screen stays a few hundred kB.
 * (No class names: they may change, what they come to may not.)
 */
export function lookOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    const seen = new Map<string, number>();
    const styles: string[] = [];
    const elements: [string, string, number, number, number][] = [];
    // (No named functions in here: the test runner may wrap them in a helper the page doesn't have.)
    for (const el of document.body.querySelectorAll('*')) {
      if (el instanceof HTMLScriptElement || el instanceof HTMLStyleElement) continue;
      const box = el.getBoundingClientRect();
      const ids = [null, '::before', '::after'].map((pseudo) => {
        const css = getComputedStyle(el, pseudo);
        if (pseudo && (css.content === 'none' || css.content === 'normal')) return -1;
        let text = '';
        for (const name of css) text += `${name}:${css.getPropertyValue(name)};`;
        let id = seen.get(text);
        if (id === undefined) {
          id = styles.length;
          seen.set(text, id);
          styles.push(text);
        }
        return id;
      });
      elements.push([
        el.tagName.toLowerCase(),
        [box.x, box.y, box.width, box.height].map((n) => Math.round(n * 100) / 100).join(' '),
        ids[0]!,
        ids[1]!,
        ids[2]!,
      ]);
    }
    return JSON.stringify({ styles, elements });
  });
}
