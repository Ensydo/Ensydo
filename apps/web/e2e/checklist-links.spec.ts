import { expect, type Locator, type Page } from '@playwright/test';
import { addTask, clippedEdges, setUp, tasks, test, touchAgain } from './helpers';

// Links in a checklist's lines, as in titles (RVjr348K): shown as their text, a link to a task as
// its chip. Each has the menu of the card's other links (T31YgrjM): a tap, Enter or the mouse
// resting on it shows it, a click opens the link. None of it ticks, edits or drags the line.

const DOCS = 'https://example.com/docs';
const LONG = `https://example.com/${'a-very-long-path-without-any-break'.repeat(6)}`;

const detailOf = (a: Page) => a.getByTestId('task-detail').filter({ visible: true });
const linesOf = (a: Page) => detailOf(a).getByTestId('checklist-item');
const texts = (a: Page) => () =>
  linesOf(a)
    .getByLabel('Checklist item')
    .evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));

/**
 * Opens the task `title` and writes `lines` into its checklist. `touch`: with a finger (a click
 * would switch the app to the mouse for good).
 */
async function write(a: Page, title: string, lines: string[], touch = false) {
  const task = tasks(a).filter({ hasText: title }).getByTestId('task-title');
  await (touch ? task.tap() : task.click());
  const add = detailOf(a).getByTestId('checklist-add');
  for (const [i, line] of lines.entries()) {
    await add.fill(line);
    await add.press('Enter');
    await expect(linesOf(a)).toHaveCount(i + 1);
  }
  await expect.poll(texts(a)).toEqual(lines);
  await add.blur();
}

/** Counts the pages opened from here on, without loading them. */
async function opened(a: Page) {
  await a.evaluate(() => {
    const w = window as unknown as { opened: string[] };
    w.opened = [];
    window.open = (url) => {
      w.opened.push(String(url));
      return null;
    };
  });
  return () => a.evaluate(() => (window as unknown as { opened: string[] }).opened);
}

/** The pixel right after the link's last letter */
async function beside(link: Locator) {
  const r = await link.evaluate((el) => {
    const last = [...el.getClientRects()].at(-1)!;
    return { x: last.right, y: last.top + last.height / 2 };
  });
  return { x: r.x + 8, y: r.y };
}

// @feature:tasks.checklist-links
test('links in checklist lines: shown as in titles, open on a click, the line edited beside them as it is stored', async ({
  page: a,
}) => {
  await setUp(a, `e2e-check-links-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Shopping', checklistMode: true }]),
  );
  await addTask(a, 'Book the venue');
  await tasks(a).filter({ hasText: 'Book the venue' }).getByTestId('task-title').click();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const venue = a.url();
  await a.keyboard.press('Escape');

  const written = [
    `Read [the docs](${DOCS}) today`,
    `See ${venue}`,
    '[bad](javascript:alert(1))',
    LONG,
  ];
  await write(a, 'Shopping', written);
  const lines = linesOf(a);
  const link = lines.first().getByTestId('title-link');
  await expect(link).toHaveText('the docs');
  await expect(link).toHaveAttribute('href', DOCS);
  await expect(lines.first()).toContainText('Read the docs today');
  await expect(lines.nth(1).locator('.task-link')).toHaveText('Book the venue');
  // Only what titles open is a link.
  await expect(lines.nth(2).getByTestId('title-link')).toHaveCount(0);
  await expect(lines.nth(2).getByLabel('Checklist item')).toHaveValue(written[2]!);
  // A long address wraps inside the card.
  const wide = (i: number) => lines.nth(i).evaluate((el) => [el.clientWidth, el.scrollWidth]);
  expect(await wide(3)).toEqual(await wide(0));
  const box = (await lines.nth(3).boundingBox())!;
  const long = (await lines.nth(3).getByTestId('title-link').boundingBox())!;
  expect(long.x + long.width).toBeLessThanOrEqual(box.x + box.width);
  expect(long.height).toBeGreaterThan(30);
  await expect.poll(() => clippedEdges(a, '[data-testid=checklist]')).toEqual([]);

  // Words after a link take the line's whole width, as they do without one; a link at the end leaves
  // room beside it.
  const inner = (i: number) =>
    lines.nth(i).evaluate((el) => {
      const width = (at: Element) => {
        const s = getComputedStyle(at);
        return at.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      };
      return width(el.querySelector('[data-testid=title-link]')!.closest('.cursor-text')!);
    });
  expect(await inner(0)).toBeGreaterThan(await inner(3));

  // A click opens it: nothing ticked, nothing edited.
  const opens = await opened(a);
  await link.click();
  await expect.poll(opens).toEqual([DOCS]);
  const field = lines.first().getByLabel('Checklist item');
  await expect(field).not.toBeFocused();
  await expect(lines.first().getByRole('checkbox')).not.toBeChecked();

  // Beside it the line is edited, as it's stored, the caret where the click was.
  await lines
    .first()
    .getByText('today')
    .evaluate((el) => {
      const text = [...el.childNodes].findLast((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue);
      const range = document.createRange();
      range.setStart(text!, 3);
      range.setEnd(text!, 3);
      const r = range.getBoundingClientRect();
      Object.assign(window, { at: { x: r.x, y: r.y + r.height / 2 } });
    });
  const at = await a.evaluate(() => (window as unknown as { at: { x: number; y: number } }).at);
  await a.mouse.click(at.x, at.y);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(written[0]!);
  await expect(link).toHaveCount(0);
  expect(await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(
    written[0]!.indexOf('today') + 2,
  );
  // Left without typing: shown with its link again, what's stored unchanged.
  await field.press('Tab');
  await expect(link).toBeVisible();
  expect(await texts(a)()).toEqual(written);

  // A line that's only a link has room beside it to edit it.
  const only = await beside(lines.nth(1).getByTestId('title-link'));
  await a.mouse.click(only.x, only.y);
  await expect(lines.nth(1).getByLabel('Checklist item')).toBeFocused();
  const more = '! And a good deal more, so it takes more rows than what is stored until now';
  await a.keyboard.type(more);
  // Pressing the next line's box, which moves once this line shows its chip again, ticks it.
  await lines.nth(2).getByRole('checkbox').click();
  await expect(detailOf(a).getByTestId('checklist-done')).toHaveText('Done (1)');
  await expect(lines.nth(1).getByTestId('title-link')).toBeVisible();
  expect((await texts(a)())[1]).toBe(`See ${venue}${more}`);

  // The keyboard reaches the link on its own, before the line.
  await lines.first().getByRole('checkbox').focus();
  await a.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await a.keyboard.press('Enter');
  // Its menu, the focus in it and back.
  const menu = a.getByTestId('link-menu');
  await expect(menu.getByTestId('link-menu-open')).toBeFocused();
  await a.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(link).toBeFocused();
  await a.keyboard.press('Enter');
  await expect(menu.getByTestId('link-menu-open')).toBeFocused();
  await a.keyboard.press('Enter');
  await expect.poll(opens).toEqual([DOCS, DOCS]);
  await expect(link).toBeFocused();
  await expect(field).not.toBeFocused();
  await a.keyboard.press('Tab');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(written[0]!);

  // Left for a drag of another line, its link shows again once that is over.
  const grip = lines.nth(2).locator('[data-grip]');
  await lines.nth(2).hover();
  const g = (await grip.boundingBox())!;
  await a.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await a.mouse.down();
  await a.mouse.move(g.x + g.width / 2, g.y + 20, { steps: 4 });
  await a.mouse.move(g.x + g.width / 2, g.y + g.height / 2, { steps: 4 });
  await a.mouse.up();
  await expect(link).toBeVisible();

  // Ticked, it keeps its link.
  await lines.first().getByRole('checkbox').click();
  await expect(detailOf(a).getByTestId('checklist-done')).toHaveText('Done (2)');
  const ticked = detailOf(a).getByTestId('title-link').filter({ hasText: 'the docs' });
  await ticked.click();
  await expect.poll(opens).toEqual([DOCS, DOCS, DOCS]);
  // A link to a task opens it right here.
  await lines.locator('.task-link').click();
  await expect(a).toHaveURL(venue);
  expect(await opens()).toHaveLength(3);
});

// @feature:tasks.checklist-links
test('a link in a checklist line has the menu of the other links: open, copy, edit, remove', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const a = await ctx.newPage();
  await setUp(a, `e2e-check-link-menu-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Shopping', checklistMode: true }]),
  );
  const both = `Read [the docs](${DOCS}) or [the docs](${DOCS}) today`;
  await write(a, 'Shopping', [both]);
  const line = linesOf(a).first();
  const link = line.getByTestId('title-link');
  const field = line.getByLabel('Checklist item');
  const menu = a.getByTestId('link-menu');

  // The mouse resting on it shows it; away, it goes.
  await link.last().hover();
  await expect(menu.getByTestId('link-menu-open')).toContainText(DOCS);
  await a.mouse.move(2, 2);
  await expect(menu).toHaveCount(0);
  await link.last().hover();
  await menu.getByRole('button', { name: 'Copy link' }).click();
  expect(await a.evaluate(() => navigator.clipboard.readText())).toBe(DOCS);

  // Edited: this one only.
  await menu.getByRole('button', { name: 'Edit link' }).click();
  await menu.getByLabel('Link address').fill('javascript:alert(1)');
  await expect(menu.getByRole('button', { name: 'Save' })).toBeDisabled();
  await menu.getByLabel('Link address').fill('https://example.com/guide');
  await menu.getByLabel('Text', { exact: true }).fill('the guide');
  await menu.getByRole('button', { name: 'Save' }).click();
  await expect(menu).toHaveCount(0);
  const guide = `Read [the docs](${DOCS}) or [the guide](https://example.com/guide) today`;
  await expect.poll(texts(a)).toEqual([guide]);
  await expect(link).toHaveText(['the docs', 'the guide']);
  await expect(field).not.toBeFocused();

  // Ticked, by the keyboard: edited and removed, the focus back on the link, then on the box.
  await line.getByRole('checkbox').click();
  await expect(detailOf(a).getByTestId('checklist-done')).toHaveText('Done (1)');
  await link.first().focus();
  await a.keyboard.press('Enter');
  await menu.getByRole('button', { name: 'Edit link' }).press('Enter');
  await expect(menu.getByLabel('Text', { exact: true })).toBeFocused();
  await a.keyboard.press('ControlOrMeta+a');
  await a.keyboard.type('docs');
  await a.keyboard.press('Enter');
  await expect(link.first()).toHaveText('docs');
  await expect(link.first()).toBeFocused();
  for (const left of [1, 0]) {
    await a.keyboard.press('Enter');
    await menu.getByRole('button', { name: 'Remove link' }).press('Enter');
    await expect(link).toHaveCount(left);
    await expect(left ? link.first() : line.getByRole('checkbox')).toBeFocused();
  }
  await expect.poll(texts(a)).toEqual(['Read docs or the guide today']);
  await expect(line.getByRole('checkbox')).toBeChecked();
  await ctx.close();
});

// @feature:tasks.checklist-links
test('a link in a checklist line: a middle click and Ctrl or Cmd open a tab, as on any link', async ({
  page: a,
}) => {
  await setUp(a, `e2e-check-link-tabs-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Shopping', checklistMode: true }]),
  );
  const tabs: string[] = [];
  await a.context().route('https://example.com/**', (r) => r.fulfill({ body: '' }));
  a.context().on('page', (p) => tabs.push(p.url()));
  await write(a, 'Shopping', [`[the docs](${DOCS})`]);
  const link = linesOf(a).getByTestId('title-link');
  await link.click({ modifiers: ['ControlOrMeta'] });
  await expect.poll(() => tabs.length).toBe(1);
  await link.click({ button: 'middle' });
  await expect.poll(() => tabs.length).toBe(2);
  await expect(a.getByTestId('link-menu')).toHaveCount(0);
  await expect(linesOf(a).getByLabel('Checklist item')).not.toBeFocused();
});

// @feature:tasks.checklist-links
test('phone: a tap on a link in a checklist line shows its menu, holding it drags the line', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 800 },
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-check-links-phone-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Picnic', checklistMode: true }]),
  );
  await touchAgain(a);
  const docs = `[the docs](${DOCS})`;
  await write(a, 'Picnic', ['milk', docs], true);
  const lines = linesOf(a);
  const opens = await opened(a);
  const link = a.getByTestId('title-link').filter({ hasText: 'the docs', visible: true });
  const sheet = a.getByTestId('link-menu');
  await link.tap();
  await expect(sheet.getByRole('menuitem')).toHaveText([/Open/, /Copy/, /Edit/, /Remove/]);
  expect(await opens()).toEqual([]);
  await sheet.getByRole('menuitem', { name: /Open link/ }).tap();
  await expect(sheet).toHaveCount(0);
  await expect.poll(opens).toEqual([DOCS]);
  await expect(lines.nth(1).getByLabel('Checklist item')).not.toBeFocused();
  await expect(lines.nth(1).getByTestId('checklist-delete')).toBeHidden();

  // Held on its link, the line is dragged to the top; the link stays closed.
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }] });
  const from = (await link.boundingBox())!;
  const to = (await lines.first().boundingBox())!;
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await touch('touchStart', y);
  await a.waitForTimeout(450);
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', y + ((to.y + to.height / 2 - 8 - y) * i) / 12);
    await a.waitForTimeout(16);
  }
  await touch('touchEnd');
  await expect.poll(texts(a)).toEqual([docs, 'milk']);
  // (A click would come with the finger's lift.)
  await a.waitForTimeout(200);
  expect(await opens()).toEqual([DOCS]);

  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  // A tap beside it edits the line as it's stored, the caret at its end; there's room for one
  // after a link as wide as the line too.
  await detailOf(a).getByTestId('checklist-add').fill(LONG);
  await detailOf(a).getByTestId('checklist-add').press('Enter');
  await detailOf(a).getByTestId('checklist-add').blur();
  for (const [i, text] of [docs, 'milk', LONG].entries()) {
    const line = lines.nth(i);
    await line.scrollIntoViewIfNeeded();
    const box = (await line.boundingBox())!;
    await a.touchscreen.tap(box.x + box.width - 14, box.y + 18);
    const field = line.getByLabel('Checklist item');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(text);
    expect(await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(text.length);
    await field.blur();
  }
  expect(await opens()).toEqual([DOCS]);

  // Removed: its text stays, nothing is typed in.
  await link.tap();
  await sheet.getByRole('menuitem', { name: /Remove link/ }).tap();
  await expect.poll(texts(a)).toEqual(['the docs', 'milk', LONG]);
  await expect(sheet).toHaveCount(0);
  await expect(lines.first().getByLabel('Checklist item')).not.toBeFocused();
  await ctx.close();
});
