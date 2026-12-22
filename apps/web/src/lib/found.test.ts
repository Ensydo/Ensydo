// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { found } from './found';

// (What it's in is asked with a descendant selector: happy-dom ignores `:not([data-card] *)`.)
const SELECTOR = '[data-card] [data-top]:not(.edge), [data-card] .sticky.top-0:not(.edge)';
const BY = { own: ['data-top', 'class'], around: ['data-card'] };

/** The same numbers every run */
function random(seed: number) {
  return (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return Math.floor((seed / 2 ** 31) * n);
  };
}

describe('found', () => {
  let stop = () => {};
  afterEach(() => {
    stop();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it.each([1, 2, 3, 4])('is what a search finds, whatever changes (%i)', async (seed) => {
    // happy-dom's own looks for a selector's ancestors only below the element asked; a browser
    // looks in the whole page.
    vi.spyOn(Element.prototype, 'querySelector').mockImplementation(function (this: Element, s) {
      return [...this.querySelectorAll('*')].find((el) => el.matches(s as string)) ?? null;
    });
    const pick = random(seed);
    const root = document.createElement('div');
    document.body.append(root);
    const f = found(root, SELECTOR, BY);
    stop = f.stop;
    const make = (deep = 0): HTMLElement => {
      const el = document.createElement('div');
      if (!pick(4)) el.setAttribute('data-top', '');
      if (!pick(4))
        el.className = ['sticky', 'sticky top-0', 'top-0 edge', 'sticky top-0 edge'][pick(4)]!;
      if (!pick(3)) el.setAttribute('data-card', '');
      if (deep < 2) for (let i = pick(3); i > 0; i--) el.append(make(deep + 1));
      return el;
    };
    let seen = 0;
    for (let step = 0; step < 600; step++) {
      for (let i = pick(3); i >= 0; i--) {
        const all = [root, ...root.querySelectorAll('*')];
        const at = all[pick(all.length)]!;
        const other = all[pick(all.length)]!;
        const what = pick(6);
        if (what < 2 && all.length < 60) at.append(make());
        else if (what === 2 && at !== root) at.remove();
        else if (what === 3 && at !== root && !at.contains(other)) other.prepend(at);
        else if (what === 4 && at !== root) at.toggleAttribute(['data-top', 'data-card'][pick(2)]!);
        else if (at !== root) at.classList.toggle(['sticky', 'top-0', 'edge'][pick(3)]!);
      }
      // Asked in the same task as the change, and later.
      if (pick(2)) await Promise.resolve();
      const real = [...root.querySelectorAll(SELECTOR)];
      expect(f.all()).toEqual(real);
      seen += real.length;
    }
    expect(seen).toBeGreaterThan(600);
  });

  it('does not search again for what has nothing to do with it', async () => {
    document.body.innerHTML = '<ul data-card><li data-top></li><li id="row"></li></ul>';
    const root = document.querySelector('ul')!;
    const f = found(root, SELECTOR, BY);
    stop = f.stop;
    const search = vi.spyOn(root, 'querySelectorAll');
    expect(f.all()).toHaveLength(1);
    for (let i = 0; i < 20; i++) {
      const row = document.createElement('li');
      row.innerHTML = '<span class="top-0">A row</span>';
      root.append(row);
      root.querySelector('#row')!.className = `lit-${i}`;
      if (i > 5) root.children[4]!.remove();
      await Promise.resolve();
      expect(f.all()).toHaveLength(1);
    }
    expect(search).toHaveBeenCalledTimes(1);
  });
});
