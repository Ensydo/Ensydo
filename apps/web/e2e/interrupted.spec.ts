import { expect, type Page } from '@playwright/test';
import {
  addTask,
  saved,
  setUp,
  tasks,
  test,
  withMotion,
  withServiceWorker,
  workerMasterKey,
} from './helpers';
import { held, heldIn, type Held } from './held';
import { nodeDevice, type Seeder } from './seed';

/**
 * Whatever a person does, the tab may go right after it: reloaded, closed, or its process killed.
 * Each test does one thing and takes the page away at once, without waiting for `data-saving`,
 * then opens the app again and asks the core what it holds.
 */

// With motion, as people have it: a tick is stored only after the pause that shows it.
test.beforeEach(({ page }) => page.emulateMedia(withMotion));

const cut = {
  /** F5 */
  reload: async (page: Page) => {
    await page.reload();
    return page;
  },
  /** The tab's × */
  close: async (page: Page) => {
    const next = await page.context().newPage();
    const closed = page.waitForEvent('close');
    await page.close({ runBeforeUnload: true });
    await closed;
    await next.goto('/');
    return next;
  },
  /** The renderer killed, as out of memory: no pagehide, nothing */
  crash: async (page: Page) => {
    const next = await page.context().newPage();
    const cdp = await page.context().newCDPSession(page);
    const crashed = page.waitForEvent('crash');
    void cdp.send('Page.crash').catch(() => {});
    await crashed;
    // (Playwright can't switch the context's network with a dead tab in it.)
    await page.close();
    await next.goto('/');
    return next;
  },
};

const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });
const detail = (page: Page) => page.getByTestId('task-detail');
const open = async (page: Page, title: string) => {
  await row(page, title).getByTestId('task-title').click();
  await expect(detail(page).getByLabel('Title', { exact: true })).toHaveValue(title);
};

/** Up to the cursor in the comment field of Groceries */
const writeComment = async (page: Page) => {
  await open(page, 'Groceries');
  await detail(page).getByRole('button', { name: 'More' }).click();
  await page.getByTestId('add-comment').click();
  await expect(commentField(page)).toBeFocused();
};
const commentField = (page: Page) => detail(page).getByRole('textbox', { name: 'Add a comment' });
const editField = (page: Page) => detail(page).getByTestId('comment-edit').getByRole('textbox');
/** Up to the cursor at the end of the comment "Oat milk" being edited */
const editComment = async (page: Page) => {
  await writeComment(page);
  await page.keyboard.type('Oat milk');
  await page.keyboard.press('Enter');
  const comment = detail(page).getByTestId('comment');
  await expect(comment).toHaveCount(1);
  await saved(page);
  await comment.hover();
  await comment.getByRole('button', { name: 'Comment menu' }).click();
  await page.getByRole('menuitem', { name: 'Edit comment' }).click();
  await expect(editField(page)).toBeFocused();
};
const newTask = async (page: Page) => {
  await page.mouse.move(1, 1);
  await page.keyboard.press('t');
};
const newTitle = (page: Page) => page.getByTestId('new-task-card').getByLabel('Title');

interface Act {
  name: string;
  /** Up to the last key or press, which `last` is: nothing of it is waited for */
  before?: (page: Page) => Promise<unknown>;
  last: (page: Page) => Promise<unknown>;
  /** What the core must hold of it */
  shows: (h: Held) => unknown;
  want: unknown;
  /** What the app must show after it, unless it was killed */
  then?: (page: Page) => Promise<unknown>;
}

const one = (h: Held, title = 'Groceries') => h.tasks.filter((t) => t.title === title);

const acts: Act[] = [
  {
    name: 'a tick',
    last: (p) => row(p, 'Groceries').getByRole('checkbox').click(),
    shows: (h) => one(h).map((t) => t.done),
    want: [true],
  },
  {
    name: 'a new task',
    before: async (p) => {
      await p.mouse.move(1, 1);
      await p.keyboard.press('t');
      await p.getByTestId('new-task-card').getByLabel('Title').fill('Brand new');
    },
    last: (p) => p.keyboard.press('Enter'),
    shows: (h) => one(h, 'Brand new').length,
    want: 1,
    // Added, so the next one doesn't begin with it.
    then: async (p) => {
      await p.mouse.move(1, 1);
      await p.keyboard.press('t');
      await expect(p.getByTestId('new-task-card').getByLabel('Title')).toHaveValue('');
    },
  },
  {
    name: 'a title typed',
    before: async (p) => {
      await open(p, 'Groceries');
      await detail(p).getByLabel('Title', { exact: true }).click();
      await p.keyboard.press('End');
    },
    last: (p) => p.keyboard.type(' today'),
    shows: (h) => h.tasks.map((t) => t.title),
    want: ['Groceries today', 'Laundry'],
  },
  {
    name: 'a description typed',
    before: async (p) => {
      await open(p, 'Groceries');
      await detail(p).getByLabel('Description', { exact: true }).click();
    },
    last: (p) => p.keyboard.type('Milk and bread'),
    shows: (h) => one(h).map((t) => t.notes),
    want: ['Milk and bread'],
  },
  {
    name: 'a checklist line',
    before: async (p) => {
      await open(p, 'Groceries');
      await detail(p).getByTestId('checklist-toggle').click();
      await detail(p).getByTestId('checklist-add').fill('Milk');
    },
    last: (p) => p.keyboard.press('Enter'),
    shows: (h) => one(h).map((t) => t.checklist),
    want: [['[ ] Milk']],
  },
  {
    name: 'a checklist line changed',
    before: async (p) => {
      await open(p, 'Groceries');
      await detail(p).getByTestId('checklist-toggle').click();
      await detail(p).getByTestId('checklist-add').fill('Milk');
      await p.keyboard.press('Enter');
      await saved(p);
      await detail(p).getByTestId('checklist-item').getByRole('textbox').click();
      await p.keyboard.press('End');
    },
    last: (p) => p.keyboard.type(' and eggs'),
    shows: (h) => one(h).map((t) => t.checklist),
    want: [['[ ] Milk and eggs']],
  },
  {
    name: 'a checklist line ticked',
    before: async (p) => {
      await open(p, 'Groceries');
      await detail(p).getByTestId('checklist-toggle').click();
      await detail(p).getByTestId('checklist-add').fill('Milk');
      await p.keyboard.press('Enter');
      await saved(p);
    },
    last: (p) => detail(p).getByTestId('checklist-item').getByRole('checkbox').click(),
    shows: (h) => one(h).map((t) => t.checklist),
    want: [['[x] Milk']],
  },
  {
    name: 'a checklist line typed, not added yet',
    before: async (p) => {
      await open(p, 'Groceries');
      await detail(p).getByTestId('checklist-toggle').click();
      await detail(p).getByTestId('checklist-add').click();
    },
    last: (p) => p.keyboard.type('Milk'),
    shows: (h) => one(h).map((t) => t.checklist),
    want: [['[ ] Milk']],
  },
  {
    name: 'a subtask',
    before: async (p) => {
      await open(p, 'Groceries');
      await detail(p).getByRole('button', { name: 'More' }).click();
      await p.getByTestId('menu-subtask').click();
      await detail(p).getByLabel('Add a subtask').fill('Milk');
    },
    last: (p) => p.keyboard.press('Enter'),
    shows: (h) => one(h, 'Milk').map((t) => t.parent),
    want: ['Groceries'],
  },
  {
    name: 'a comment sent',
    before: async (p) => {
      await writeComment(p);
      await p.keyboard.type('Oat milk');
    },
    last: (p) => p.keyboard.press('Enter'),
    shows: (h) => one(h).map((t) => t.comments),
    want: [['Oat milk']],
    // Sent, so the field doesn't hold it any more.
    then: async (p) => {
      // (A closed tab's next one begins without the task open.)
      if (!new URL(p.url()).pathname.startsWith('/t/')) await open(p, 'Groceries');
      await expect(detail(p).getByTestId('comment')).toHaveCount(1);
      await expect(detail(p).getByTestId('comment-open')).toBeVisible();
    },
  },
  {
    name: "a comment's edit saved",
    before: async (p) => {
      await editComment(p);
      await p.keyboard.type(', two');
    },
    last: (p) => detail(p).getByRole('button', { name: 'Save' }).click(),
    shows: (h) => one(h).map((t) => t.comments),
    want: [['Oat milk, two']],
    // Saved, so it isn't being edited any more.
    then: async (p) => {
      if (!new URL(p.url()).pathname.startsWith('/t/')) await open(p, 'Groceries');
      await expect(detail(p).getByTestId('comment-body')).toHaveText('Oat milk, two');
      await expect(editField(p)).toHaveCount(0);
    },
  },
  {
    name: 'a priority',
    before: (p) => row(p, 'Groceries').click({ button: 'right' }),
    last: (p) => p.getByRole('menuitemradio', { name: 'High' }).click(),
    shows: (h) => one(h).map((t) => t.priority),
    want: [3],
  },
  {
    name: 'a delete',
    before: async (p) => {
      await open(p, 'Groceries');
      await detail(p).getByRole('button', { name: 'More' }).click();
    },
    last: (p) => p.getByRole('menuitem', { name: 'Delete task' }).click(),
    shows: (h) => [h.tasks.map((t) => t.title), h.trash],
    want: [['Laundry'], ['Groceries']],
  },
];

const HOME = async (s: Seeder) => s.open(await s.list('Home', { tasks: ['Groceries', 'Laundry'] }));
const name = (what: string) =>
  `e2e-${what}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const started = (page: Page) => expect(page.getByRole('heading', { level: 1 })).toBeVisible();

/** What the server has for the account: a new device's first sync */
async function onServer(page: Page, baseURL: string) {
  const { id } = (await (await page.request.get('/api/me')).json()) as { id: string };
  const device = await nodeDevice(page.request, baseURL, id, await workerMasterKey());
  return heldIn(await device.storage.all());
}

for (const act of acts)
  for (const [how, take] of Object.entries(cut))
    // @feature:tasks.instant-edits
    test(`${act.name}, then at once: ${how}`, async ({ page: first }) => {
      let page = first;
      await setUp(page, name('cut'), HOME);
      await expect(row(page, 'Groceries')).toBeVisible();
      await act.before?.(page);
      const was = act.shows(await held(page));
      await act.last(page);
      page = await take(page);
      await started(page);
      // What a page that went away kept is written as the app starts, before anything shows.
      const now = act.shows(await held(page));
      // A killed process gets no last word: it's as before or done, never half or twice.
      if (how === 'crash') expect([act.want, was]).toContainEqual(now);
      else {
        expect(now).toEqual(act.want);
        await act.then?.(page);
      }
    });

/** Written, but not added or sent yet: only this device has it, not the core */
const halves = [
  {
    name: 'a new task being written',
    begin: async (page: Page) => {
      await newTask(page);
      await newTitle(page).click();
    },
    shows: async (page: Page, text: string) => {
      await newTask(page);
      await expect(newTitle(page)).toHaveValue(text);
    },
  },
  {
    name: 'a comment being written',
    begin: writeComment,
    // (The task opens again with the page.)
    shows: (page: Page, text: string) => expect(commentField(page)).toHaveText(text),
  },
  {
    name: 'a comment being edited',
    begin: async (page: Page) => {
      await editComment(page);
      await page.keyboard.press('ControlOrMeta+a');
    },
    shows: async (page: Page, text: string) => {
      await expect(editField(page)).toHaveText(text);
      // Not as the draft of a new comment too: its field would be open.
      await expect(detail(page).getByTestId('comment-open')).toBeVisible();
    },
  },
];
/** The app's own reload: a file of its version is gone (lib/update.ts) */
const own = async (page: Page) => {
  const loaded = page.waitForEvent('load');
  await page.evaluate(() =>
    window.dispatchEvent(new Event('vite:preloadError', { cancelable: true })),
  );
  await loaded;
  return page;
};

for (const half of halves)
  for (const [how, take] of Object.entries({
    reload: cut.reload,
    close: cut.close,
    'reloaded by the app': own,
  }))
    // @feature:tasks.draft-kept @feature:comments.draft
    test(`${half.name}, then at once: ${how}`, async ({ page: first }) => {
      let page = first;
      await setUp(page, name('half'), HOME);
      await expect(row(page, 'Groceries')).toBeVisible();
      const url = async () => new URL(page.url()).pathname;
      await half.begin(page);
      await page.keyboard.type('Half a line');
      const at = await url();
      page = await take(page);
      // (A closed tab's next one begins at the start page.)
      if (at.startsWith('/t/') && (await url()) !== at) await page.goto(at);
      await started(page);
      await half.shows(page, 'Half a line');
    });

test.describe(() => {
  // It reloads without a connection, which only the service worker answers.
  test.use(withServiceWorker);

  // @feature:offline.use @feature:offline.queue
  test('everything done without a connection survives a reload and a killed tab, and reaches the server once', async ({
    page: first,
    baseURL,
  }) => {
    let page = first;
    await setUp(page, name('off'), HOME);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.context().setOffline(true);
    await addTask(page, 'Without a net');
    await acts.find((a) => a.name === 'a priority')!.before!(page);
    await acts.find((a) => a.name === 'a priority')!.last(page);
    await saved(page);
    await page.reload();
    await started(page);
    await addTask(page, 'After a reload');
    await row(page, 'Laundry').getByRole('checkbox').click();
    await expect(row(page, 'Laundry')).toHaveCount(0);
    await saved(page);
    const before = await held(page);
    page = await cut.crash(page);
    await started(page);
    expect(await held(page)).toEqual(before);
    expect(before.tasks.map((t) => [t.title, t.done, t.priority])).toEqual([
      ['After a reload', false, 0],
      ['Groceries', false, 3],
      ['Laundry', true, 0],
      ['Without a net', false, 0],
    ]);
    await page.context().setOffline(false);
    await expect.poll(() => onServer(page, baseURL!), { timeout: 20_000 }).toEqual(before);
    expect(await held(page)).toEqual(before);
  });
});

// @feature:offline.queue @feature:sync.live
test('the connection cut in the middle of a sync: nothing is lost or twice', async ({
  page,
  baseURL,
}) => {
  await setUp(page, name('flaky'), HOME);
  // Every other push gets to the server and its answer doesn't get back: it's sent again.
  let pushes = 0;
  let lost = 0;
  await page.context().route('**/api/sync/**', async (route) => {
    if (route.request().method() !== 'POST' || pushes++ % 2) return route.fallback();
    await route.fetch().catch(() => undefined);
    lost++;
    await route.abort('connectionreset').catch(() => undefined);
  });
  for (const title of ['One', 'Two', 'Three']) await addTask(page, title);
  await row(page, 'Two').getByRole('checkbox').click();
  await expect(row(page, 'Two')).toHaveCount(0);
  await saved(page);
  const mine = await held(page);
  expect(mine.tasks.map((t) => [t.title, t.done])).toEqual([
    ['Groceries', false],
    ['Laundry', false],
    ['One', false],
    ['Three', false],
    ['Two', true],
  ]);
  await expect.poll(() => onServer(page, baseURL!), { timeout: 30_000 }).toEqual(mine);
  expect(lost).toBeGreaterThan(0);
  expect(await held(page)).toEqual(mine);
});

// @feature:sync.live @feature:tasks.instant-edits
test('two tabs of one account at the same time: both keep what the other did', async ({
  page: a,
  baseURL,
}) => {
  await setUp(a, name('tabs'), HOME);
  const at = a.url();
  const b = await a.context().newPage();
  await b.goto(at);
  await expect(row(b, 'Groceries')).toBeVisible();
  // One field of the same task in each, and a new task each.
  await open(a, 'Groceries');
  await detail(a).getByLabel('Description', { exact: true }).click();
  await row(b, 'Groceries').click({ button: 'right' });
  await Promise.all([
    a.keyboard.type('Milk and bread'),
    b.getByRole('menuitemradio', { name: 'High' }).click(),
  ]);
  await a.keyboard.press('Escape');
  await Promise.all([addTask(a, 'From the one'), addTask(b, 'From the other')]);
  await row(b, 'Laundry').getByRole('checkbox').click();
  const want = [
    ['From the one', false, '', 0],
    ['From the other', false, '', 0],
    ['Groceries', false, 'Milk and bread', 3],
    ['Laundry', true, '', 0],
  ];
  const shows = (h: Held) => h.tasks.map((t) => [t.title, t.done, t.notes, t.priority]);
  await expect.poll(async () => shows(await held(a))).toEqual(want);
  await expect
    .poll(async () => shows(await onServer(a, baseURL!)), { timeout: 20_000 })
    .toEqual(want);
  // And both show it.
  for (const p of [a, b])
    for (const title of ['From the one', 'From the other', 'Groceries'])
      await expect(row(p, title)).toHaveCount(1);
  // One closed right after an edit in it: the other has it.
  await row(b, 'From the one').getByRole('checkbox').click();
  await saved(b);
  await b.close({ runBeforeUnload: true });
  await expect(row(a, 'From the one')).toHaveCount(0);
  expect(shows(await held(a))[0]).toEqual(['From the one', true, '', 0]);
});
