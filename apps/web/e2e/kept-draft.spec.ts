import { expect, type Page } from '@playwright/test';
import {
  test,
  setUp,
  tasks,
  clippedEdges,
  localSealedRow,
  withMotion,
  anotherDevice,
  NOT_WARM,
} from './helpers';

/** The title of the new task kept in this user's local database (#lib/kept-draft), if one is */
const keptTitle = async (page: Page) =>
  (await localSealedRow<{ draft: { title: string } }>(page, 'drafts', 'new'))?.draft.title ?? null;

// @feature:tasks.draft-kept
test('a new task thrown away with Escape is kept: the next one starts with it, files too, after a reload', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-kept-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Title').fill('Invoice');
  await card
    .getByTestId('draft-attach-input')
    .setInputFiles([{ name: 'invoice.txt', mimeType: 'text/plain', buffer: Buffer.from('Paid.') }]);
  await expect(card.getByTestId('attachment')).toHaveText([/invoice\.txt/]);
  await card.getByLabel('Title').press('Escape');
  await expect(card).toHaveCount(0);
  await expect(tasks(a)).toHaveText([/Anchor/]);
  // Stored before the reload (without motion, its card left the same moment Escape went).
  await expect.poll(() => keptTitle(a)).toBe('Invoice');

  // Kept on the device: after a reload, a new task elsewhere starts with it.
  await a.reload();
  await expect(tasks(a)).toHaveText([/Anchor/]);
  await a.mouse.move(5, 5);
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toHaveValue('Invoice');
  await expect(card.getByTestId('attachment')).toHaveText([/invoice\.txt/]);
  await expect(card.getByTestId('draft-restored')).toBeVisible();
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await tasks(a).filter({ hasText: 'Invoice' }).getByTestId('task-title').click();
  await expect(a.getByTestId('task-detail').getByTestId('attachment')).toHaveText([/invoice\.txt/]);
  await a.keyboard.press('Escape');

  // Added: nothing's kept any more.
  await a.mouse.move(5, 5);
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toHaveValue('');
  await expect(card.getByTestId('draft-restored')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.draft-kept
test('a new task opened while the one thrown away still folds starts with that one, and a click outside adds only what it has (iaKYTfKX)', async ({
  browser,
}) => {
  // With motion: the card thrown away stays a moment as it folds, its draft alive.
  const ctx = await browser.newContext(withMotion);
  const a = await ctx.newPage();
  await setUp(a, `e2e-kept-fold-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  const cards = a.getByTestId('new-task-card');
  // The one being written: a folding one is before it.
  const card = cards.last();
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  await card.getByLabel('Title').fill('Thrown away');
  await card.getByLabel('Title').press('Escape');
  // At once, while it still folds (it may be gone already on a busy machine: not checked).
  await a.keyboard.press('t');
  // It starts with what was just thrown away (it was empty, then took it once the other was gone).
  await expect(card.getByLabel('Title')).toHaveValue('Thrown away');
  await expect(card.getByTestId('draft-restored')).toBeVisible();
  await card.getByLabel('Title').fill('Clicked away');
  await expect(cards).toHaveCount(1);
  await a.getByRole('main').getByRole('heading').first().click();
  await expect(cards).toHaveCount(0);
  // Only what the open one had (the one thrown away was added too).
  await expect(tasks(a)).toHaveText([/Anchor/, /Clicked away/]);
  await expect.poll(() => keptTitle(a)).toBeNull();

  // Thrown away again, the next one at once, empty on purpose: what it writes is kept, the next
  // one starts with that (it started empty: the folding one's text came in after).
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  await card.getByLabel('Title').fill('Never mind');
  await card.getByLabel('Title').press('Escape');
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toHaveValue('Never mind');
  await card.getByTestId('draft-restored').click();
  await expect(card.getByLabel('Title')).toHaveValue('');
  await card.getByLabel('Title').click({ position: { x: 6, y: 8 } });
  await a.keyboard.type('Top of the list');
  await a.keyboard.press('Escape');
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toHaveValue('Top of the list');
  await expect.poll(() => keptTitle(a)).toBe('Top of the list');
  await ctx.close();
});

// @feature:tasks.draft-kept
test('a new task is saved as it’s written: killed with the card open, the app starts the next new task with it (GtVBqv8a)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-kept-killed-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  // (One just added may still be going down into its row: data-closing.)
  const card = a.locator('[data-testid=new-task-card]:not([data-closing])');
  await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
  await a.keyboard.press('t');
  await card.getByLabel('Title').fill('Call the dentist');
  // On the device while the card is still open (it lived only in memory until it closed).
  await expect.poll(() => keptTitle(a)).toBe('Call the dentist');
  await expect(card).toBeVisible();

  // Killed in the background (Android, low memory): nothing runs as the page goes, not even
  // pagehide (no handler of the app's gets it) or a teardown. Opened again, the next new task
  // starts with it.
  await a.evaluate(() => {
    for (const type of ['pagehide', 'visibilitychange', 'beforeunload', 'unload'])
      window.addEventListener(type, (e) => e.stopImmediatePropagation(), true);
  });
  await a.reload();
  await expect(tasks(a)).toHaveText([/Anchor/]);
  await a.mouse.move(5, 5);
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toHaveValue('Call the dentist');
  await expect(card.getByTestId('draft-restored')).toBeVisible();
  await card.getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Call the dentist' })).toHaveCount(1);
  await expect.poll(() => keptTitle(a)).toBeNull();

  // Written and added: nothing is kept either.
  await a.mouse.move(5, 5);
  await a.keyboard.press('t');
  await expect(card.getByLabel('Title')).toHaveValue('');
  await card.getByLabel('Title').fill('Water the plants');
  await expect.poll(() => keptTitle(a)).toBe('Water the plants');
  await card.getByLabel('Title').press('Enter');
  await expect(tasks(a).filter({ hasText: 'Water the plants' })).toHaveCount(1);
  await expect.poll(() => keptTitle(a)).toBeNull();
  await ctx.close();
});

// @feature:tasks.draft-kept
test('phones: a new task closed with only a description keeps it for the next one', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-kept-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const sheet = a.getByTestId('new-task-sheet');
  await a.getByRole('button', { name: 'Add a task' }).click();
  await sheet.getByLabel('Description').click();
  await a.keyboard.type('Ask about the deposit');
  // Back closes the sheet: nothing's added, but it's kept.
  await a.goBack();
  await expect(sheet).toBeHidden();
  await expect(tasks(a)).toHaveCount(0);

  await a.getByRole('button', { name: 'Add a task' }).click();
  await expect(sheet.getByLabel('Description')).toContainText('Ask about the deposit');
  // Its chip starts empty instead, and that's kept too: the next one is empty.
  await sheet.getByTestId('draft-restored').tap();
  await expect(sheet.getByLabel('Description')).not.toContainText('Ask about the deposit');
  await expect(sheet.getByTestId('draft-restored')).toHaveCount(0);
  await a.goBack();
  await expect(sheet).toBeHidden();
  await a.getByRole('button', { name: 'Add a task' }).click();
  await expect(sheet.getByLabel('Title')).toHaveValue('');
  await expect(sheet.getByTestId('draft-restored')).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.draft-kept
test('phones: closing the new-task sheet (Back, swipe down, a tap outside, Escape) keeps it, send adds it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-kept-dismiss-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const sheet = a.getByTestId('new-task-sheet');
  const title = sheet.getByLabel('Title');
  const send = sheet.getByTestId('draft-send');
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const ways: [string, () => Promise<unknown>][] = [
    ['Back', () => a.goBack()],
    [
      'swipe down',
      async () => {
        // From its handle, down off the screen.
        const from = (await sheet.boundingBox())!.y + 10;
        await touch('touchStart', 200, from);
        for (let i = 1; i <= 12; i++) {
          await touch('touchMove', 200, from + ((790 - from) * i) / 12);
          await a.waitForTimeout(20);
        }
        await touch('touchEnd');
      },
    ],
    ['a tap outside', () => a.touchscreen.tap(200, 40)],
    ['Escape', () => a.keyboard.press('Escape')],
  ];

  await a.getByRole('button', { name: 'Add a task' }).click();
  // Send at the end of the bottom row, only once something is written.
  await expect(send).toBeVisible();
  await expect(send).toBeDisabled();
  await title.fill('Pick up the parcel');
  await expect(send).toBeEnabled();
  // Nothing in its row cut at the sheet's edges (the send button's ring, the chips).
  expect(await clippedEdges(a, '[data-testid=new-task-sheet]')).toEqual([]);
  for (const [how, close] of ways) {
    await close();
    await expect(sheet, how).toBeHidden();
    // Not added: kept for the next new task, which starts with it.
    await expect(tasks(a), how).toHaveCount(0);
    await expect.poll(() => keptTitle(a), { message: how }).toBe('Pick up the parcel');
    await a.getByRole('button', { name: 'Add a task' }).click();
    await expect(title, how).toHaveValue('Pick up the parcel');
    await expect(sheet.getByTestId('draft-restored'), how).toBeVisible();
  }
  // Send adds it, and nothing is kept after that.
  await send.tap();
  await expect(sheet).toBeHidden();
  await expect(tasks(a).filter({ hasText: 'Pick up the parcel' })).toHaveCount(1);
  await expect.poll(() => keptTitle(a)).toBeNull();
  await a.getByRole('button', { name: 'Add a task' }).click();
  await expect(title).toHaveValue('');
  await ctx.close();
});

test('the restored draft’s chip goes with the first change to it, and stays while it’s untouched (RQ4ZD01J)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-kept-chip-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  const card = a.getByTestId('new-task-card');
  const chip = card.getByTestId('draft-restored');
  const open = async () => {
    await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
    await a.keyboard.press('t');
  };
  await open();
  await card.getByLabel('Title').fill('Buy stamps');
  await card.getByLabel('Title').press('Escape');
  await expect(card).toHaveCount(0);

  // Restored and only looked at: the chip stays (focus and a click into the title change nothing).
  await open();
  await expect(card.getByLabel('Title')).toHaveValue('Buy stamps');
  await expect(chip).toBeVisible();
  await card.getByLabel('Title').click();
  await a.keyboard.press('End');
  await expect(chip).toBeVisible();
  // Typing changes it: the chip goes, and doesn't come back when the typing is undone.
  await a.keyboard.type(' and envelopes');
  await expect(chip).toHaveCount(0);
  await card.getByLabel('Title').fill('Buy stamps');
  await expect(chip).toHaveCount(0);
  // Changed, it's kept as it is now, and the next one shows the chip again.
  await card.getByLabel('Title').press('Escape');
  await expect(card).toHaveCount(0);
  await open();
  await expect(card.getByLabel('Title')).toHaveValue('Buy stamps');
  await expect(chip).toBeVisible();
  // A field changed, not the text: the chip goes too.
  await card.getByLabel('Title').press('Escape');
  await expect(card).toHaveCount(0);
  await open();
  await expect(chip).toBeVisible();
  await card
    .getByTestId('draft-attach-input')
    .setInputFiles([{ name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('10') }]);
  await expect(card.getByTestId('attachment')).toHaveText([/list\.txt/]);
  await expect(chip).toHaveCount(0);
  await ctx.close();
});

test('phones: the restored draft’s chip goes once its description is changed (RQ4ZD01J)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-kept-chip-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  const sheet = a.getByTestId('new-task-sheet');
  const chip = sheet.getByTestId('draft-restored');
  await a.getByRole('button', { name: 'Add a task' }).click();
  await sheet.getByLabel('Title').fill('Call the bank');
  await a.goBack();
  await expect(sheet).toBeHidden();

  await a.getByRole('button', { name: 'Add a task' }).click();
  await expect(sheet.getByLabel('Title')).toHaveValue('Call the bank');
  await expect(chip).toBeVisible();
  await sheet.getByLabel('Description').click();
  await expect(chip).toBeVisible();
  await a.keyboard.type('About the card');
  await expect(chip).toHaveCount(0);
  await expect(sheet.getByLabel('Title')).toHaveValue('Call the bank');
  await ctx.close();
});

// cUleDrDa: ✓ (Save) tapped on a new task before anything was typed left the card open. Phones
// whose browser can speak have a mic there instead, so it showed where there's none (Brave), and
// on desktops.
test('a new task with no title: ✓ closes its card, adding nothing (phone without a mic) (cUleDrDa)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  // No speech recognizer: ✓, not a mic, where nothing is typed yet. New tasks open in place, as
  // on a phone (the sheet's ↑ is off while nothing is typed).
  await ctx.addInitScript(() => {
    localStorage.setItem('ensydo:phone-details', '"inline"');
    const w = window as unknown as Record<string, unknown>;
    delete w.SpeechRecognition;
    delete w.webkitSpeechRecognition;
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-kept-save-empty-${Date.now()}`, (s) => s.tasks(s.inbox, ['Anchor']));
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  await a.getByTestId('fab-add').tap();
  const card = a.locator('[data-testid=new-task-card]:visible');
  await expect(card.getByLabel('Title', { exact: true })).toBeFocused();
  await expect(card.getByTestId('voice-speak')).toHaveCount(0);
  await card.getByTestId('detail-save').tap();
  await expect(card).toHaveCount(0);
  await expect(tasks(a)).toHaveText([/Anchor/]);
  // The bottom bar, stepped aside for the card, is back.
  await expect(a.getByTestId('fab-add')).toBeVisible();
  await ctx.close();
});

// qTu0DKlU: a new task with something written but no title is added as "Unnamed task", in the
// user's language; before, it was only kept on the device for the next new task (cUleDrDa).
test('a new task with only a description is added as “Unnamed task”: Save, Enter, a click beside; with nothing written, nothing (qTu0DKlU)', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  const user = `e2e-unnamed-${Date.now()}`;
  await setUp(a, user, (s) => s.tasks(s.inbox, ['Anchor']));
  const card = a.locator('[data-testid=new-task-card]:not([data-closing])');
  const open = async () => {
    await tasks(a).filter({ hasText: 'Anchor' }).getByTestId('task-title').hover();
    await a.keyboard.press('t');
    await expect(card.getByLabel('Title')).toBeFocused();
  };

  // Nothing written: Enter in the title adds nothing and the card stays; a click beside closes it.
  await open();
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(1);
  await a.getByRole('main').getByRole('heading').first().click();
  await expect(card).toHaveCount(0);
  await expect(tasks(a)).toHaveText([/Anchor/]);

  // Save, with the description still being typed (not handed on yet).
  await open();
  await card.getByLabel('Description').click();
  await a.keyboard.type('Only notes');
  await card.getByTestId('detail-save').click();
  await expect(card).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Unnamed task' })).toHaveCount(1);
  // Nothing kept for the next one: it was added.
  await expect.poll(() => keptTitle(a)).toBeNull();

  // Enter in the empty title.
  await open();
  await card.getByLabel('Description').fill('Second notes');
  await card.getByLabel('Title').click();
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Unnamed task' })).toHaveCount(2);

  // A click beside the card.
  await open();
  await card.getByLabel('Description').fill('Third notes');
  await a.getByRole('main').getByRole('heading').first().click();
  await expect(card).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'Unnamed task' })).toHaveCount(3);
  await expect(tasks(a).filter({ hasText: 'Anchor' })).toHaveCount(1);

  // A title like any other: its description with it, and on another device too.
  await tasks(a).filter({ hasText: 'Unnamed task' }).first().getByTestId('task-title').click();
  // (Its own title, not the one of the new-task card that may still be folding away; HIcb4dmy)
  await expect(
    a.locator(`[data-testid=detail-title-row]${NOT_WARM} [data-detail-title]`),
  ).toHaveValue('Unnamed task');
  await a.keyboard.press('Escape');
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await anotherDevice(b, user);
  await expect(tasks(b).filter({ hasText: 'Unnamed task' })).toHaveCount(3);
  await ctxB.close();
  await ctx.close();
});

test('phones: the new-task sheet’s send adds a task with only a description as “Unbenannte Aufgabe” in German (qTu0DKlU)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  // No speech recognizer: send, not a mic, where no title is typed.
  await ctx.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    delete w.SpeechRecognition;
    delete w.webkitSpeechRecognition;
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-unnamed-de-${Date.now()}`);
  // German, as chosen in Settings (setUp signs in in English).
  await a.evaluate(() => localStorage.setItem('ensydo:language', 'de'));
  await a.reload();
  await expect(a.getByTestId('list').first()).toHaveText(/Eingang/);
  await a.setViewportSize({ width: 390, height: 800 });
  const sheet = a.getByTestId('new-task-sheet');
  const send = sheet.getByTestId('draft-send');
  await a.getByTestId('fab-add').tap();
  await expect(send).toBeDisabled();
  await sheet.getByLabel('Beschreibung').click();
  await a.keyboard.type('Nur Notizen');
  // At once, while it's still being typed.
  await expect(send).toBeEnabled();
  await send.tap();
  await expect(sheet).toBeHidden();
  await expect(tasks(a)).toHaveText([/Unbenannte Aufgabe/]);
  await expect.poll(() => keptTitle(a)).toBeNull();
  await ctx.close();
});
