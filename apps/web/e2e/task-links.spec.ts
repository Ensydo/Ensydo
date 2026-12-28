import { expect } from '@playwright/test';
import { linkCode } from '@ensydo/kernel';
import { test, setUp, tasks, addTask, fromMore } from './helpers';

// @feature:tasks.task-links
test('links to tasks: chips with their titles, opened in the app', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  let popups = 0;
  a.on('popup', () => popups++);
  await setUp(a, `e2e-tasklinks-${Date.now()}`);
  const detail = a.getByTestId('task-detail');
  const origin = new URL(a.url()).origin;

  await addTask(a, 'Book the venue');
  await tasks(a).filter({ hasText: 'Book the venue' }).getByTestId('task-title').click();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const venue = a.url().replace(/^.*\/t\//, '');
  await a.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);

  // In a title: the chip shows the task's title, and opens it here.
  await addTask(a, `Ask about ${origin}/t/${venue}`);
  const ask = tasks(a).filter({ hasText: 'Ask about' });
  await expect(ask.locator('.task-link')).toHaveText('Book the venue');
  await expect(ask.locator('.task-link')).toHaveAttribute('data-state', 'open');
  await ask.locator('.task-link').click();
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Book the venue');
  await expect(a).toHaveURL(new RegExp(`/t/${venue}$`));
  await a.keyboard.press('Escape');

  // In a description: a pasted link shows the title until the cursor goes into it; a link to a
  // task this device doesn't have shows only its code.
  await ask.getByTestId('task-title').click({ position: { x: 4, y: 4 } });
  // With a link in it, the title is edited as shown: the chip's text, not the address.
  await expect(detail.getByLabel('Title', { exact: true })).toHaveText('Ask about Book the venue');
  await detail.getByLabel('Description').click();
  await a.keyboard.type(`See ${origin}/t/${venue} and ${origin}/t/Zz9Zz9Zz `);
  await detail.getByLabel('Description').blur();
  const chips = detail.getByLabel('Description').locator('.task-link');
  await expect(chips).toHaveCount(2);
  await expect(chips.first()).toHaveAttribute('data-title', 'Book the venue');
  await expect(chips.last()).toHaveAttribute('data-title', 'Zz9Zz9Zz');
  await expect(chips.last()).toHaveAttribute('data-state', 'unknown');

  if (process.env.TASK_LINK_SHOTS) {
    const dir = process.env.TASK_LINK_SHOTS;
    await a.screenshot({ path: `${dir}/desktop.png` });
    await a.keyboard.press('Escape');
    await a.setViewportSize({ width: 390, height: 844 });
    await a.waitForTimeout(800);
    await a.screenshot({ path: `${dir}/phone-list.png` });
    await ask.getByTestId('task-title').click({ position: { x: 4, y: 4 } });
    await a.waitForTimeout(1000);
    await a.screenshot({ path: `${dir}/phone-card.png` });
    await a.keyboard.press('Escape');
    await a.setViewportSize({ width: 1280, height: 720 });
    await a.waitForTimeout(800);
    await ask.getByTestId('task-title').click({ position: { x: 4, y: 4 } });
  }

  // Clicked in the description being written: the chip opens the task here too.
  await chips.first().click();
  // (Only the new one: the task left is still there while its details go.)
  await expect
    .poll(() =>
      detail
        .getByLabel('Title', { exact: true })
        .evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value)),
    )
    .toEqual(['Book the venue']);

  // Done: the chip says so.
  await a.keyboard.press('Escape');
  await tasks(a).filter({ hasNotText: 'Ask about' }).getByRole('checkbox').click();
  await expect(ask.locator('.task-link')).toHaveAttribute('data-state', 'done');
  expect(popups).toBe(0);
  await ctx.close();
});

/** A long title is cut short with an ellipsis in every chip, the whole title on hover (UIlnPe2C). */
// @feature:tasks.task-links
test('links to tasks with long titles: chips cut short, full title on hover', async ({
  page: a,
}) => {
  await setUp(a, `e2e-longlinks-${Date.now()}`);
  const detail = a.getByTestId('task-detail');
  const origin = new URL(a.url()).origin;
  const long = 'Find out which of the three venues still has a free weekend in the spring and ask';
  await addTask(a, long);
  await tasks(a).filter({ hasText: 'Find out' }).getByTestId('task-title').click();
  await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
  const code = a.url().replace(/^.*\/t\//, '');
  await a.keyboard.press('Escape');
  const link = `${origin}/t/${code}`;

  /** Cut short: its text is wider than its box, and the box no wider than ~14 letters. */
  const cutShort = (chip: import('@playwright/test').Locator) =>
    expect
      .poll(() =>
        chip.evaluate((el) => {
          const box = el as HTMLElement;
          const { width } = box.getBoundingClientRect();
          // A pasted one in the description being written cuts its title (::after) instead.
          const cut = box.matches('.task-link-bare') || box.scrollWidth > box.clientWidth + 4;
          return cut && width > 120 && width < 260;
        }),
      )
      .toBe(true);

  await addTask(a, `Ask ${link}`);
  const ask = tasks(a).filter({ has: a.locator('.task-link') });
  const inTitle = ask.locator('.task-link');
  await expect(inTitle).toHaveAttribute('title', long);
  await cutShort(inTitle);

  await ask.getByTestId('task-title').click({ position: { x: 4, y: 4 } });
  const description = detail.getByLabel('Description');
  await description.click();
  await a.keyboard.type(`See ${link} `);
  await description.blur();
  const inDescription = description.locator('.task-link');
  await expect(inDescription).toHaveAttribute('title', long);
  await cutShort(inDescription);

  await fromMore(a, 'add-comment');
  const bar = detail.getByTestId('comment-bar');
  await bar.getByLabel('Add a comment').fill(`Same as ${link}`);
  await bar.getByRole('button', { name: 'Send comment' }).click();
  const inComment = detail.getByTestId('comment-body').locator('.task-link');
  await expect(inComment).toHaveAttribute('title', long);
  await cutShort(inComment);
  if (process.env.TASK_LINK_SHOTS) {
    await a.setViewportSize({ width: 390, height: 844 });
    await a.waitForTimeout(800);
    await a.screenshot({ path: `${process.env.TASK_LINK_SHOTS}/long-phone.png` });
  }
});

/** Where the details open (LfPR3FbI): Back after a chip comes back to the task it was in, there. */
const BACK_MODES = [
  { name: 'desktop, in place', phone: false, root: 'inline-detail', details: 'inline' },
  { name: 'desktop, side panel', phone: false, root: 'detail-panel', details: 'panel' },
  // (Enlarged: the task panel apart, the redesign's G2 (1Gbh2nbZ); the tasks its links open
  // come there too.)
  {
    name: 'desktop, enlarged',
    phone: false,
    root: 'detail-panel',
    details: 'inline',
    enlarge: true,
  },
  { name: 'phone, in place', phone: true, root: 'inline-detail', details: 'inline' },
  { name: 'phone, sheet', phone: true, root: 'task-sheet', details: 'sheet' },
];

for (const mode of BACK_MODES) {
  // @feature:tasks.task-links
  test(`Back after a task's link reopens the task it was in (${mode.name})`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const a = await ctx.newPage();
    const key = mode.phone ? 'ensydo:phone-details' : 'ensydo:task-details';
    await a.addInitScript(({ k, v }) => localStorage.setItem(k, JSON.stringify(v)), {
      k: key,
      v: mode.details,
    });
    // One in another list, one next to the task its link is in.
    let far = '';
    let near = '';
    let from = '';
    await setUp(a, `e2e-linkback-${Date.now()}`, async (s) => {
      far = linkCode((await s.list('Elsewhere', { tasks: ['Far away'] })).tasks['Far away']!);
      await s.tasks(s.inbox, ['Next door', 'Has the links']);
      near = linkCode(s.inbox.tasks['Next door']!);
      from = linkCode(s.inbox.tasks['Has the links']!);
    });
    const origin = new URL(a.url()).origin;
    if (mode.phone) await a.setViewportSize({ width: 390, height: 800 });

    const detail = a.getByTestId(mode.root).filter({ visible: true });
    /** The task open, once only one is (a card in place closes as the next one opens). */
    const shows = (title: string | null) =>
      expect
        .poll(() =>
          a
            .getByTestId(mode.root)
            .filter({ visible: true })
            .getByLabel('Title', { exact: true })
            .evaluateAll((els) => els.map((el) => (el as HTMLTextAreaElement).value)),
        )
        .toEqual(title === null ? [] : [title]);
    const open = async () => {
      await tasks(a).filter({ hasText: 'Has the links' }).getByTestId('task-title').click();
      if (mode.enlarge) {
        const card = a.getByTestId('inline-detail');
        await expect
          .poll(() => card.evaluate((el) => el.getAnimations({ subtree: true }).length))
          .toBe(0);
        await card.getByTestId('detail-expand').click();
        await expect(card).toHaveCount(0);
        await expect(a.getByTestId('detail-panel')).toBeVisible();
      }
      await shows('Has the links');
    };
    await open();
    await detail.getByLabel('Description').click();
    await a.keyboard.type(`See ${origin}/t/${near} and ${origin}/t/${far} `);
    await detail.getByLabel('Description').blur();
    const chip = (name: string) =>
      detail.getByLabel('Description').locator(`.task-link[data-title="${name}"]`);
    await expect(chip('Far away')).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(a).not.toHaveURL(/\/t\//);

    for (const [name, code, list] of [
      ['Next door', near, 'Inbox'],
      ['Far away', far, 'Elsewhere'],
    ] as const) {
      await open();
      await chip(name).click();
      await shows(name);
      await expect(a).toHaveURL(new RegExp(`/t/${code}$`));
      await expect(a.getByRole('heading', { level: 1 })).toHaveText(list);
      // Back: the task the link was in, open where it was.
      await a.goBack();
      await expect(a).toHaveURL(new RegExp(`/t/${from}$`));
      await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');
      await shows('Has the links');
      // Back again: it closes, the list stays.
      await a.goBack();
      await expect(a).not.toHaveURL(/\/t\//);
      await shows(null);
      await expect(a.getByRole('heading', { level: 1 })).toHaveText('Inbox');
    }

    // The linked task closed in the app (Escape): closed, and Back still comes back to the first.
    await open();
    await chip('Next door').click();
    await shows('Next door');
    await expect(a).toHaveURL(new RegExp(`/t/${near}$`));
    await a.keyboard.press('Escape');
    await expect(a).not.toHaveURL(/\/t\//);
    await shows(null);
    await a.goBack();
    await shows('Has the links');
    await a.goBack();
    await expect(a).not.toHaveURL(/\/t\//);
    await shows(null);
    await ctx.close();
  });
}

/**
 * A task's link opened from outside on a phone (the Android app's App Link, a link opened in a
 * new tab): the task opens in its list, and Back closes it there instead of going back to the view
 * before, or out of the app (Q5GtYPRk). The App Link opens the task in the running app as the
 * start URL does here: both put the list's entry under the task's.
 */
for (const details of ['sheet', 'inline'] as const) {
  // @feature:tasks.task-links
  test(`phone: Back from a task's link closes it in its list (${details})`, async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 844 },
    });
    const a = await ctx.newPage();
    await a.addInitScript(
      (d) => localStorage.setItem('ensydo:phone-details', JSON.stringify(d)),
      details,
    );
    await setUp(a, `e2e-outside-link-${details}-${Date.now()}`, async (s) =>
      s.open(await s.list('Errands', { tasks: ['Buy stamps'] })),
    );
    const heading = a.getByRole('heading', { level: 1 });
    const root = a.getByTestId(details === 'inline' ? 'inline-detail' : 'task-sheet');
    await expect(heading).toHaveText('Errands');
    await tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('task-title').tap();
    await expect(a).toHaveURL(/\/t\/[0-9A-Za-z]{8}$/);
    const link = new URL(a.url()).pathname;
    await a.goBack();
    await expect(root).toHaveCount(0);
    const list = new URL(a.url()).pathname;

    // Opened from somewhere else: a new tab that starts with the task's link, nothing before it.
    await a.close();
    const b = await ctx.newPage();
    await b.goto(link);
    const testId = details === 'inline' ? 'inline-detail' : 'task-sheet';
    const tab = { heading: b.getByRole('heading', { level: 1 }), root: b.getByTestId(testId) };
    // Back as soon as it shows: its list's entry goes under it a moment later, and a Back before
    // that left the tab (X6k6EYGa). The e2e's goBack waits for that (helpers, `data-linking`).
    await b.waitForFunction((id) => !!document.querySelector(`[data-testid=${id}]`), testId, {
      polling: 'raf',
    });
    await b.goBack();
    await expect(tab.root).toHaveCount(0);
    await expect(tab.heading).toHaveText('Errands');
    await expect(b).toHaveURL(new RegExp(`${list}$`));
    await expect(tasks(b).filter({ hasText: 'Buy stamps' })).toHaveCount(1);
    // Forward opens it again, in its list.
    await b.goForward();
    await expect(tab.root.getByLabel('Title', { exact: true })).toHaveValue('Buy stamps');
    await expect(tab.heading).toHaveText('Errands');
    await ctx.close();
  });
}
