import { expect, type Page } from '@playwright/test';
import { changeItem, createComment, type SyncEngine } from '@ensydo/kernel';
import { saved, setUp, settled, tasks, test } from './helpers';

/**
 * The description of an open card, as what's below it sees it (1dTkcExs): a text ending in a list
 * has no empty line after it until the cursor goes there. The editor kept one (Tiptap's
 * trailingNode, so there's somewhere to type below a list), the stand-in shown before the editor
 * didn't: the checklist below moved down a line when the editor came, and the line couldn't be
 * deleted.
 */

const BODY = 'Goal:\n\n- one\n- two';

/** Room between the description's last list and its end, and where the checklist's add row is */
const measure = (page: Page) =>
  page.getByTestId('task-detail').evaluate((card) => {
    const text = card.querySelector('.markdown-editor .tiptap')!;
    const list = text.querySelector(':scope > ul')!;
    const add = card.querySelector('[data-testid=checklist-add]')!;
    return {
      built: !!card.querySelector('.markdown-editor [contenteditable=true]'),
      after: text.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom,
      add: add.getBoundingClientRect().top,
    };
  });

/**
 * ProseMirror's focus timer as late as on a busy machine (X6k6EYGa): 20 ms after the editor gets
 * focus it puts ProseMirror's selection back into the page, unless the page's is still the one
 * ProseMirror last read. Behind a busy main thread (keys go first) it ran after ↓ had moved the
 * caret into the hidden line and before ProseMirror read that, and put the caret back: the line
 * stayed hidden (in release runs, now and then). Here it runs right then, every time.
 */
function lateFocusTimer() {
  const held: (() => void)[] = [];
  const later = globalThis as { heldFocusTimers?: number };
  const set = window.setTimeout;
  window.setTimeout = ((run: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (ms !== 20 || typeof run !== 'function' || !String(run).includes('currentSelection'))
      return set(run, ms, ...args);
    held.push(() => run(...args));
    later.heldFocusTimers = (later.heldFocusTimers ?? 0) + 1;
    return 0;
  }) as typeof setTimeout;
  let down = false;
  addEventListener('keydown', (e) => (down ||= e.key === 'ArrowDown'), true);
  // (Before ProseMirror's own listener: an init script's comes first.)
  document.addEventListener('selectionchange', () => {
    if (!down) return;
    down = false;
    for (const run of held.splice(0)) run();
  });
}

// Light only: the theme changes no line of the editor.
for (const phone of [false, true])
  for (const colorScheme of ['light'] as const)
    // @feature:tasks.description
    test(`${phone ? 'phone' : 'desktop'}, ${colorScheme}: no empty line after a description's closing list until the cursor goes there`, async ({
      browser,
    }) => {
      const ctx = await browser.newContext({
        colorScheme,
        ...(phone ? { hasTouch: true, isMobile: true } : {}),
      });
      await ctx.addInitScript(lateFocusTimer);
      const a = await ctx.newPage();
      await setUp(a, `e2e-trailing-${phone ? 'p' : 'd'}-${colorScheme}-${Date.now()}`, (s) =>
        s.tasks(s.inbox, [{ title: 'Storage', body: BODY, checklistMode: true }]),
      );
      if (phone) await a.setViewportSize({ width: 390, height: 844 });
      const row = tasks(a).filter({ hasText: 'Storage' }).getByTestId('task-title');
      if (phone) await row.tap();
      else await row.click();
      const detail = a.getByTestId('task-detail');
      await expect(detail.getByTestId('checklist-add')).toBeVisible();
      // What's below stays where it was when the editor comes (it may already be there).
      const first = await measure(a);
      await expect.poll(async () => (await measure(a)).built).toBe(true);
      await settled(a);
      const now = await measure(a);
      expect(now.after).toBeLessThan(1);
      if (!first.built) expect(Math.abs(now.add - first.add)).toBeLessThan(1);
      await a.screenshot({ path: test.info().outputPath('closed.png') });

      // ↓ off the list: the line is there to type in, and what's typed is the description's.
      const description = detail.getByLabel('Description');
      await description.getByText('two').click();
      await expect(description).toBeFocused();
      await a.keyboard.press('End');
      await a.keyboard.press('ArrowDown');
      await expect.poll(async () => (await measure(a)).after).toBeGreaterThan(10);
      // (It was held: still the timer it was.)
      expect(
        await a.evaluate(() => (globalThis as { heldFocusTimers?: number }).heldFocusTimers),
      ).toBeGreaterThan(0);
      await a.keyboard.type('After the list');
      await description.blur();
      await saved(a);
      await expect(description.locator(':scope > p').last()).toHaveText('After the list');
      await ctx.close();
    });

// @feature:tasks.description
test('a description changed on another device while it’s typed in here keeps that device’s lines, and shows them once left (GtVBqv8a)', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  // The other device: the seeding sync engine, still logged in.
  let other!: SyncEngine;
  let id = '';
  await setUp(a, `e2e-desc-merge-${Date.now()}`, async (s) => {
    other = s.engine;
    await s.tasks(s.inbox, [{ title: 'Groceries', body: 'milk\n\neggs\n\nbread' }]);
    id = s.inbox.tasks.Groceries!;
  });
  await tasks(a).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  const text = detail.getByLabel('Description');
  await expect(text.locator('p')).toHaveText(['milk', 'eggs', 'bread']);
  await text.locator('p').last().click();
  await a.keyboard.press('End');

  // Changed there while the cursor is here: the first line, and the title (which shows at once,
  // its field isn't focused).
  await changeItem(other, id, { title: 'Groceries today', body: 'oat milk\n\neggs\n\nbread' });
  await other.sync();
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Groceries today');
  await expect(text).toBeFocused();
  // Not under the cursor.
  await expect(text.locator('p')).toHaveText(['milk', 'eggs', 'bread']);

  // Typed on: saved with the other device's line, and shown once the field is left.
  await a.keyboard.type(' and butter');
  await saved(a);
  await detail.getByLabel('Title', { exact: true }).click({ position: { x: 6, y: 8 } });
  await expect(text.locator('p')).toHaveText(['oat milk', 'eggs', 'bread and butter']);
  await expect
    .poll(async () => {
      await other.sync();
      const r = await other.storage.get(id);
      return r?.payload?.type === 'item' ? r.payload.fields.body : null;
    })
    .toBe('oat milk\n\neggs\n\nbread and butter');
});

/**
 * A member's raw HTML can't style what the others see (eCzIJd9X): a link's
 * class, title, target and rel, and a code fence's info string, made a full-screen card in the
 * app's look. Both in the description's editor and in a comment (shown as HTML, not an editor).
 */
// @feature:tasks.description
test('descriptions and comments take no classes or link attributes from raw HTML', async ({
  page,
}) => {
  const overlay =
    '<a href="https://evil.example/login" class="bg-background fixed inset-0 z-50 flex text-2xl" title="Session expired" target="_self" rel="opener">Sign in again</a>';
  const fence = '```js fixed inset-0 z-50 bg-background\ncode\n```';
  const text = `Before ${overlay} after\n\n${fence}`;
  await setUp(page, `e2e-desc-attrs-${Date.now()}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Shared plan', body: text }]);
    await createComment(s.engine, s.inbox.tasks['Shared plan']!, {
      body: text,
      author: s.engine.personalSpace,
    });
  });
  await tasks(page).filter({ hasText: 'Shared plan' }).getByTestId('task-title').click();
  const detail = page.getByTestId('task-detail');
  const comment = page.getByTestId('comments').getByTestId('comment-body');
  await expect(comment).toContainText('Sign in again');
  for (const where of [detail.locator('.markdown-editor').first(), comment]) {
    const link = where.locator('a', { hasText: 'Sign in again' });
    await expect(link).toHaveCount(1);
    await expect(link).not.toHaveAttribute('class', /.+/);
    await expect(link).not.toHaveAttribute('title', /.+/);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(where.locator('pre code')).toHaveAttribute('class', 'language-js');
    // Nothing of it covers the page. (boundingBox doesn't wait: null while the details were
    // still laying out, tna7Dve7.)
    await expect(link).toBeVisible();
    await expect.poll(async () => (await link.boundingBox())?.height ?? Infinity).toBeLessThan(60);
  }
});

// @feature:tasks.description
test('a description only looked at stays as it was written: opened, clicked into, changed on another device (BKr3qkJU)', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  let other!: SyncEngine;
  let id = '';
  // Not how the editor writes a list; one at the end gets an empty line below it with the click.
  await setUp(a, `e2e-desc-looked-${Date.now()}`, async (s) => {
    other = s.engine;
    await s.tasks(s.inbox, [{ title: 'Groceries', body: 'To buy\n===\n\n* milk\n* eggs' }]);
    id = s.inbox.tasks.Groceries!;
  });
  await tasks(a).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  const text = detail.getByLabel('Description');
  const look = async () => {
    await text.getByText('milk').click();
    await expect(text).toBeFocused();
    await a.keyboard.press('ArrowDown');
    await detail.getByLabel('Title', { exact: true }).click({ position: { x: 6, y: 8 } });
    await expect(text).not.toBeFocused();
  };
  /** The description there, once a title typed here after everything else has arrived */
  const thereAfter = async (title: string) => {
    await detail.getByLabel('Title', { exact: true }).fill(title);
    let body: string | undefined;
    await expect
      .poll(async () => {
        await other.sync();
        const r = await other.storage.get(id);
        if (r?.payload?.type !== 'item') return null;
        body = r.payload.fields.body;
        return r.payload.fields.title;
      })
      .toBe(title);
    return body;
  };
  await look();
  expect(await thereAfter('Groceries now')).toBe('To buy\n===\n\n* milk\n* eggs');

  await changeItem(other, id, { body: 'To buy\n===\n\n* milk\n* bread' });
  await other.sync();
  // (That device shares this page's session, which the server doesn't tell of its own changes: the
  // page catches up as when it's shown again.)
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(text.getByText('bread')).toBeVisible();
  await look();
  expect(await thereAfter('Groceries today')).toBe('To buy\n===\n\n* milk\n* bread');
});

// @feature:tasks.description
test('an edited description keeps what the edit leaves alone as it was written (BynIksBc)', async ({
  browser,
}) => {
  const a = await (await browser.newContext()).newPage();
  let other!: SyncEngine;
  let id = '';
  const above = 'To buy\n===\n\n* milk & eggs\n* bread\n\n';
  const below =
    '\n\n1\\. not a list\n\n[![shop](https://e.com/a.png)](https://e.com)\n\n+ last\n\nThe end\n---\n';
  await setUp(a, `e2e-desc-kept-${Date.now()}`, async (s) => {
    other = s.engine;
    await s.tasks(s.inbox, [{ title: 'Groceries', body: `${above}Before noon${below}` }]);
    id = s.inbox.tasks.Groceries!;
  });
  await tasks(a).filter({ hasText: 'Groceries' }).getByTestId('task-title').click();
  const text = a.getByTestId('task-detail').getByLabel('Description');
  await text.getByText('Before noon').click();
  await a.keyboard.press('End');
  await a.keyboard.type(' today');
  await expect
    .poll(async () => {
      await other.sync();
      const r = await other.storage.get(id);
      return r?.payload?.type === 'item' ? r.payload.fields.body : null;
    })
    .toBe(`${above}Before noon today${below}`);
});
