import { describe, expect, it } from 'vitest';
import {
  KEYS,
  KNOBS,
  PRESETS,
  lookCss,
  notePath,
  parseLook,
  parseSaved,
  shipsOf,
  summary,
  tidy,
} from './list-look';

describe('list look', () => {
  it('keeps only what differs from what ships', () => {
    const ships = Object.fromEntries(KEYS.map((k) => [k, shipsOf(k, 'desktop')]));
    expect(tidy(ships, 'desktop')).toEqual({});
    expect(tidy({ ...ships, boxSize: 20 }, 'desktop')).toEqual({ boxSize: 20 });
    expect(summary({}, 'desktop')).toMatch(/as it ships/);
  });

  it('writes no rule for the rows while nothing is tuned', () => {
    const css = lookCss({}, 'phone');
    expect(css).not.toMatch(/task-meta|checkbox|section|display: none/);
  });

  it('reads only known knobs with values of their kind', () => {
    expect(
      parseLook({
        boxSize: 18,
        showTags: false,
        tagStyle: 'dot',
        placing: 'nowhere',
        x: 1,
        metaInk: '4',
      }),
    ).toEqual({ boxSize: 18, showTags: false, tagStyle: 'dot' });
    expect(parseSaved([{ name: 'Mine', look: { boxRadius: 13 } }, { look: {} }, 'x'])).toEqual([
      { name: 'Mine', look: { boxRadius: 13 } },
    ]);
  });

  it('presets name only knobs that exist, with values they offer', () => {
    for (const p of PRESETS) {
      expect(parseLook(p.look), p.name).toEqual(p.look);
      for (const [k, v] of Object.entries(p.look)) {
        const knob = KNOBS[k as keyof typeof KNOBS];
        if (knob.kind === 'range')
          expect(v as number, `${p.name} ${k}`).toBeGreaterThanOrEqual(knob.min);
        if (knob.kind === 'range')
          expect(v as number, `${p.name} ${k}`).toBeLessThanOrEqual(knob.max);
      }
    }
  });

  it('hides what a look turns off', () => {
    const css = lookCss({ showTags: false, iconDate: false, tagStyle: 'hash' }, 'desktop');
    expect(css).toContain('span:has(> [data-testid=task-tag])');
    expect(css).toContain('svg.lucide-calendar-days');
    expect(css).toContain("content: '#'");
  });

  it('fills boxes without a priority darker, lighter or not at all', () => {
    const plain =
      '[data-slot=checkbox]:not([data-checked]):not([data-cancelled]):not([data-priority]) {';
    const rule = (css: string, sel: string) => css.slice(css.indexOf(sel)).split('}')[0];
    expect(rule(lookCss({ boxFill: 'darker', boxFillAmount: 12 }, 'desktop'), plain)).toContain(
      'background-color: rgb(0 0 0 / 12%)',
    );
    expect(rule(lookCss({ boxFill: 'none' }, 'desktop'), plain)).toContain(
      'background-color: transparent',
    );
    expect(rule(lookCss({ boxFill: 'lighter' }, 'phone'), plain)).toContain(
      'background-color: rgb(255 255 255 / 8%)',
    );
    expect(lookCss({}, 'desktop')).not.toContain('background-color');
    // Boxes whose priority shows elsewhere (a bar) look like plain boxes, so they get the same fill
    const bar = lookCss({ boxFill: 'darker', boxPriority: 'bar' }, 'desktop');
    expect(rule(bar, "[data-priority='3']:not([data-checked]) {")).toContain(
      'background-color: rgb(0 0 0 / 8%)',
    );
  });

  it('draws tag dots in whole pixels so they stay round', () => {
    const css = lookCss({ tagStyle: 'dot', tagDot: 7 }, 'desktop');
    expect(css).toContain('width: 7px');
    expect(css).toContain('height: 7px');
    expect(KNOBS.tagDot).toMatchObject({ kind: 'range', step: 1 });
  });

  it('runs the section line on from the name at its baseline', () => {
    const css = lookCss({ sectionRule: 'inline' }, 'desktop');
    const after = css.slice(css.indexOf('[data-section-toggle]::after')).split('}')[0];
    expect(after).toContain('align-self: baseline');
    expect(after).toContain('height: 1px');
    expect(lookCss({ sectionRule: 'line' }, 'desktop')).not.toContain('::after');
  });

  it('draws a smooth line as an inset shadow of the exact width, in each state’s colour', () => {
    const css = lookCss({ boxDraw: 'smooth', boxBorder: 1.5, boxPriority: 'line' }, 'desktop');
    expect(css).toContain('border-width: 0');
    expect(css).toContain('box-shadow: inset 0 0 0 1.5px var(--ll-ring, transparent)');
    const prio = css.slice(css.indexOf("[data-priority='3']:not([data-checked]) {")).split('}')[0];
    expect(prio).toContain('--ll-ring: var(--color-red-500');
    expect(prio).not.toContain('border-color');
  });

  it('gives the task card’s box and a note’s mark the rows’ look', () => {
    const css = lookCss({ boxInk: 40, boxBorder: 1.5 }, 'desktop');
    expect(css).toContain('[data-testid=task-detail]');
    expect(css).toMatch(/\[data-slot=note-mark\]:not\(\[data-priority\]\) \{[^}]*color: color-mix/);
    expect(css).toMatch(
      /\[data-slot=note-mark\] mask:first-of-type path \{[^}]*stroke-width: 1\.5px/,
    );
  });

  it('draws the note’s page as the app does for the shipped box', () => {
    // NoteMark.svelte's OUTLINE and fold for a 16 px box, 2 px line, 4 px corners
    expect(notePath(16, 2, 4)).toEqual({
      outline: 'M4 1H10.5L15 5.5V12A3 3 0 0 1 12 15H4A3 3 0 0 1 1 12V4A3 3 0 0 1 4 1Z',
      fold: 'M10.5 1V4A1.5 1.5 0 0 0 12 5.5H15',
    });
  });

  it('shows only a grey tag icon, a grey checklist ring and a file for attachments when asked', () => {
    const css = lookCss({ tagLimit: 'icon', progressRing: 'grey', fileIcon: 'file' }, 'desktop');
    expect(css).toContain('[data-testid=task-tag] > span {\n  display: none');
    expect(css).toMatch(
      /\[data-testid=progress-ring\] circle:last-child \{\s*stroke: currentColor/,
    );
    expect(css).toMatch(/lucide-paperclip \{[^}]*mask: url/);
    // The tag's icon, not a dot, whatever the tags' style
    expect(lookCss({ tagLimit: 'icon', tagStyle: 'dot' }, 'desktop')).not.toContain(
      'border-radius: 50%',
    );
  });

  it('draws every detail icon at one strength when set, a lone tag icon like the dates’', () => {
    const even = lookCss({ iconInk: 60, tagLimit: 'icon' }, 'desktop');
    expect(even).toMatch(/:not\(\[data-testid=progress-ring\]\) \{\s*opacity: 0\.6/);
    expect(even).toMatch(/\[data-testid=task-tag\] > svg \{[^}]*opacity: 0\.6/);
    expect(lookCss({ tagLimit: 'icon' }, 'desktop')).toMatch(
      /\[data-testid=task-tag\] > svg \{[^}]*opacity: 0\.7/,
    );
  });

  it('sets the room between the title and its details beside it', () => {
    const css = lookCss({ titleGap: 12 }, 'desktop');
    expect(css).toContain('margin-left: calc(12px - var(--ll-space, 4px))');
    expect(css).toMatch(/\[data-details-row\] \{\s*column-gap: 12px/);
    expect(lookCss({}, 'desktop')).not.toContain('--ll-space');
  });

  it('gives the open task’s description, comments and checklist one text size', () => {
    const css = lookCss({ descSize: 14, descLine: 1.6, descGap: 8 }, 'desktop');
    expect(css).toMatch(/\.tiptap, [^{]*\[data-testid=checklist\] textarea \{\s*font-size: 14px/);
    expect(css).toContain('font-size: max(14px, 16px)');
    expect(css).toMatch(
      /\[data-testid=comment-bar\]\) \.markdown-editor \.tiptap \{\s*line-height: 1\.6/,
    );
    expect(css).toMatch(/comment-bar\]\) \*\) \{\s*margin-top: 8px/);
    expect(lookCss({ descSize: 15 }, 'desktop')).not.toContain('tiptap');
  });
});
