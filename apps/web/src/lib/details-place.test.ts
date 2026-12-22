// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeDetails } from './details-place';

/** Rows of one section, each `[title width, details width]` px in a line of 400 px */
let widths = new WeakMap<Element, number>();
const LINE = 400;
const FITS = 100;
const TOO_WIDE = 380;
let stops: (() => void)[] = [];
let section: HTMLElement;

function row(title: number): HTMLElement {
  const p = document.createElement('p');
  p.innerHTML =
    '<span data-testid="task-title">Title</span><span data-testid="task-meta"><i>x</i></span>';
  widths.set(p, LINE);
  widths.set(p.children[0]!, title);
  widths.set(p.children[1]!, 100);
  section.append(p);
  const stop = placeDetails(p);
  if (stop) stops.push(stop);
  return p;
}
const settled = () => new Promise((r) => setTimeout(r, 0));
const below = (ps: HTMLElement[]) => ps.map((p) => p.hasAttribute('data-details-below'));

beforeEach(() => {
  widths = new WeakMap();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: Element,
  ) {
    return widths.get(this) ?? 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    return new DOMRect(0, 0, widths.get(this) ?? 0, 20);
  });
  section = document.createElement('section');
  section.setAttribute('data-details-group', '');
  document.body.append(section);
});
afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  section.remove();
  vi.restoreAllMocks();
});

describe('placeDetails: a section’s rows', () => {
  it('each for itself below half, all below from half on, and back again', async () => {
    const ps = [row(FITS), row(FITS), row(FITS), row(TOO_WIDE)];
    await settled();
    expect(below(ps)).toEqual([false, false, false, true]);
    // Half of them now: the others follow, though they weren't measured again.
    const more = [row(TOO_WIDE), row(TOO_WIDE)];
    await settled();
    expect(below([...ps, ...more])).toEqual([true, true, true, true, true, true]);
    // One goes, and it's under half again.
    more[0]!.remove();
    stops.splice(4, 1)[0]!();
    await settled();
    expect(below([...ps, more[1]!])).toEqual([false, false, false, true, true]);
  });

  it('a row that comes to a long section leaves the others alone (TvcCSzE8)', async () => {
    const ps = Array.from({ length: 50 }, () => row(FITS));
    await settled();
    const reads = ps.map((p) => vi.spyOn(p, 'closest'));
    const walks = vi.spyOn(section, 'querySelectorAll');
    const late = row(TOO_WIDE);
    await settled();
    expect(below([late])).toEqual([true]);
    // (The section's rules are read off its first row.)
    expect(reads.slice(1).filter((r) => r.mock.calls.length > 0)).toEqual([]);
    expect(walks).not.toHaveBeenCalled();
  });
});
