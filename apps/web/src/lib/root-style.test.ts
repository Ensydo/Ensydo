// @vitest-environment happy-dom
/**
 * The root's numbers are kept through what a click that switches views changes on the root and in
 * the head (its state flags, the tool chip's place, the page's title, the editor's own style), and
 * read again after anything that could change them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rootNumber } from './root-style';

const settle = () => new Promise((r) => setTimeout(r, 0));
const root = document.documentElement;

describe('rootNumber', () => {
  let reads: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    root.style.setProperty('--probe', '12px');
    rootNumber('--probe');
    // (What it forgot is read again after the next frame, `refresh`: done by then.)
    await new Promise((r) => setTimeout(r, 100));
    reads = vi.spyOn(window, 'getComputedStyle');
  });
  afterEach(() => {
    reads.mockRestore();
    root.removeAttribute('class');
    root.removeAttribute('data-tool-switch');
    root.removeAttribute('data-density');
  });

  /** Reads `--probe` after `change`, and whether that read the root's style again */
  async function readAfter(change: () => void) {
    // (Read again by now if something before forgot it.)
    expect(rootNumber('--probe')).toBe(12);
    reads.mockClear();
    change();
    await settle();
    rootNumber('--probe');
    return reads.mock.calls.length > 0;
  }

  it('keeps them through state flags and the tool chip’s place', async () => {
    expect(await readAfter(() => (root.dataset.toolSwitch = ''))).toBe(false);
    expect(await readAfter(() => root.setAttribute('data-writing', ''))).toBe(false);
    root.removeAttribute('data-writing');
    expect(await readAfter(() => root.style.setProperty('--ic-island', '10px'))).toBe(false);
    expect(await readAfter(() => root.style.removeProperty('--ic-island'))).toBe(false);
  });

  it('keeps them through the page’s title and the editor’s style', async () => {
    expect(await readAfter(() => (document.title = 'Calendar'))).toBe(false);
    const editor = document.createElement('style');
    editor.setAttribute('data-tiptap-style', '');
    expect(await readAfter(() => document.head.append(editor))).toBe(false);
    editor.remove();
  });

  it('reads them again after anything else on the root or in the head', async () => {
    expect(await readAfter(() => (root.className = 'dark'))).toBe(true);
    expect(await readAfter(() => (root.dataset.density = 'compact'))).toBe(true);
    expect(await readAfter(() => root.style.setProperty('--other', '1px'))).toBe(true);
    root.style.removeProperty('--other');
    const sheet = document.createElement('style');
    expect(await readAfter(() => document.head.append(sheet))).toBe(true);
    sheet.remove();
  });
});
