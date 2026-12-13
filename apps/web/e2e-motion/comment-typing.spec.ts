/**
 * Typing a comment in a phone's task card with a description (T022pbmj): the description scrolled once per letter typed. The comment field sticks to the
 * bottom of the card's scroller, inside the room its scroll padding keeps clear of the bottom fade
 * (layout.css `[data-fade]`), so the browser scrolled the caret out of it on every letter and the
 * field stuck where it was. With the app's keyboard over the page and without a keyboard alike.
 */
import { expect, test } from './fixtures';
import { KEYBOARD_TOP } from '../src/lib/motion-lab/scenarios';
import { touchOnlyPhone } from './perform';
import { openStage, PHONE } from './stage';

test.use({ channel: 'chromium', ...PHONE });

for (const keyboard of [true, false])
  test(`phone: typing a comment leaves the description where it is (${keyboard ? 'the app’s keyboard' : 'no keyboard'})`, async ({
    page,
  }) => {
    const stage = await openStage(page, 'phone-card-keyboard', { init: touchOnlyPhone });
    if (keyboard) await page.evaluate(() => window.motionStage!.appKeyboard());
    await stage.run('open');
    const card = page.locator('[data-float-card]');
    const field = card.getByTestId('comment-box').locator('[contenteditable]');
    // (A reply starts from the comment chip (dz8wcSxX): with comments that are new, its first tap
    // goes to them, the next down to the field. Until a reply is started, an "Add a comment"
    // button stands in for the field: fIfRS3I6.)
    const chip = card.getByTestId('comments-jump');
    const focused = async () =>
      (await field.count()) > 0 && (await field.evaluate((el) => el === document.activeElement));
    for (let tap = 0; tap < 2 && !(await focused()); tap++) {
      const box = (await chip.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await stage.settled();
    }
    await expect(field).toBeFocused();
    if (keyboard) await page.evaluate((top) => window.motionStage!.ime(top), KEYBOARD_TOP);
    await stage.settled();
    const scroller = card.getByTestId('inline-scroll');
    // (Back up to the description, the field written in stuck to the card's bottom: where the
    // details scrolled on every letter. At their end there'd be nothing left to scroll.)
    await scroller.evaluate((el) => (el.scrollTop = 0));
    await stage.settled();
    await expect(field).toBeFocused();
    await expect(card.getByTestId('comment-bar')).toHaveAttribute('data-stuck', 'true');
    // (After the frame the letter is drawn in.)
    const scrolled = () =>
      scroller.evaluate(async (el) => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return el.scrollTop;
      });
    // (The details scroll: there's something to move.)
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    const before = await scrolled();
    const seen: number[] = [];
    let typed = '';
    for (const letter of 'Thanks') {
      await page.keyboard.type(letter);
      typed += letter;
      await expect(field).toHaveText(typed);
      seen.push(await scrolled());
    }
    expect(seen, 'the details scrolled as letters were typed').toEqual(seen.map(() => before));
  });
