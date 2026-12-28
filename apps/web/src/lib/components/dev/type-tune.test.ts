import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  defaults,
  deviceCss,
  effective,
  load,
  overrideCss,
  presetFor,
  shipped,
  shippedRoot,
  summary,
} from './type-tune.js';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('type tuner', () => {
  it('changes nothing while untouched', () => {
    expect(overrideCss(defaults())).toBe('');
    expect(summary(defaults())).toMatch(/Nothing tuned/);
  });

  it('writes only what was tuned, for its device', () => {
    const t = defaults();
    t.desktop.row = 16;
    const css = overrideCss(t);
    expect(css).toContain('@media (min-width: 768px)');
    expect(css).not.toContain('max-width');
    expect(css).toContain(
      'html[data-tune-type] [data-title-area] {\n    font-size: 16px !important;',
    );
    // The row's line follows its new size (1.4 × 16 = 22.4 → 22)
    expect(css).toContain('--row-title-lh: 22px !important');
    expect(css).not.toContain('--task-row-p');
    expect(css).not.toContain('data-page-title');
  });

  it('keeps the line in whole px and follows a tuned line height', () => {
    const d = defaults().phone;
    d.rowLine = 1.5;
    // Phone rows are 1rem: 16 px at 16 px, × 1.45 = 23.2 → 23
    d.rowLine = 1.45;
    expect(deviceCss(d, 'phone')).toContain('--row-title-lh: 23px !important');
    expect(deviceCss(d, 'phone')).not.toContain('[data-title-area]');
  });

  it('lets untouched sizes follow a tuned root', () => {
    const d = defaults().desktop;
    d.root = 16;
    const e = effective(d, 'desktop');
    expect(e.row).toBe(14);
    expect(e.section).toBe(19);
    // The open title follows it too (1.125rem)
    expect(e.detailTitle).toBe(18);
    expect(deviceCss(d, 'desktop')).toBe(
      '@media (min-width: 768px) {\n  html[data-tune-type] {\n    font-size: 16px !important;\n  }\n}',
    );
  });

  it('starts from the Text size and Density settings', () => {
    expect(shippedRoot('desktop')).toBe(16);
    expect(shippedRoot('phone', { text: 'large' })).toBe(17);
    // Desktop's normal rows: 0.15rem = 2.4 px, split into 3 above and 2 below
    expect(shipped('desktop', 16)).toMatchObject({ rowPadTop: 3, rowPadBottom: 2 });
    expect(shipped('desktop', 16, { density: 'roomy' })).toMatchObject({
      rowPadTop: 6,
      rowPadBottom: 6,
    });
    expect(shipped('phone', 16, { density: 'compact' })).toMatchObject({
      rowPadTop: 2,
      rowPadBottom: 2,
    });
    expect(shipped('phone', 16)).toMatchObject({ rowPadTop: 7, rowPadBottom: 7 });
  });

  it('sums up old → new', () => {
    const t = defaults();
    t.font = 'system';
    t.desktop.section = 15;
    t.desktop.rowLine = 1.5;
    expect(summary(t)).toBe(
      'Font: system UI\nDesktop:\n  Section heading: 19px → 15px\n  Row line height: ×1.4 → ×1.5',
    );
  });

  it('turns presets into phone values a step larger', () => {
    expect(presetFor('a', 'desktop')).toMatchObject({
      row: 16,
      rowLine: 1.35,
      rowPadTop: 3,
      rowPadBottom: 3,
    });
    expect(presetFor('a', 'phone')).toMatchObject({
      row: 17,
      rowLine: 1.35,
      rowPadTop: 6,
      rowPadBottom: 6,
    });
    expect(presetFor('a', 'phone').section).toBeNull();
  });

  it('loads saved values and ignores junk', () => {
    const t = load({
      getItem: () => JSON.stringify({ font: 'comic', desktop: { row: 16, section: 'big' } }),
    });
    expect(t.font).toBe('inter');
    expect(t.desktop.row).toBe(16);
    expect(t.desktop.section).toBeNull();
    expect(load({ getItem: () => '{' })).toEqual(defaults());
    // Kept with one padding for both sides (before above and below were apart)
    const old = load({ getItem: () => JSON.stringify({ desktop: { rowPad: 4 } }) });
    expect(old.desktop).toMatchObject({ rowPadTop: 4, rowPadBottom: 4 });
    expect(old.phone.rowPadTop).toBeNull();
  });

  it("matches the app's sizes and finds what it tunes", () => {
    const layout = read('../../../routes/layout.css');
    expect(layout).toMatch(/html\[data-text='large'\] {\s*font-size: 17px;/);
    expect(layout).toContain('--row-title-lh: round(1.4 * 0.875rem, 1px)');
    expect(layout).toContain('--row-title-lh: round(1.4 * 1rem, 1px)');
    expect(layout).toContain('--task-row-pt: round(up, 0.15rem, 1px)');
    expect(layout).toContain('--task-row-pb: round(down, 0.15rem, 1px)');
    expect(layout).toContain('--task-row-pt: round(0.4375rem, 1px)');
    expect(layout).toMatch(
      /\.markdown-editor \.tiptap {\s*outline: none;[^}]*font-size: 0\.9375rem;\s*line-height: 1\.5;/,
    );
    expect(read('../../task-title.ts')).toContain(
      "'text-base leading-(--row-title-lh) font-normal md:text-sm'",
    );
    const title = read('../../task-title.ts');
    expect(title).toContain('text-[1.125rem] leading-[round(1.4em,1px)]');
    expect(title).toContain('text-[1.03125rem] leading-[round(1.5556em,1px)]');
    const kit = read('../../../routes/kit.css');
    const check = read('../app/ChecklistRow.svelte');
    expect(check).toContain("'mt-[0.53125rem] md:mt-[0.5rem]'");
    expect(check).toMatch(/<Checkbox\s+size="line"/);
    expect(read('../ui/checkbox/checkbox.svelte')).toContain(
      "size === 'line' && 'size-tick md:size-4'",
    );
    expect(kit).toContain('--spacing-tick: 1.1875rem;');
    const checkText = read('../ui/checklist/checklist-field.svelte');
    expect(checkText).toContain('py-[0.5625rem] text-row');
    expect(checkText).toContain('md:py-2 md:text-check');
    expect(check).toContain('min-h-check-line');
    expect(kit).toContain('--spacing-check-line: 2.25rem;');
    expect(check).toContain('md:min-h-8');
    const header = read('../app/PageHeader.svelte');
    // (font-title on phones too since the Inter tuning, aDP35hJU)
    expect(header).toMatch(
      /class="min-w-0 truncate text-2xl font-title title-xl[^"]*"\s*data-page-title/,
    );
    const section = read('../app/SectionHeader.svelte');
    expect(section.match(/data-section-label/g)).toHaveLength(2);
    expect(section).toContain("tight ? 'mt-2.5' : 'mt-5 pointer-coarse:mt-8'");
    expect(section).toContain('data-section-heading');
    const row = read('../app/TaskRow.svelte');
    expect(row).toContain('data-title-area');
    expect(row).toContain('data-testid="task-meta"');
    expect(read('../app/TaskDetail.svelte')).toContain('data-detail-title');
    expect(read('../app/SectionOutline.svelte')).toContain("'truncate text-end text-meta");
    expect(read('../ui/sidebar/sidebar-menu-button.svelte')).toContain(
      "'data-slot': 'sidebar-menu-button'",
    );
  });
  it('tunes the checklist: its text, its box, its shape', () => {
    const t = defaults();
    t.checkShape = 'round';
    t.phone.checkBox = 18;
    const css = overrideCss(t);
    expect(css).toContain(
      "[data-testid='checklist-item'] [role='checkbox'] {\n  border-radius: 9999px !important;",
    );
    expect(css).toContain('width: 18px !important;\n    height: 18px !important;');
    expect(summary(t)).toContain('Checklist box: 19px → 18px');
    expect(load({ getItem: () => JSON.stringify(t) })).toEqual(t);
  });
});
