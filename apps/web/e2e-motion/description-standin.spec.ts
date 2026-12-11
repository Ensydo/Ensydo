/**
 * Part of `pnpm motion:check`: a description shown before its editor is built (MarkdownEditor
 * `late`, meGiPFrQ) lays out exactly as the editor that takes its place (hfzXgpGV).
 * The stand-in had `white-space: pre-wrap`, ProseMirror has `break-spaces`: a word whose space
 * after it didn't fit the line any more stayed on it in the stand-in and wrapped in the editor, so
 * the description reflowed once the card had opened ("record, read" → "read" on
 * the next line).
 *
 * Compares the stand-in's last frame with the editor's first: the styles that decide where lines
 * break, and every line box of the text.
 */
import { expect, test } from './fixtures';
import { DESKTOP, openStage, PHONE } from './stage';

/** What decides where a line breaks and how high it is */
const STYLES = [
  'white-space',
  'white-space-collapse',
  'text-wrap-mode',
  'overflow-wrap',
  'word-break',
  'font-variant-ligatures',
  'font-feature-settings',
  'font-size',
  'line-height',
  'letter-spacing',
  'width',
  'padding-left',
  'padding-right',
] as const;

type Look = {
  styles: Record<string, string>;
  lines: string[];
  height: string;
  below: number | null;
};

test.use({ channel: 'chromium' });

/** The open task's description starts so (FINDING, see scenarios.ts; the user's Flatpak task) */
const FINDING = 'Seen 2026-10-19';
const RICH = 'From Desktop 4';
const BLANK_TAIL = 'TickTick’s is bigger';
const LIST_TAIL = 'Hospital search';

const CASES = [
  { scenario: 'path-agents-middle', viewport: 'phone', theme: 'light', text: FINDING },
  { scenario: 'path-agents-dark', viewport: 'phone', theme: 'dark', text: FINDING },
  { scenario: 'path-agents-desktop', viewport: 'desktop', theme: 'light', text: FINDING },
  { scenario: 'path-agents-desktop', viewport: 'desktop', theme: 'dark', text: FINDING },
  // A pasted link to a task, code, a list (3BNAaCJW): the stand-in drew the link as a chip with
  // its title, the editor its address shrunk to nothing and the title after it, narrower, so the
  // line broke elsewhere once the editor came.
  { scenario: 'phone-rich-open', viewport: 'phone', theme: 'light', text: RICH },
  { scenario: 'desktop-rich-open', viewport: 'desktop', theme: 'dark', text: RICH },
  // Blank lines and a `&nbsp;` at its end (Fymwkn0o): empty paragraphs, a line
  // high in the editor, had no height in the stand-in, and the card grew by two lines.
  { scenario: 'desktop-blank-tail', viewport: 'desktop', theme: 'dark', text: BLANK_TAIL },
  { scenario: 'phone-blank-tail', viewport: 'phone', theme: 'light', text: BLANK_TAIL },
  // Ending in a list (SximaIG3): the empty line the editor keeps after it takes
  // no room there, but was a line high in the stand-in, and the card's foot moved up a line.
  { scenario: 'phone-list-tail', viewport: 'phone', theme: 'light', text: LIST_TAIL, list: true },
  {
    scenario: 'desktop-list-tail',
    viewport: 'desktop',
    theme: 'light',
    text: LIST_TAIL,
    list: true,
  },
] as const;

for (const c of CASES) {
  test.describe(`${c.scenario} ${c.viewport} ${c.theme}`, () => {
    test.use(c.viewport === 'phone' ? PHONE : { ...DESKTOP, deviceScaleFactor: 2 });

    test('the description lays out the same before and after its editor is built', async ({
      page,
    }) => {
      const stage = await openStage(page, c.scenario, { theme: c.theme });

      // Every frame from the tap on: the stand-in's look, until the editor is there.
      await page.evaluate(
        ([STYLES, text]) => {
          const w = window as unknown as { standin?: unknown; built?: unknown };
          const look = (el: HTMLElement) => {
            const box = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            const styles = Object.fromEntries(STYLES.map((p) => [p, cs.getPropertyValue(p)]));
            const lines: string[] = [];
            const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const range = document.createRange();
            for (let n = walk.nextNode(); n; n = walk.nextNode()) {
              if (!n.textContent?.trim()) continue;
              range.selectNodeContents(n);
              for (const r of range.getClientRects())
                lines.push(
                  `${n.textContent.slice(0, 12)}… ${(r.left - box.left).toFixed(1)},${(r.top - box.top).toFixed(1)} ${r.width.toFixed(1)}×${r.height.toFixed(1)}`,
                );
            }
            // Room below its last list, when it ends in one (none: the editor's empty line
            // after it takes none until the cursor goes there, trailing-line.ts)
            const ends = el.lastElementChild;
            const list =
              ends?.matches('ul, ol') || !ends?.textContent
                ? [...el.querySelectorAll(':scope > ul, :scope > ol')].at(-1)
                : null;
            const below = list ? box.bottom - list.getBoundingClientRect().bottom : null;
            return { styles, lines, height: box.height.toFixed(1), below };
          };
          const frame = () => {
            // (The open task's, not a warm card's kept ready.)
            const editor = [
              ...document.querySelectorAll<HTMLElement>('.markdown-editor > .tiptap'),
            ].find(
              (el) =>
                el.textContent?.startsWith(text) && !el.closest('[data-testid="warm-detail"]'),
            );
            if (editor?.classList.contains('ProseMirror')) w.built = look(editor);
            else {
              if (editor) w.standin = look(editor);
              requestAnimationFrame(frame);
            }
          };
          addEventListener('click', () => requestAnimationFrame(frame), {
            once: true,
            capture: true,
          });
        },
        [STYLES, c.text] as const,
      );
      await stage.act('open');
      const built = (await (
        await page.waitForFunction(() => (window as unknown as { built?: Look }).built, null, {
          timeout: 15_000,
        })
      ).jsonValue()) as Look;
      const standin = await page.evaluate(() => (window as unknown as { standin?: Look }).standin);
      expect(standin, 'the description had no stand-in before its editor').toBeTruthy();
      expect(built.lines.length, 'the description has text').toBeGreaterThan(0);
      expect(standin!.lines).toEqual(built.lines);
      expect(standin!.styles).toEqual(built.styles);
      expect(standin!.height, 'the description is as high').toBe(built.height);
      if ('list' in c) {
        // Nothing below the list, before the editor and once it's there (its cursor isn't there)
        expect(standin!.below, 'room below the list before the editor').toBeLessThan(1);
        expect(built.below, 'room below the list in the editor').toBeLessThan(1);
        await stage.settled();
        const rest = await page.evaluate((text) => {
          const el = [...document.querySelectorAll<HTMLElement>('.markdown-editor > .tiptap')].find(
            (e) => e.textContent?.startsWith(text) && !e.closest('.warm-card'),
          )!;
          const list = [...el.querySelectorAll(':scope > ul, :scope > ol')].at(-1)!;
          return el.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
        }, c.text);
        expect(rest, 'room below the list at rest').toBeLessThan(1);
      }
    });
  });
}
