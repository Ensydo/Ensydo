import { expect, type Page } from '@playwright/test';
import { inNewList, phoneTool, phoneView, setUp, tasks, test } from './helpers';

/**
 * The address of the view just opened, once it's there: it's written after the heading changes, and
 * read before that it's still the last view's.
 */
const addressOf = async (page: Page, view: string) => {
  const at: Record<string, RegExp> = {
    Inbox: /:\d+\/$/,
    Today: /\/today$/,
    Upcoming: /\/upcoming$/,
  };
  await expect(page).toHaveURL(at[view] ?? /\/l\/[^/]+$/);
  return page.url();
};

/**
 * Phones, tasks open in place (s3ZLXGYD): Back (the Android back gesture is a history Back too)
 * only closes the open task, in a view (Today, Upcoming, …) as in a list; Back again leaves the view.
 */
// @feature:views.url-links
test('phone: Back closes a task open in place in a view or a list, and only it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-inline-back-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 844 });
  await inNewList(a, 'Errands');
  // Today's, tomorrow's (Upcoming) and one without a date.
  for (const [title, on] of [
    ['Buy stamps', null],
    ['Post the letter', 0],
    ['Call the bank', 1],
  ] as const) {
    await a.getByRole('button', { name: 'Add a task' }).click();
    const draft = a.getByTestId('new-task-card');
    await draft.getByLabel('Title').fill(title);
    if (on !== null) {
      await draft.getByRole('button', { name: 'When', exact: true }).tap();
      // The quick tiles, not the month's grid: on the last of a month tomorrow isn't in it.
      const menu = a.getByTestId('due-editor');
      await menu
        .getByTestId(on ? 'pick-tomorrow' : 'pick-today')
        .first()
        .tap();
      await expect(menu).toBeHidden();
    }
    await draft.getByTestId('detail-save').tap();
    await expect(draft).toHaveCount(0);
  }
  const heading = a.getByRole('heading', { level: 1 });
  const card = a.getByTestId('inline-detail');

  for (const [view, title] of [
    ['Errands', 'Buy stamps'],
    ['Today', 'Post the letter'],
    ['Upcoming', 'Call the bank'],
  ] as const) {
    await phoneView(a, 'Inbox');
    await expect(heading).toHaveText('Inbox');
    await addressOf(a, 'Inbox');
    await phoneView(a, view);
    await expect(heading).toHaveText(view);
    const url = await addressOf(a, view);
    await tasks(a).filter({ hasText: title }).getByTestId('task-title').tap();
    await expect(card).toBeVisible();
    await expect(a).toHaveURL(/\/t\//);
    await a.waitForTimeout(600);
    await a.goBack();
    await expect(card).toHaveCount(0);
    await expect(heading, `${view}: Back stays in the view`).toHaveText(view);
    await expect(a).toHaveURL(url);
    await a.waitForTimeout(600);
    await expect(heading).toHaveText(view);
    // Back again: the view before.
    await a.goBack();
    await expect(heading).toHaveText('Inbox');
  }
  await ctx.close();
});

// @feature:views.url-links
test('phone: started on a task link, a task opened in place in a view after Settings: Back only closes it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-inline-back-link-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 844 });
  await inNewList(a, 'Errands');
  for (const title of ['Buy stamps', 'Post the letter']) {
    await a.getByRole('button', { name: 'Add a task' }).click();
    const draft = a.getByTestId('new-task-card');
    await draft.getByLabel('Title').fill(title);
    if (title === 'Post the letter') {
      // Due today, so Today shows it.
      await draft.getByRole('button', { name: 'When', exact: true }).tap();
      const menu = a.getByTestId('due-editor');
      await menu.getByTestId('pick-today').first().tap();
      await expect(menu).toBeHidden();
    }
    await draft.getByTestId('detail-save').tap();
    await expect(draft).toHaveCount(0);
  }
  const heading = a.getByRole('heading', { level: 1 });
  const card = a.getByTestId('inline-detail');
  // The app starts on a task's link (a notification, a shared link).
  await tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('task-title').tap();
  await expect(a).toHaveURL(/\/t\//);
  const link = new URL(a.url()).pathname;
  await a.goto(link);
  await expect(card).toBeVisible();
  await expect(heading).toHaveText('Errands');
  await card.getByTestId('detail-save').tap();
  await expect(card).toHaveCount(0);
  // To a view, Settings opened and closed there, then a task opened in place.
  await phoneView(a, 'Today');
  await expect(heading).toHaveText('Today');
  await expect(card).toHaveCount(0);
  await phoneTool(a, 'settings');
  await expect(a).toHaveURL(/\/settings/);
  await a.goBack();
  await expect(a).toHaveURL(/\/today$/);
  await a.waitForTimeout(600);
  await tasks(a).filter({ hasText: 'Post the letter' }).getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  await expect(a).toHaveURL(/\/today\/t\//);
  await a.waitForTimeout(600);
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(heading).toHaveText('Today');
  await expect(a).toHaveURL(/\/today$/);
  await a.waitForTimeout(600);
  await expect(heading).toHaveText('Today');
  await ctx.close();
});

// @feature:views.url-links
test('phone: a task opened in place right after a view was picked in Tools: Back only closes it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-inline-back-quick-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 844 });
  await inNewList(a, 'Errands');
  await a.getByRole('button', { name: 'Add a task' }).click();
  const draft = a.getByTestId('new-task-card');
  await draft.getByLabel('Title').fill('Buy stamps');
  // Due today, so Today shows it.
  await draft.getByRole('button', { name: 'When', exact: true }).tap();
  const menu = a.getByTestId('due-editor');
  await menu.getByTestId('pick-today').first().tap();
  await expect(menu).toBeHidden();
  await draft.getByTestId('detail-save').tap();
  await expect(draft).toHaveCount(0);
  const heading = a.getByRole('heading', { level: 1 });
  const card = a.getByTestId('inline-detail');
  await expect(a).toHaveURL(/\/l\//);
  const list = new URL(a.url()).pathname;
  // A slow phone (the Android app): the view is there, but the menu's
  // history entry is still being left, so its URL isn't written yet when the task is tapped.
  // (Under goBack's 1 s wait in lib/back.svelte.ts.)
  await a.evaluate(() => {
    const back = history.back.bind(history);
    history.back = () => void setTimeout(back, 900);
  });
  await phoneView(a, 'Today');
  await expect(heading).toHaveText('Today');
  expect(new URL(a.url()).pathname).toBe(list);
  await tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  await expect(a).toHaveURL(/\/today\/t\//);
  await a.evaluate(() => delete (history as { back?: unknown }).back);
  await a.waitForTimeout(600);
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(heading).toHaveText('Today');
  await expect(a).toHaveURL(/\/today$/);
  await a.waitForTimeout(600);
  await expect(heading).toHaveText('Today');
  // Back again: the list before.
  await a.goBack();
  await expect(heading).toHaveText('Errands');
  await expect(a).toHaveURL(new RegExp(`${list}$`));
  await ctx.close();
});

// @feature:views.url-links
test('phone: a task tapped right after Back, before the router has landed it, gets its own entry (K81hM8VB)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-back-tap-${Date.now()}`, async (seed) => {
    const list = await seed.list('Errands');
    await seed.tasks(list, ['Buy stamps', 'Post the letter']);
  });
  await a.setViewportSize({ width: 390, height: 844 });
  const heading = a.getByRole('heading', { level: 1 });
  const card = a.getByTestId('inline-detail');
  await phoneView(a, 'Inbox');
  await expect(heading).toHaveText('Inbox');
  await addressOf(a, 'Inbox');
  await phoneView(a, 'Errands');
  await expect(heading).toHaveText('Errands');
  const list = await addressOf(a, 'Errands');
  await tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('task-title').tap();
  await expect(card).toBeVisible();
  await expect(a).toHaveURL(/\/t\//);
  await a.waitForTimeout(600);

  // The tap comes as the next task after the popstate (input handled between it and the router's
  // update), which a tap sent from here can't hit.
  await a.evaluate(() => {
    const row = [...document.querySelectorAll<HTMLElement>('main [data-testid=task]')].find((r) =>
      r.textContent?.includes('Post the letter'),
    )!;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => row.querySelector<HTMLElement>('[data-testid=task-title]')!.click();
    addEventListener('popstate', () => port2.postMessage(null), { once: true });
    history.back();
  });
  await expect(card.getByLabel('Title', { exact: true })).toHaveValue('Post the letter');
  await expect(a).toHaveURL(/\/t\//);
  await a.waitForTimeout(600);

  // Back closes only that task; the list is still there under it.
  await a.goBack();
  await expect(card).toHaveCount(0);
  await expect(a).toHaveURL(list);
  await expect(heading).toHaveText('Errands');
  await a.goBack();
  await expect(heading).toHaveText('Inbox');
  await ctx.close();
});

/** When, after a task began to close, the next tap comes: before SvelteKit has read the new URL. */
const TAPS = ['in the popstate', 'just after it', 'before it'] as const;

// @feature:views.url-links
test('phone: a task tapped while the last one still closes from its button stays open, Back only closes it (K81hM8VB)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-inline-close-tap-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 844 });
  await inNewList(a, 'Errands');
  for (const title of ['Buy stamps', 'Post the letter']) {
    await a.getByRole('button', { name: 'Add a task' }).click();
    const draft = a.getByTestId('new-task-card');
    await draft.getByLabel('Title').fill(title);
    await draft.getByTestId('detail-save').tap();
    await expect(draft).toHaveCount(0);
  }
  await phoneView(a, 'Inbox');
  await addressOf(a, 'Inbox');
  await phoneView(a, 'Errands');
  const heading = a.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Errands');
  await a.waitForTimeout(600);
  const list = await addressOf(a, 'Errands');
  const card = a.getByTestId('inline-detail');

  for (const next of ['Post the letter', 'Buy stamps'])
    for (const when of TAPS) {
      const what = `"${next}" ${when}`;
      await tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('task-title').tap();
      await expect(card).toBeVisible();
      await expect(a).toHaveURL(/\/t\//);
      await a.waitForTimeout(600);
      // The tap in the page itself: Playwright's own would come long after.
      await a.evaluate(
        ([next, when]) => {
          const tap = () =>
            [...document.querySelectorAll<HTMLElement>('[data-testid="task-title"]')]
              .find((t) => t.textContent!.includes(next))!
              .click();
          if (when !== 'before it')
            addEventListener(
              'popstate',
              () => (when === 'in the popstate' ? tap() : setTimeout(tap)),
              { once: true },
            );
          document
            .querySelector<HTMLElement>(
              '[data-testid="inline-detail"] [data-testid="detail-save"]',
            )!
            .click();
          if (when === 'before it') setTimeout(tap);
        },
        [next, when] as const,
      );
      await a.waitForTimeout(1200);
      await expect.soft(card, `${what}: open`).toHaveCount(1);
      await expect(card.getByLabel('Title'), what).toHaveValue(next);
      await expect(a, `${what}: its URL`).toHaveURL(/\/t\//);
      await a.goBack();
      await expect.soft(card, `${what}: Back closes it`).toHaveCount(0);
      await expect(heading, `${what}: Back stays in the list`).toHaveText('Errands');
      await expect(a).toHaveURL(list);
      await a.waitForTimeout(600);
    }
  await ctx.close();
});

/** An open task moved to another list stays open over the list it was opened in: no page of its own */
// @feature:views.url-links
for (const phone of [true, false])
  test(`${phone ? 'phone' : 'desktop'}: a task moved to another list while open doesn't open again with Back, deleted or not (8ckF0Qeb)`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext(
      phone
        ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } }
        : { viewport: { width: 1280, height: 800 } },
    );
    const a = await ctx.newPage();
    await setUp(a, `e2e-moved-back-${Date.now()}-${phone ? 'p' : 'd'}`, async (s) => {
      await s.list('Errands', { tasks: ['Buy stamps', 'Post the letter'] });
      await s.list('Work', { tasks: ['Report'] });
    });
    const heading = a.getByRole('heading', { level: 1 }).first();
    const detail = a.getByTestId('task-detail').filter({ visible: true });
    const view = async (name: string) => {
      if (phone) await phoneView(a, name);
      else await a.locator('[data-sidebar="sidebar"]').getByRole('link', { name }).first().click();
      await expect(heading).toHaveText(name);
      return addressOf(a, name);
    };
    for (const [title, deleted] of [
      ['Buy stamps', false],
      ['Post the letter', true],
    ] as const) {
      await view('Inbox');
      const url = await view('Errands');
      await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
      await expect(a).toHaveURL(/\/t\//);
      const code = () => new URL(a.url()).pathname.split('/').at(-1);
      const opened = code();
      await detail.getByTestId('detail-more').click();
      await a.getByTestId('more-move').click();
      await a.getByTestId('move-target').filter({ hasText: 'Work' }).first().click();
      // Its new address (the moved task's own code), over the list it was opened in.
      await expect.poll(code).not.toBe(opened);
      await expect(a).toHaveURL(/\/l\/.*\/t\//);
      await expect(detail).toBeVisible();
      await expect(heading).toHaveText('Errands');
      if (deleted) {
        await detail.getByTestId('detail-more').click();
        await a.getByTestId('detail-delete').click();
        await expect(detail).toHaveCount(0);
        await expect(a).toHaveURL(url);
      } else if (phone) {
        await a.goBack();
        await expect(detail).toHaveCount(0);
        await expect(a).toHaveURL(url);
        await expect(heading).toHaveText('Errands');
      }
      await a.goBack();
      await expect(heading, 'the view before').toHaveText('Inbox');
      await expect(detail).toHaveCount(0);
    }
    await ctx.close();
  });
