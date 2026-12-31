/**
 * The screenshot tool (`pnpm screenshots`): signs up a fresh user, fills the app with realistic
 * demo data through the UI, and photographs every main screen on a desktop and a phone, in the
 * light and the dark theme. See playwright.screenshots.config.ts and AGENTS.md.
 *
 * A screen that can't be reached doesn't stop the run: the others are still taken, and the test
 * fails at the end listing what went wrong.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  addTask,
  afterSetup,
  account,
  clippedEdges,
  deleteFromDetail,
  fromMore,
  login,
  loginScreen,
  openHistory,
  phoneTool,
  openViewSheet,
  phoneView,
  allLists,
  openAccount,
  reload,
  settled,
  setLayout,
  settingsTab,
  syncNow,
  tasks,
  headerAdd,
  viewOptions,
  headerMore,
  holdToSelect,
  localDay,
  shiftClock,
  viewChoice,
  swipeFull,
  signedInOnly,
  PASSWORD,
  newList as openNewList,
} from '../e2e/helpers';
import { writeContactSheet, type Shot } from './contact-sheet';
import { axe, checks } from './axe';
import { atRest, INSETS, LOOK, LOOK_ONLY, lookOf, sameChance, sameUserIds } from './look';
import { report } from '../dev/axe-report';

const OUT = resolve(process.env.SCREENSHOTS_DIR ?? 'screenshots');
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

const shots: Shot[] = [];
const errors: string[] = [];
/** Time spent in axe (ms), for the log. */
let axeMs = 0;

type Layout = Shot['layout'];

async function setTheme(page: Page, theme: Shot['theme']) {
  await page.evaluate((t) => {
    localStorage.setItem('ensydo:theme', t);
    document.documentElement.classList.toggle('dark', t === 'dark');
  }, theme);
}

/** Fonts loaded, finite animations and transitions (sheets sliding in) finished, two frames. */
const settle = (page: Page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    const running = () =>
      document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    // A paused animation never finishes: don't wait for one longer than a moment.
    const until = (ms: number) => new Promise((done) => setTimeout(done, ms));
    for (let i = 0; i < 20 && running().length; i++)
      await Promise.race([Promise.allSettled(running().map((a) => a.finished)), until(1000)]);
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
  });

/**
 * Takes what's on the screen in both themes: `<area>/<name>.<layout>.<theme>.png`. Also lists
 * borders, rings and outlines cut off by something that clips (e2e/helpers' clippedEdges): a 1 px
 * cut is easy to miss in a picture.
 */
async function snap(page: Page, layout: Layout, area: string, name: string) {
  if (LOOK_ONLY && LOOK_ONLY !== layout) return;
  await settle(page);
  const clipped = LOOK ? [] : await clippedEdges(page);
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await settle(page);
    if (LOOK) await atRest(page);
    const file = `${area.toLowerCase().replace(/\W+/g, '-')}/${name}.${layout}.${theme}.png`;
    mkdirSync(dirname(join(OUT, file)), { recursive: true });
    await page.screenshot({ path: join(OUT, file) });
    if (LOOK) writeFileSync(join(OUT, `${file}.look.gz`), await lookOf(page));
    // Every rule in the first theme; in the second only contrast, the one the theme changes.
    const t0 = Date.now();
    const found =
      !LOOK && checks(area, name)
        ? await axe(page, theme === 'light' ? undefined : 'color-contrast')
        : [];
    axeMs += Date.now() - t0;
    shots.push({
      area,
      name,
      layout,
      theme,
      file,
      ...(clipped.length ? { clipped } : {}),
      ...(found.length ? { axe: found } : {}),
    });
  }
  await setTheme(page, 'light');
}

/** Runs one part; a failure is noted, the screen cleared of open menus, and the run goes on. */
async function part(page: Page, label: string, fn: () => Promise<unknown>) {
  try {
    await test.step(label, fn);
  } catch (e) {
    errors.push(
      `${page.viewportSize()!.width > 800 ? 'desktop' : 'phone'} / ${label}: ${(e as Error).message.split('\n').slice(0, 6).join('\n')}`,
    );
    // What the screen looked like, for finding out why: in test-results, which CI keeps and a
    // retry doesn't clear (it does clear OUT).
    const name = label.replace(/\W+/g, '-').toLowerCase();
    const file = `${page.viewportSize()!.width}-${name}.png`;
    await page.screenshot({ path: test.info().outputPath('failed', file) }).catch(() => {});
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  }
}

/** Phones: a bar button pressed by a finger and held until `opened` passes, then let go there */
async function hold(page: Page, button: Locator, opened: () => Promise<void>) {
  const box = (await button.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const touchPoints = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  try {
    await opened();
  } finally {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  }
}

const NO_CARET = `*, *::before, *::after { caret-color: transparent !important; scroll-behavior: auto !important; }
  /* The Undo button comes and goes with timing: it'd be in some pictures only. */
  [data-feedback] { display: none !important; }`;

async function newContext(browser: Browser, layout: Layout): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    viewport: layout === 'desktop' ? DESKTOP : PHONE,
    deviceScaleFactor: layout === 'desktop' ? 1 : 2,
    hasTouch: layout === 'phone',
    isMobile: layout === 'phone',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'Europe/Berlin',
  });
  await ctx.addInitScript((css) => {
    // Seeding opens tasks in the side panel (task-detail), like the end-to-end tests.
    if (localStorage.getItem('ensydo:task-details') === null)
      localStorage.setItem('ensydo:task-details', '"panel"');
    // The Routines cards, as before Table was the default
    if (localStorage.getItem('ensydo:habits-view') === null)
      localStorage.setItem('ensydo:habits-view', '"year"');
    // One-time tips would pop up over what's tapped next (as in the end-to-end tests).
    if (localStorage.getItem('ensydo:tips') === null) localStorage.setItem('ensydo:tips', 'false');
    // The guide would dim the empty account while it's filled in (guide.spec shows it); Get
    // started shows.
    if (localStorage.getItem('ensydo:started') === null)
      localStorage.setItem(
        'ensydo:started',
        JSON.stringify({ done: { guide: '2026-10-31T00:00:00.000Z' }, skipped: {}, hidden: null }),
      );
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    });
  }, NO_CARET);
  // Playwright's clicks are mouse events, which switch the app to mouse sizes for good
  // (src/lib/pointer.ts): a phone has no mouse, so it goes back to touch.
  if (layout === 'phone')
    await ctx.addInitScript(() => {
      // Before <html> exists: watch the document
      new MutationObserver(() => {
        const html = document.documentElement;
        if (html.dataset.pointer !== 'mouse') return;
        html.dataset.pointer = 'touch';
        dispatchEvent(new Event('ensydo:pointer'));
      }).observe(document, { subtree: true, attributeFilter: ['data-pointer'] });
    });
  // The pages' clock: a mid-month Wednesday (E2E_NOW, playwright.screenshots.config.ts).
  await shiftClock(ctx);
  if (LOOK) await sameChance(ctx);
  return ctx;
}

// ---------------------------------------------------------------------------------------------
// Demo data
// ---------------------------------------------------------------------------------------------

const dialogName = (page: Page) => page.getByRole('dialog').getByLabel('Name', { exact: true });

async function newList(page: Page, name: string) {
  await openNewList(page);
  await dialogName(page).fill(name);
  await dialogName(page).press('Enter');
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}

/**
 * Adds a task: the add bar, or a list's new-task card (N); quick-add words ("tomorrow 9am", "#tag",
 * "!high") apply in both.
 */
async function add(page: Page, title: string, words = '') {
  await addTask(page, `${title} ${words}`.trim());
  await expect(tasks(page).filter({ hasText: title }).first()).toBeVisible();
}

/** Adds in a board column. */
async function addInColumn(page: Page, section: string, title: string, words = '') {
  await page.getByRole('button', { name: `Add a task to ${section}` }).click();
  const card = page.getByTestId('new-task-card');
  await card.getByLabel('Title').fill(`${title} ${words}`.trim());
  await card.getByLabel('Title').press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(page).filter({ hasText: title }).first()).toBeVisible();
}

const openTask = async (page: Page, title: string) => {
  await tasks(page).filter({ hasText: title }).first().getByTestId('task-title').click();
};

const local = localDay;

const ymd = local;

async function seed(a: Page) {
  const detail = a.getByTestId('task-detail');
  const lists = a.getByTestId('list');
  const views = a.getByTestId('view');

  await part(a, 'seed: Inbox: loose ends, and a note', async () => {
    await add(a, 'Renew passport');
    await add(a, 'Look into a standing desk');
    await add(a, 'Call the dentist', 'tomorrow 9am');
    await addTask(a, 'note: Book ideas');
    await a.getByRole('textbox', { name: 'Note', exact: true }).click();
    await a.keyboard.type('# To read');
    await a.keyboard.press('Enter');
    await a.keyboard.type('The Overstory, **Piranesi**, Braiding Sweetgrass');
    await a.keyboard.press('Escape');
  });

  await part(a, 'seed: Work: sections, a board of tasks, notes,', async () => {
    await newList(a, 'Work');
    await a.getByRole('button', { name: 'List menu' }).last().click();
    await a.getByRole('menuitem', { name: 'Add description' }).click();
    await expect(a.getByTestId('list-notes').getByRole('textbox')).toBeFocused();
    await a.keyboard.type('Goals for Q3: ship **sync** v2, onboard two teams.');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('list-notes').locator('strong')).toHaveText('sync');
    await settle(a);
    for (const section of ['Backlog', 'This week', 'In review']) {
      await headerAdd(a, 'section');
      await a.getByLabel('Section name').fill(section);
      await a.getByLabel('Section name').press('Enter');
    }
    await setLayout(a, 'Board');
    await addInColumn(a, 'Backlog', 'Evaluate new CI runners', '#infra');
    await addInColumn(a, 'Backlog', 'Write onboarding guide', '#work !low');
    await addInColumn(a, 'Backlog', 'Update dependencies', '#infra');
    await addInColumn(a, 'This week', 'Prepare Q3 roadmap review', 'today 3pm #work !high');
    await addInColumn(a, 'This week', 'Reply to Maya about the API', 'today #work !medium');
    await addInColumn(a, 'This week', 'Send invoice to Northwind', 'yesterday #finance');
    await addInColumn(a, 'This week', 'Weekly sync with design', 'every monday 10am #work');
    await addInColumn(a, 'In review', 'Security audit summary', 'tomorrow #work !high');
    await addInColumn(a, 'In review', 'Draft launch blog post', 'in 3 days #marketing');
    await setLayout(a, 'List');
    await tasks(a).filter({ hasText: 'Update dependencies' }).getByRole('checkbox').click();
  });

  await part(a, 'seed: The roadmap task gets everything: descri', async () => {
    await openTask(a, 'Prepare Q3 roadmap review');
    await detail.getByLabel('Description').click();
    await a.keyboard.type(
      'Agenda for Thursday:\n[ ] Roadmap themes\nHiring plan\nBudget and risks',
    );
    await detail.locator('.tiptap li[data-checked]').nth(0).getByRole('checkbox').check();
    await detail.getByLabel('Description').blur();
    await detail.getByTestId('checklist-toggle').click();
    // One is ticked: under Completed (open).
    await expect(detail.getByTestId('checklist-item')).toHaveCount(3);
    await expect(detail.getByTestId('checklist-done')).toHaveText('Done (1)');
    await detail.getByTestId('detail-more').click();
    await a.getByTestId('menu-subtask').click();
    for (const sub of ['Collect input from the teams', 'Draft the slides', 'Book a room']) {
      await detail.getByLabel('Add a subtask').fill(sub);
      await detail.getByLabel('Add a subtask').press('Enter');
    }
    await detail.getByTestId('detail-subtasks').getByRole('checkbox').first().click();
    await fromMore(a, 'add-comment');
    const comments = detail.getByTestId('comments');
    // The field is the panel's bottom bar, not in the comments.
    const field = detail.getByTestId('comment-bar').getByLabel('Add a comment');
    await field.fill('Slides template is in the shared drive.');
    await field.press('Enter');
    await expect(comments.getByTestId('comment-body')).toHaveCount(1);
    await setDeadline(a, 2);
    await a.keyboard.press('Escape');
  });

  await part(a, 'seed: Home and Garden, in an area House', async () => {
    await newList(a, 'Home');
    await add(a, 'Fix the leaking tap', 'today #home');
    await add(a, 'Order a birthday gift for Sam', 'in 5 days #family !low');
    await add(a, 'Buy plants for the balcony', 'tomorrow #home');
    await add(a, 'Clear out the garage');
    await openTask(a, 'Clear out the garage');
    await a.getByTestId('task-detail').getByRole('button', { name: 'When', exact: true }).click();
    await a.getByTestId('due-editor').getByTestId('when-type').fill('someday');
    await a.getByTestId('due-editor').getByTestId('when-type').press('Enter');
    await newList(a, 'Garden');
    await add(a, 'Prune the apple tree', '#home');
    await add(a, 'Order compost', 'in 4 days #home');
    await a.getByTestId('sidebar-new').click();
    await a.getByTestId('new-area').click();
    await a.getByRole('dialog').getByLabel('Name').fill('House');
    await a.getByRole('dialog').getByRole('button', { name: 'Create area' }).click();
    // The first area pushes the lists down a row: a right click before that hits another one.
    await expect(a.getByRole('heading', { level: 1 })).toHaveText('House');
    await expect(a.getByTestId('area').filter({ hasText: 'House' })).toBeVisible();
    for (const name of ['Home', 'Garden']) {
      await settle(a);
      await lists.filter({ hasText: name }).first().click({ button: 'right' });
      await a.getByTestId('list-move').click();
      await a.getByRole('menuitem', { name: 'House' }).click();
    }
    // Away from the area: a list made on its page would go into it.
    await lists.filter({ hasText: 'Garden' }).first().click();
    await expect(a.getByRole('heading', { level: 1 })).toHaveText('Garden');
  });

  await part(a, 'seed: A trip, the list to share', async () => {
    await newList(a, 'Lisbon trip');
    await add(a, 'Book flights', '#travel !high');
    await add(a, 'Reserve the apartment', 'in 2 days #travel');
    await add(a, 'Pack the camera', 'in 9 days #travel');
    await add(a, 'Learn ten words of Portuguese');
  });

  await part(a, 'seed: Archive and Trash', async () => {
    await newList(a, 'Old project');
    await add(a, 'Hand over the keys');
    await lists.filter({ hasText: 'Old project' }).click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Archive' }).click();
    await newList(a, 'Scratch');
    await add(a, 'Throwaway idea');
    await a.getByRole('button', { name: 'List menu' }).last().click();
    await a.getByRole('menuitem', { name: 'Delete' }).click();
    await lists.filter({ hasText: 'Inbox' }).first().click();
    await add(a, 'Old draft of the newsletter');
    await openTask(a, 'Old draft of the newsletter');
    await deleteFromDetail(detail);
    await expect(tasks(a).filter({ hasText: 'Old draft' })).toHaveCount(0);
  });

  await part(a, 'seed: Habits: one a day with a streak, one cou', async () => {
    await a.getByTestId('tool-habits').click();
    const editor = a.getByTestId('habit-editor');
    await a.getByRole('button', { name: 'New routine' }).first().click();
    await editor.getByLabel('Name').fill('Read 20 pages');
    await editor.getByRole('button', { name: 'Create routine' }).click();
    const read = a.getByTestId('habit').filter({ hasText: 'Read 20 pages' });
    await read.getByTestId('habit-check').click();
    const month = a.getByTestId('habit-detail').getByTestId('habit-month');
    for (const back of [1, 2, 3]) {
      if (ymd(-back).slice(0, 7) !== ymd(0).slice(0, 7)) continue;
      await month.locator(`[data-date="${ymd(-back)}"]`).click();
    }
    await a.getByRole('button', { name: 'New routine' }).first().click();
    await editor.getByLabel('Name').fill('Drink water');
    await editor.getByTestId('habit-row-amount').click();
    const amount = a.getByTestId('habit-amount-popover');
    await amount.getByRole('radio', { name: 'glasses' }).click();
    await amount.getByTestId('amount-target').fill('4');
    await amount.getByTestId('amount-target').press('Tab');
    await a.keyboard.press('Escape');
    await expect(amount).toHaveCount(0);
    await editor.getByRole('button', { name: 'Create routine' }).click();
    const water = a.getByTestId('habit').filter({ hasText: 'Drink water' });
    await water.getByTestId('habit-check').click();
    await water.getByTestId('habit-check').click();
    await a.getByRole('button', { name: 'New routine' }).first().click();
    await editor.getByLabel('Name').fill('Stretch');
    await editor.getByRole('button', { name: 'Create routine' }).click();

    await a.getByTestId('tool-tasks').click();
    await views.filter({ hasText: 'Today' }).click();
    await syncNow(a);
  });
}

/** The open task's deadline, days from today. */
async function setDeadline(page: Page, days: number) {
  const detail = page.getByTestId('task-detail');
  // A chip in the When menu: its page has the deadline's own calendar.
  const editor = page.getByTestId('due-editor');
  await detail.getByRole('button', { name: 'When', exact: true }).click();
  await editor.getByRole('button', { name: /^Deadline/ }).click();
  await expect(editor.getByTestId('deadline-page')).toBeVisible();
  // (On desktops the page is a menu of its own beside the first, which has the start's calendar.)
  const deadlinePage = editor.filter({ has: page.getByTestId('deadline-page') });
  const date = local(days);
  const day = deadlinePage.locator(`[data-value="${date}"]`).first();
  if (!(await day.isVisible()))
    await deadlinePage.getByRole('button', { name: 'Next', exact: true }).click();
  await day.click();
  // ✓ on the deadline's page keeps it and goes back to the first page, whose ✓ closes the menu.
  await editor.getByTestId('page-done').click();
  await editor.getByTestId('when-done').click();
  await expect(editor).toHaveCount(0);
}

// ---------------------------------------------------------------------------------------------
// Desktop
// ---------------------------------------------------------------------------------------------

async function desktop(browser: Browser, user: string) {
  const L = 'desktop';
  const ctx = await newContext(browser, L);
  const a = await ctx.newPage();
  const lists = a.getByTestId('list');
  const views = a.getByTestId('view');
  const heading = a.getByRole('heading', { level: 1 });
  const detail = a.getByTestId('task-detail');
  // Another tool (Habits, the calendar) shows its own in the sidebar: Tasks brings the lists back.
  const tasksColumn = async () => {
    const rail = a.getByTestId('tool-tasks');
    if ((await rail.getAttribute('aria-current')) !== 'page') await rail.click();
  };
  // The pointer leaves the sidebar after a click in it: over it, the sidebar shows its full colours
  // (redesign.css), and only the pictures taken right after such a click had them; with a menu
  // open it looked as if the menu greyed the sidebar. Parked on the desk at the window's right
  // edge, over nothing.
  const park = () => a.mouse.move(DESKTOP.width - 2, DESKTOP.height / 2);
  const goList = async (name: string) => {
    await tasksColumn();
    await lists.filter({ hasText: name }).first().click();
    await expect(heading).toHaveText(name);
    await park();
  };
  const goView = async (name: string) => {
    await tasksColumn();
    await views.filter({ hasText: name }).first().click();
    await expect(heading).toHaveText(name);
    await park();
  };

  // Signing up: login screen, recovery key, the empty Inbox.
  await a.goto('/');
  await expect(a.getByTestId('start-screen')).toBeVisible();
  await snap(a, L, 'Account', 'start');
  await a.getByRole('button', { name: 'Log in or sign up' }).click();
  await expect(loginScreen(a)).toBeVisible();
  await snap(a, L, 'Account', 'login');
  // A new password account: its password unlocks too, so straight to the recovery key.
  await login(a, user);
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await snap(a, L, 'Account', 'setup-recovery-key');
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Recovery key', { exact: true }).fill(key);
  await a.getByRole('button', { name: 'Finish setup' }).click();
  // "Log in faster next time" covers the app where the browser makes passkeys (the runners'
  // localhost, not 127.0.0.1): Not now.
  await afterSetup(a);
  await expect(lists.first()).toBeVisible();
  await snap(a, L, 'Tasks', 'empty-inbox');

  await seed(a);

  // Smart views.
  for (const view of ['Today', 'Upcoming']) {
    await part(a, `view ${view}`, async () => {
      await goView(view);
      await snap(a, L, 'Smart views', view.toLowerCase());
    });
  }
  await part(a, 'view Completed', async () => {
    await openHistory(a, 'Completed');
    await snap(a, L, 'Smart views', 'completed');
  });
  await part(a, 'inbox', async () => {
    await goList('Inbox');
    await snap(a, L, 'Smart views', 'inbox');
  });

  // Lists, with the task opening inline (the default) and in the side panel.
  await part(a, 'list view', async () => {
    await goList('Work');
    await snap(a, L, 'Lists', 'list-view');
  });
  await part(a, 'list completed shown', async () => {
    await a.getByTestId('done-filter-chip').click();
    await snap(a, L, 'Lists', 'list-completed-open');
    await a.getByTestId('done-filter-chip').click();
    await snap(a, L, 'Lists', 'list-completed-section');
    await a.getByTestId('done-filter-chip').click();
  });
  await part(a, 'area', async () => {
    await tasksColumn();
    await a.getByTestId('area-name').filter({ hasText: 'House' }).click();
    await expect(heading).toHaveText('House');
    await snap(a, L, 'Lists', 'area');
  });
  await part(a, 'task details', async () => {
    await goList('Work');
    await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"inline"'));
    await reload(a);
    await tasks(a).filter({ hasText: 'Prepare Q3 roadmap' }).getByTestId('task-title').click();
    await expect(a.getByTestId('inline-detail')).toBeVisible();
    await snap(a, L, 'Task details', 'inline-card');
    await a.keyboard.press('Escape');
    await a.evaluate(() => localStorage.setItem('ensydo:task-details', '"panel"'));
    await reload(a);
    await tasks(a).filter({ hasText: 'Prepare Q3 roadmap' }).getByTestId('task-title').click();
    await expect(detail).toBeVisible();
    await snap(a, L, 'Task details', 'side-panel');
  });
  await part(a, 'date menu', async () => {
    await detail.getByRole('button', { name: 'When', exact: true }).click();
    await expect(a.getByTestId('due-editor')).toBeVisible();
    await snap(a, L, 'Task details', 'date-menu');
    await a
      .getByTestId('due-editor')
      .getByRole('button', { name: /^Repeat/ })
      .click();
    await snap(a, L, 'Task details', 'date-menu-repeat');
    await a.keyboard.press('Escape');
    await a.keyboard.press('Escape');
    // (Opened again while it closes, it keeps the state of closing.)
    await expect(a.getByTestId('due-editor')).toHaveCount(0);
    await detail.getByRole('button', { name: 'When', exact: true }).click();
    await a
      .getByTestId('due-editor')
      .getByRole('button', { name: /^Deadline/ })
      .click();
    await expect(a.getByTestId('deadline-page')).toBeVisible();
    await snap(a, L, 'Task details', 'deadline-menu');
    await a.keyboard.press('Escape');
  });
  await part(a, 'more menu', async () => {
    await detail.getByTestId('detail-more').click();
    await snap(a, L, 'Task details', 'more-menu');
    await a.keyboard.press('Escape');
  });
  await part(a, 'move to', async () => {
    await detail.getByTestId('detail-more').click();
    await a.getByTestId('more-move').click();
    await expect(a.getByRole('menu')).toHaveCount(2);
    await snap(a, L, 'Task details', 'move-to');
    await a.keyboard.press('Escape');
    await a.keyboard.press('Escape');
  });
  await part(a, 'note', async () => {
    await goList('Inbox');
    await tasks(a).filter({ hasText: 'Book ideas' }).getByTestId('task-title').click();
    await expect(a.getByRole('textbox', { name: 'Note', exact: true })).toBeVisible();
    await snap(a, L, 'Task details', 'note');
    await a.keyboard.press('Escape');
  });
  await part(a, 'task context menu', async () => {
    await goList('Work');
    await tasks(a)
      .filter({ hasText: 'Reply to Maya' })
      .getByTestId('task-title')
      .click({ button: 'right' });
    await expect(a.getByTestId('task-menu')).toBeVisible();
    await snap(a, L, 'Lists', 'task-context-menu');
    await a.keyboard.press('Escape');
  });
  await part(a, 'new task card', async () => {
    // T writes a task in a card at the top; quick-add words show what they mean. (N writes a
    // note, whose title keeps its words since the redesign, 1Gbh2nbZ.)
    await a.mouse.move(1, 1);
    const card = a.getByTestId('new-task-card');
    await expect(async () => {
      await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await a.keyboard.press('t');
      await expect(card).toBeVisible({ timeout: 1000 });
    }).toPass();
    await card.getByLabel('Title').fill('Call Bob tomorrow 9am #work !high');
    await expect(card.getByTestId('field-marks').locator('mark').first()).toBeVisible();
    await snap(a, L, 'Lists', 'add-bar-quick-add');
    await card.getByLabel('Title').fill('');
    await a.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
  });
  await part(a, 'list menu', async () => {
    await a.getByRole('main').getByRole('button', { name: 'List menu' }).click();
    await snap(a, L, 'Lists', 'list-menu');
    await a.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    await expect(a.getByRole('dialog')).toBeVisible();
    await snap(a, L, 'Lists', 'list-editor');
    await a.keyboard.press('Escape');
  });
  await part(a, 'view options', async () => {
    await viewOptions(a);
    await expect(a.getByTestId('view-options-menu')).toBeVisible();
    await snap(a, L, 'Lists', 'view-options');
    await a.keyboard.press('Escape');
  });
  await part(a, 'grouped by priority', async () => {
    await viewOptions(a);
    await viewChoice(a, 'Group', 'Priority');
    await a.keyboard.press('Escape');
    await snap(a, L, 'Lists', 'grouped-by-priority');
    await viewOptions(a);
    await viewChoice(a, 'Group', 'None');
    await a.keyboard.press('Escape');
  });
  await part(a, 'batch bar', async () => {
    const row = (t: string) => tasks(a).filter({ hasText: t }).getByTestId('task-title');
    await row('Reply to Maya').click({ modifiers: ['ControlOrMeta'] });
    await row('Send invoice').click({ modifiers: ['ControlOrMeta'] });
    await expect(a.getByTestId('batch-count')).toHaveText('2');
    await snap(a, L, 'Lists', 'batch-bar');
    await a.getByTestId('batch-clear').click();
  });

  // Board.
  await part(a, 'board', async () => {
    await setLayout(a, 'Board');
    await expect(a.getByTestId('board')).toBeVisible();
    await snap(a, L, 'Board', 'board');
    const audit = tasks(a).filter({ hasText: 'Security audit' }).getByTestId('task-title');
    // (Boards open a floating card by default, ASjd9HR9: the column's card is an option.)
    await viewOptions(a);
    await a.getByRole('radio', { name: 'In the column' }).click();
    await a.keyboard.press('Escape');
    await audit.click();
    // (2c: the card lies over its column, outside it.)
    await expect(a.getByTestId('inline-detail')).toBeVisible();
    await snap(a, L, 'Board', 'card-in-column');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('inline-detail')).toHaveCount(0);
    // The other option: a floating card beside it.
    await viewOptions(a);
    await a.getByRole('radio', { name: 'Floating card' }).click();
    await a.keyboard.press('Escape');
    await audit.click();
    await expect(a.getByTestId('card-detail')).toBeVisible();
    await snap(a, L, 'Board', 'floating-card');
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('card-detail')).toHaveCount(0);
    await viewOptions(a);
    await a.getByRole('radio', { name: 'In the column' }).click();
    await a.keyboard.press('Escape');
    await setLayout(a, 'List');
  });

  // Search and tags.
  await part(a, 'search', async () => {
    await a.getByTestId('sidebar-search').click();
    await expect(a.getByTestId('search-input')).toBeVisible();
    await snap(a, L, 'Search', 'search-empty');
    await a.getByTestId('search-input').fill('roadmap');
    await expect(a.getByTestId('search-task').first()).toBeVisible();
    await snap(a, L, 'Search', 'search-results');
    await a.getByTestId('search-input').fill('');
    await a.getByTestId('tag-view').filter({ hasText: 'work' }).first().click();
    await expect(heading).toHaveText('work');
    await snap(a, L, 'Search', 'tag-view');
    await a.getByTestId('tool-tasks').click();
  });

  // Habits.
  await part(a, 'habits', async () => {
    await a.getByTestId('tool-habits').click();
    await a.getByTestId('habit').filter({ hasText: 'Read 20 pages' }).click();
    await expect(a.getByTestId('habit-detail')).toBeVisible();
    await snap(a, L, 'Habits', 'habits');
    await a.getByRole('button', { name: 'New routine' }).first().click();
    await expect(a.getByTestId('habit-editor')).toBeVisible();
    await snap(a, L, 'Habits', 'new-habit');
    await a.keyboard.press('Escape');
    const views = a.getByRole('radiogroup', { name: 'Show history as' });
    await views.getByRole('radio', { name: 'Table' }).click();
    await expect(a.getByTestId('habits-table')).toBeVisible();
    await snap(a, L, 'Habits', 'habits-table');
    await views.getByRole('radio', { name: 'Year' }).click();
    await a.getByTestId('tool-tasks').click();
  });
  await part(a, 'today habits', async () => {
    await goView('Today');
    await expect(a.getByTestId('today-habits').getByTestId('list-habit').first()).toBeVisible();
    await snap(a, L, 'Habits', 'today-habits');
  });

  // Sharing.
  await part(a, 'share dialog', async () => {
    await goList('Lisbon trip');
    await a.getByRole('main').getByRole('button', { name: 'List menu' }).click();
    await a.getByRole('menuitem', { name: 'Share…' }).click();
    await expect(a.getByLabel('Email of the person to share with')).toBeVisible();
    await snap(a, L, 'Sharing', 'share-dialog');
    // A person's details: their security code (YodAdst8); the user, in a list only they are in.
    await expect(a.getByTestId('share-dialog').getByTestId('person').first()).toBeVisible();
    await a.getByTestId('share-dialog').getByTestId('person').last().click();
    await expect(a.getByTestId('security-code')).toBeVisible();
    await snap(a, L, 'Sharing', 'share-person');
    await a.keyboard.press('Escape');
  });

  // Archive and trash, and a look back at the week.
  await part(a, 'your week', async () => {
    await openHistory(a, 'Your week');
    await snap(a, L, 'Archive and trash', 'week');
  });
  await part(a, 'archive', async () => {
    await openHistory(a, 'Archived lists');
    await snap(a, L, 'Archive and trash', 'archive');
  });
  await part(a, 'trash', async () => {
    await a.getByRole('tab', { name: 'Trash' }).click();
    await expect(a.getByTestId('trashed').first()).toBeVisible();
    await snap(a, L, 'Archive and trash', 'trash');
    await goList('Inbox');
  });

  // Sidebar.
  await part(a, 'sidebar', async () => {
    await goList('Work');
    await a.getByTestId('sidebar-account').click();
    await snap(a, L, 'Account', 'account-menu');
    await a.keyboard.press('Escape');
    // Folded: the icon strip (the open list marked), the list taking the room
    const collapsed = a.locator('[data-state=collapsed] [data-probe=sidebar]');
    await a.getByTestId('sidebar-close').click();
    await expect(collapsed).toHaveCount(1);
    await a.mouse.move(900, 400);
    await snap(a, L, 'Sidebar', 'sidebar-folded');
    // Over the strip it comes out over the page, its pin in its head
    await a.mouse.move(30, 400);
    await expect(a.getByTestId('sidebar-pin')).toBeVisible();
    await snap(a, L, 'Sidebar', 'sidebar-peek');
    await a.keyboard.press('Control+\\');
    await expect(collapsed).toHaveCount(0);
    await a.mouse.move(900, 400);
    await expect(a.getByTestId('sidebar-close')).toBeVisible();
    // The other tools keep the sidebar: Updates (the lists), the calendar (its month)
    await a.getByTestId('sidebar-updates').click();
    await expect(heading).toHaveText('Updates');
    await snap(a, L, 'Sidebar', 'updates');
    await a.getByTestId('tool-calendar').click();
    await expect(a.getByTestId('calendar-sidebar')).toBeVisible();
    await snap(a, L, 'Sidebar', 'calendar');
    await a.getByTestId('tool-tasks').click();
  });

  // Settings, one section at a time.
  await part(a, 'settings', async () => {
    await account(a, 'Settings');
    // Their names: the profile's aria-label (its row shows the name and email), else the first
    // text (a row may show its value after it, e.g. Appearance's theme).
    const names = (
      await a
        .getByRole('tab')
        .evaluateAll((tabs) =>
          tabs.map(
            (t) =>
              t.getAttribute('aria-label') ??
              t.querySelector('span')?.textContent ??
              t.textContent ??
              '',
          ),
        )
    )
      .map((t) => t.trim())
      .filter(Boolean);
    expect(names.length).toBeGreaterThan(2);
    for (const name of names) {
      await settingsTab(a, name);
      // Search by meaning's status comes once it asked the server (here: no model)
      if (name === 'AI') await expect(a.getByTestId('meaning-status')).toBeVisible();
      await snap(a, L, 'Settings', `settings-${name.toLowerCase().replace(/\W+/g, '-')}`);
    }
    await a.keyboard.press('Escape');
  });

  await syncNow(a);
  await ctx.close();
}

// ---------------------------------------------------------------------------------------------
// Phone
// ---------------------------------------------------------------------------------------------

async function phone(browser: Browser, user: string) {
  const L = 'phone';
  const ctx = await newContext(browser, L);
  const b = await ctx.newPage();
  if (LOOK)
    await (
      await ctx.newCDPSession(b)
    ).send('Emulation.setSafeAreaInsetsOverride' as never, { insets: INSETS } as never);
  const heading = b.getByRole('heading', { level: 1 });

  await b.goto('/');
  await expect(b.getByTestId('start-screen')).toBeVisible();
  await snap(b, L, 'Account', 'start');
  await b.getByRole('button', { name: 'Log in or sign up' }).click();
  await expect(loginScreen(b)).toBeVisible();
  await snap(b, L, 'Account', 'login');
  await signedInOnly(b, user);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await snap(b, L, 'Account', 'unlock');
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(tasks(b).first()).toBeVisible();
  // Mouse clicks of the login are over; from here on it's touch only.
  await reload(b);
  await expect(tasks(b).first()).toBeVisible();
  await expect(b.locator('html')).toHaveAttribute('data-pointer', 'touch');

  const back = async () => {
    await b.keyboard.press('Escape');
  };

  for (const view of ['Today', 'Upcoming']) {
    await part(b, `view ${view}`, async () => {
      await phoneView(b, view);
      await expect(heading).toHaveText(view);
      await snap(b, L, 'Smart views', view.toLowerCase());
    });
  }
  await part(b, 'inbox', async () => {
    await phoneView(b, 'Inbox');
    await expect(heading).toHaveText('Inbox');
    await snap(b, L, 'Smart views', 'inbox');
  });
  await part(b, 'list view', async () => {
    await phoneView(b, 'Work');
    await expect(heading).toHaveText('Work');
    await snap(b, L, 'Lists', 'list-view');
  });
  await part(b, 'task full screen', async () => {
    await tasks(b).filter({ hasText: 'Prepare Q3 roadmap' }).getByTestId('task-title').tap();
    // In place first (the default), then a swipe up to full screen (2c: the same card).
    const card = b.getByTestId('inline-detail');
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-state', 'card');
    await snap(b, L, 'Task details', 'phone-in-place');
    await swipeFull(b, card);
    await snap(b, L, 'Task details', 'phone-full-screen');
    await card.getByRole('button', { name: 'When', exact: true }).tap();
    await expect(b.getByTestId('due-editor')).toBeVisible();
    await snap(b, L, 'Task details', 'date-menu');
    await back();
    await card.getByTestId('detail-more').tap();
    await expect(b.getByTestId('more-sheet')).toBeVisible();
    await snap(b, L, 'Task details', 'more-menu');
    await back();
    // Closes what's left open: the card itself, or the menu in front of it.
    for (let i = 0; i < 3 && (await card.count()); i++) {
      await back();
      await expect(card)
        .toHaveCount(0, { timeout: 1500 })
        .catch(() => {});
    }
    await expect(card).toHaveCount(0);
  });
  await part(b, 'batch bar', async () => {
    // The switcher was dragged with a mouse; a reload makes the page touch-only again, so a long
    // press selects instead of opening the right-click menu.
    await reload(b);
    await expect(tasks(b).first()).toBeVisible();
    await expect(b.locator('html')).toHaveAttribute('data-pointer', 'touch');
    // Held still and let go: picked (as in phone.spec).
    await holdToSelect(b, tasks(b).filter({ hasText: 'Reply to Maya' }).getByTestId('task-title'));
    await expect(b.getByTestId('batch-count')).toHaveText('1');
    await tasks(b).filter({ hasText: 'Send invoice' }).getByTestId('task-title').tap();
    await expect(b.getByTestId('batch-count')).toHaveText('2');
    await snap(b, L, 'Lists', 'batch-bar');
    await b.getByTestId('batch-clear').tap();
  });
  await part(b, 'list sheet', async () => {
    await headerMore(b).tap();
    await expect(b.getByTestId('list-sheet')).toBeVisible();
    await settled(b);
    await snap(b, L, 'Lists', 'list-sheet');
    await back();
    await expect(b.getByTestId('list-sheet')).toHaveCount(0);
  });
  await part(b, 'view options', async () => {
    // The header's View (a sheet).
    await openViewSheet(b);
    await settled(b);
    await snap(b, L, 'Lists', 'view-options');
    await back();
    await expect(b.getByTestId('view-sheet')).toBeHidden();
  });
  await part(b, 'board', async () => {
    await openViewSheet(b);
    await b.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'Board' }).tap();
    await back();
    await expect(b.getByTestId('board')).toBeVisible();
    await snap(b, L, 'Board', 'board');
    await openViewSheet(b);
    await b.getByRole('radiogroup', { name: 'Layout' }).getByRole('radio', { name: 'List' }).tap();
    await back();
    await expect(b.getByTestId('board')).toHaveCount(0);
  });

  // The round buttons.
  await part(b, 'quick add sheet', async () => {
    // New tasks are written in a card in the list by default; the sheet is the other setting.
    await b.evaluate(() => localStorage.setItem('ensydo:phone-details', '"sheet"'));
    await reload(b);
    await expect(tasks(b).first()).toBeVisible();
    await b.getByTestId('fab-add').tap();
    const add = b.getByTestId('new-task-sheet');
    await expect(add).toBeVisible();
    await snap(b, L, 'Round buttons', 'quick-add-sheet');
    await add.getByLabel('Title').fill('Pick up the parcel tomorrow 5pm #home !medium');
    await expect(add.getByTestId('field-marks').locator('mark').first()).toBeVisible();
    await snap(b, L, 'Round buttons', 'quick-add-sheet-filled');
    await add.getByLabel('Title').fill('');
    await back();
    await expect(add).toHaveCount(0);
    await b.evaluate(() => localStorage.removeItem('ensydo:phone-details'));
    await reload(b);
    await expect(tasks(b).first()).toBeVisible();
  });
  await part(b, 'dragging the plus button', async () => {
    const box = (await b.getByTestId('fab-add').boundingBox())!;
    const row = (await tasks(b).filter({ hasText: 'Reply to Maya' }).boundingBox())!;
    await b.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await b.mouse.down();
    await b.mouse.move(row.x + row.width / 2, row.y + row.height / 2 + 40, { steps: 5 });
    await b.mouse.move(row.x + row.width / 2, row.y + row.height / 4, { steps: 5 });
    await expect(b.getByTestId('add-drop-line')).toBeVisible();
    await snap(b, L, 'Round buttons', 'plus-dragged-onto-a-row');
    // Let go where it started: nothing is added.
    await b.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
    await b.mouse.up();
    await expect(b.getByTestId('add-drop-line')).toHaveCount(0);
  });
  await part(b, 'account sheet', async () => {
    // (Me's place since the slot bar: your name at the top of Browse.)
    await openAccount(b);
    await settled(b);
    await snap(b, L, 'Round buttons', 'account-sheet');
    await b.keyboard.press('Escape');
    await expect(b.getByTestId('account-sheet')).toHaveCount(0);
  });
  await part(b, 'search card', async () => {
    await b.getByTestId('fab-go').tap();
    await expect(b.getByTestId('nav-menu-go')).toBeVisible();
    await settled(b);
    await snap(b, L, 'Round buttons', 'nav-go');
    // (A second tap on Search opens the search sheet: Escape closes the card.)
    await b.keyboard.press('Escape');
    await expect(b.getByTestId('nav-menu-go')).toHaveCount(0);
  });
  // A slot held: the places it can open (Search held too: it's the third place).
  for (const [button, card, name] of [['fab-slot-0', 'nav-menu-slot', 'nav-slot']] as const)
    await part(b, `${name} card`, async () => {
      await hold(b, b.getByTestId(button), async () => {
        await expect(b.getByTestId(card)).toBeVisible();
      });
      await settled(b);
      await snap(b, L, 'Round buttons', name);
      await b.keyboard.press('Escape');
      await expect(b.getByTestId(card)).toHaveCount(0);
    });
  await part(b, 'browse card', async () => {
    const box = await allLists(b);
    await settled(b);
    await snap(b, L, 'Round buttons', 'nav-all-lists');
    await box.getByTestId('list-name').filter({ hasText: /^Work/ }).tap();
    await expect(box).toHaveCount(0);
  });

  await part(b, 'search', async () => {
    // (The floating search: it takes the Search card's place, no sheet.)
    await phoneTool(b, 'search');
    const search = b.getByTestId('fs-float');
    await expect(search).toBeVisible();
    await snap(b, L, 'Search', 'search-empty');
    await search.getByTestId('fs-input').fill('roadmap');
    await expect(
      search.locator('[data-testid="fs-result"][data-fs-kind="task"]').first(),
    ).toBeVisible();
    await snap(b, L, 'Search', 'search-results');
    await back();
    await expect(search).toHaveCount(0);
  });

  await part(b, 'archive and trash', async () => {
    await phoneTool(b, 'history');
    await b.getByTestId('history-tab-week').tap();
    await expect(b.getByTestId('week-view')).toBeVisible();
    await snap(b, L, 'Archive and trash', 'week');
    await b.getByTestId('history-tab-archive').tap();
    await expect(b.getByTestId('archive')).toBeVisible();
    await snap(b, L, 'Archive and trash', 'archive');
    await b.getByTestId('history-tab-trash').tap();
    await expect(b.getByTestId('trashed').first()).toBeVisible();
    await snap(b, L, 'Archive and trash', 'trash');
  });
  await part(b, 'share dialog', async () => {
    await phoneView(b, 'Lisbon trip');
    await b.getByRole('main').getByRole('button', { name: 'List menu' }).tap();
    await b.getByTestId('list-sheet-share').tap();
    await expect(b.getByLabel('Email of the person to share with')).toBeVisible();
    await snap(b, L, 'Sharing', 'share-dialog');
    await expect(b.getByTestId('share-dialog').getByTestId('person').first()).toBeVisible();
    await b.getByTestId('share-dialog').getByTestId('person').last().tap();
    await expect(b.getByTestId('security-code')).toBeVisible();
    await snap(b, L, 'Sharing', 'share-person');
    await back();
  });

  await part(b, 'habits', async () => {
    await phoneTool(b, 'habits');
    await expect(heading).toHaveText('Routines');
    await snap(b, L, 'Habits', 'habits');
    // Phones open in Table.
    await expect(b.getByTestId('habits-table')).toBeVisible();
    await b.getByTestId('habit-name').filter({ hasText: 'Read 20 pages' }).first().tap();
    await expect(b.getByTestId('habit-sheet')).toBeVisible();
    await snap(b, L, 'Habits', 'habit-sheet');
    await back();
    await b.getByTestId('fab-add').tap();
    await expect(b.getByTestId('habit-editor')).toBeVisible();
    await snap(b, L, 'Habits', 'new-habit');
    await back();
    // The other views, in the View sheet (the header's View).
    const views = b.getByTestId('view-sheet');
    const pick = async (v: string) => {
      await openViewSheet(b);
      await views.getByTestId(`view-sheet-view:${v}`).tap();
      await expect(views).toBeHidden();
    };
    await openViewSheet(b);
    await settled(b);
    await snap(b, L, 'Habits', 'habits-view');
    await views.getByTestId('view-sheet-view:compact').tap();
    await expect(b.getByTestId('list-habit').first()).toBeVisible();
    await snap(b, L, 'Habits', 'habits-compact');
    await pick('month');
    await expect(b.getByTestId('habit-month').first()).toBeVisible();
    await snap(b, L, 'Habits', 'habits-month');
    await pick('year');
    await expect(b.getByTestId('habit-year').first()).toBeVisible();
    await snap(b, L, 'Habits', 'habits-year');
    await pick('week');
    await expect(b.getByTestId('habit-week').first()).toBeVisible();
    await snap(b, L, 'Habits', 'habits-week');
    // Which habits show: the header's Layers, each row a switch.
    await b.getByTestId('habits-layers-button').tap();
    await expect(b.getByTestId('habits-layers-sheet').getByTestId('habit-lists')).toBeVisible();
    await settled(b);
    await snap(b, L, 'Habits', 'habits-layers');
    await back();
  });
  await part(b, 'settings', async () => {
    await phoneTool(b, 'settings');
    // A list of sections; each opens as a page of its own, with a way back.
    const settings = b.getByTestId('settings-sheet');
    const tabs = settings.getByRole('tab');
    const count = await tabs.count();
    expect(count).toBeGreaterThan(2);
    await snap(b, L, 'Settings', 'settings-menu');
    for (let i = 0; i < count; i++) {
      await tabs.nth(i).tap();
      const title = (await settings.getByTestId('settings-title').textContent())!.trim();
      await snap(b, L, 'Settings', `settings-${title.toLowerCase().replace(/\W+/g, '-')}`);
      await settings.getByTestId('settings-back').tap();
    }
    await back();
  });
  await ctx.close();
}

test('screenshots of every screen: desktop and phone, light and dark', async ({ browser }) => {
  // axe on every screen (the nightly run, AXE=all) adds ~9 min to the ~5 (axe.ts).
  if (process.env.AXE === 'all') test.setTimeout(40 * 60_000);
  const started = Date.now();
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  // (Its name is on some screens: the same in every run whose pictures are compared.)
  const user = LOOK ? 'shots-look' : `shots-${Date.now()}`;

  if (LOOK) sameUserIds();
  await desktop(browser, user);
  if (LOOK_ONLY !== 'desktop') await phone(browser, user);

  const seconds = Math.round((Date.now() - started) / 1000);
  writeContactSheet(OUT, shots, seconds);
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(shots, null, 2));
  console.log(`${shots.length} screenshots in ${seconds} s: ${join(OUT, 'index.html')}`);
  if (errors.length) console.log(`${errors.length} parts failed:\n${errors.join('\n\n')}`);
  // (Cuts and blocked blurs are taken once, in light; missing blurs in each theme, `dark: …`)
  const clipped = shots.flatMap((s) =>
    (s.clipped ?? [])
      .filter((c) => s.theme === 'light' || c.startsWith('dark: '))
      .map((c) => `${s.layout} / ${s.area} / ${s.name}: ${c}`),
  );
  if (clipped.length) console.log(`${clipped.length} clipped edges:\n${clipped.join('\n')}`);
  // Accessibility (axe.ts, dev/axe-report.ts): each element once per rule, with its screens.
  const a11y = report(shots);
  console.log(`axe: ${Math.round(axeMs / 1000)} s of the run`);
  if (a11y.lines.length)
    console.log(`${a11y.lines.length} accessibility findings (axe):\n${a11y.lines.join('\n')}`);
  expect(errors, 'screens that could not be reached').toEqual([]);
  expect(
    clipped,
    'borders, rings or outlines cut off, blurs blocked or missing (see index.html)',
  ).toEqual([]);
  expect(
    a11y.fails,
    'serious or critical accessibility findings (axe; known ones: dev/axe-report.ts KNOWN)',
  ).toEqual([]);
});
