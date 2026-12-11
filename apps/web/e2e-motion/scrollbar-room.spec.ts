/**
 * Part of `pnpm motion:check`: with scrollbars that take room (a laptop with a mouse; the test
 * browser hides them otherwise), a card opening or closing in place never changes how wide the
 * rows are. The list just fit the window, the card made it scroll: its scrollbar took 10 px and
 * every long title was cut at another word (seen in Brave on a laptop).
 */
import { expect, test } from './fixtures';
import { openStage } from './stage';

test.use({ channel: 'chromium', launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

// (850: the list fits closed and scrolls open; 950: fits both ways.)
for (const height of [850, 950])
  test.describe(`window ${height} px high`, () => {
    test.use({ viewport: { width: 1280, height } });

    test(`rows keep their width as a card opens and closes (window ${height} px high)`, async ({
      page,
    }) => {
      const stage = await openStage(page, 'path-desktop-note', { rest: 0 });
      // A mouse (html[data-pointer]).
      await page.mouse.move(600, 400);
      await page.mouse.move(610, 410);
      // The widths of the long title below the card, on every frame from now on, and whether the
      // card was open by then.
      await page.evaluate(() => {
        const w = window as { open_?: boolean; widths_?: { open: boolean; width: number }[] };
        w.open_ = true;
        w.widths_ = [];
        requestAnimationFrame(function frame() {
          const row = [...document.querySelectorAll('main [data-testid=task]')].find((r) =>
            r.textContent?.includes('Step 1:'),
          );
          const title = row?.querySelector('[data-title-area]');
          if (title)
            w.widths_!.push({
              open: !!w.open_,
              width: Math.round(title.getBoundingClientRect().width * 10) / 10,
            });
          requestAnimationFrame(frame);
        });
      });
      // A second each way, and then until a few frames of it were drawn: a busy runner sometimes
      // draws none for seconds.
      const drawn = (open: boolean) =>
        page.waitForFunction(
          (open) =>
            (window as { widths_?: { open: boolean }[] }).widths_!.filter((f) => f.open === open)
              .length > 3,
          open,
          { timeout: 15_000 },
        );
      await stage.act('open');
      await page.waitForTimeout(1000);
      await drawn(true);
      await page.evaluate(() => ((window as { open_?: boolean }).open_ = false));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1000);
      await drawn(false);
      const seen = await page.evaluate(
        () => (window as { widths_?: { open: boolean; width: number }[] }).widths_!,
      );
      const shown = JSON.stringify(seen.map((f) => [+f.open, f.width]));
      expect([...new Set(seen.map((f) => f.width))], shown).toHaveLength(1);
    });
  });
