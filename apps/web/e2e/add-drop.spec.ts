import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { test, setUp, tasks, toast, reload, pickTag } from './helpers';
import type { Seeder } from './seed';

// lJpkbOZ4: a + dragged into a list on a phone, and none of the tasks then written were
// saved. What's written into a new task must never be lost: these pin down the + drop on a phone,
// end to end, and what happens when the drop's touch goes astray or the save fails.

/** A long list of projects: a long first section, then a short one, and one after it */
async function sectionedList(s: Seeder) {
  const sections = [
    ['Backlog', 12],
    ['Todo', 3],
    ['Doing', 12],
  ] as const;
  s.open(
    await s.list('Projects', {
      sections: sections.map(([name]) => name),
      tasks: sections.flatMap(([name, n]) =>
        Array.from({ length: n }, (_, i) => ({ title: `${name} ${i + 1}`, section: name })),
      ),
    }),
  );
}

/** Real touches (CDP), so the page is a touch page and + is pressed as on a phone */
async function fingers(ctx: BrowserContext, a: Page) {
  const cdp = await ctx.newCDPSession(a);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const center = async (l: Locator) => {
    const b = (await l.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const tap = async (l: Locator) => {
    const c = await center(l);
    await touch('touchStart', c.x, c.y);
    await touch('touchEnd');
  };
  /** + held and moved to (x, y); `midway` runs halfway there, the finger still down */
  const dragAdd = async (
    to: () => Promise<{ x: number; y: number }>,
    midway?: () => Promise<void>,
  ) => {
    const from = await center(a.getByTestId('fab-add'));
    await touch('touchStart', from.x, from.y);
    const at = await to();
    const steps = 14;
    for (let i = 1; i <= steps; i++) {
      await touch(
        'touchMove',
        from.x + ((at.x - from.x) * i) / steps,
        from.y + ((at.y - from.y) * i) / steps,
      );
      if (i === steps / 2) await midway?.();
    }
    await expect(a.getByTestId('add-drop-line')).toBeVisible();
    await touch('touchEnd');
  };
  return { touch, tap, center, dragAdd };
}

/** The bar back where it rests, after a card in place closed (no longer away, not moving) */
async function barBack(a: Page) {
  const bar = a.getByTestId('nav-bar');
  await expect(bar).not.toHaveAttribute('data-away');
  await expect(a.getByTestId('fab-go')).toBeVisible();
  let was = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await bar.boundingBox());
      const still = now === was;
      was = now;
      return still;
    })
    .toBe(true);
}

const inSection = (a: Page, name: string) =>
  a
    .locator('main [data-section-id]')
    .filter({ has: a.locator('[data-section-heading]', { hasText: name }) })
    .getByTestId('task-title');

/** The jump menu held › a section (the list's sections in its card), with the list at rest after it */
async function goTo(a: Page, f: Awaited<ReturnType<typeof fingers>>, name: string) {
  const button = a.getByTestId('jump-menu-button');
  await expect(button).toBeVisible();
  const from = await f.center(button);
  await f.touch('touchStart', from.x, from.y);
  const menu = a.getByTestId('jump-menu');
  await expect(menu).toBeVisible();
  await f.touch('touchMove', from.x - 12, from.y - 12);
  const row = menu.getByTestId('jump-section').filter({ hasText: name });
  // (Once the menu has opened: its rows still move while it grows.)
  let was = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await row.boundingBox());
      const still = now === was;
      was = now;
      return still;
    })
    .toBe(true);
  // Slid onto the section and let go there.
  const at = await f.center(row);
  await f.touch('touchMove', at.x, at.y);
  await f.touch('touchEnd');
  await expect(menu).toHaveCount(0);
  const heading = a.locator('main [data-section-heading]').filter({ hasText: name });
  await expect.poll(async () => (await heading.boundingBox())?.y ?? -1).toBeLessThan(300);
  // (Still.)
  let last = NaN;
  await expect
    .poll(async () => {
      const y = (await heading.boundingBox())!.y;
      const still = y === last;
      last = y;
      return still;
    })
    .toBe(true);
}

async function phone(browser: import('@playwright/test').Browser, user: string) {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    if (sessionStorage.getItem('e2e-set')) return;
    sessionStorage.setItem('e2e-set', '1');
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  // A large phone.
  await a.setViewportSize({ width: 432, height: 936 });
  await setUp(a, `${user}-${Date.now()}`, sectionedList);
  await expect(tasks(a)).toHaveCount(27);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  return { ctx, a };
}

// @feature:tasks.add-drag-plus
test('phone: + dropped into a section after Go to writes the task there, and it is saved', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-drop-goto');
  const f = await fingers(ctx, a);
  const { dragAdd } = f;
  const card = a.getByTestId('new-task-card');
  const title = card.getByLabel('Title');

  await goTo(a, f, 'Todo');
  // Let go on the upper half of Todo 2: the new task goes between Todo 1 and Todo 2.
  await dragAdd(async () => {
    const r = (await tasks(a).filter({ hasText: 'Todo 2' }).boundingBox())!;
    return { x: r.x + r.width / 2, y: r.y + r.height / 4 };
  });
  // The drag is over: no Cancel or Inbox target, no outline left behind; the card is open there.
  await expect(a.getByTestId('add-drop-cancel')).toHaveCount(0);
  await expect(a.getByTestId('add-drop-inbox')).toHaveCount(0);
  await expect(a.getByTestId('add-drop-line')).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(card).not.toHaveAttribute('data-floating');
  await expect(title).toBeFocused();
  await a.keyboard.type('Dropped and written');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(inSection(a, 'Todo')).toHaveText([
    'Todo 1',
    'Dropped and written',
    'Todo 2',
    'Todo 3',
  ]);

  // Again, now closed with a tap beside it (on another row: the header steps aside while it's
  // open, qqQIPupP) instead of Enter: added all the same.
  await dragAdd(async () => {
    const r = (await tasks(a).filter({ hasText: 'Todo 3' }).boundingBox())!;
    return { x: r.x + r.width / 2, y: r.y + r.height / 4 };
  });
  await expect(title).toBeFocused();
  await a.keyboard.type('Second drop');
  await tasks(a).filter({ hasText: 'Todo 1' }).getByTestId('task-title').tap();
  await expect(card).toHaveCount(0);
  const expected = ['Todo 1', 'Dropped and written', 'Todo 2', 'Second drop', 'Todo 3'];
  await expect(inSection(a, 'Todo')).toHaveText(expected);

  // Saved, not only shown: still there after a reload.
  await a.reload();
  await expect(inSection(a, 'Todo')).toHaveText(expected);
  await expect(inSection(a, 'Backlog')).toHaveCount(12);
  await ctx.close();
});

// (Also where the line that adds a task is, under each section's last row: 2JC2PLrP. Unlike a
// dragged row, + goes where its outline is nearest the finger: above a row down to its bottom edge.)
// @feature:tasks.add-drag-plus
test("phone: + dropped on a section's first or last row goes above it, under the row below it", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-drop-halves');
  const f = await fingers(ctx, a);
  const card = a.getByTestId('new-task-card');
  await goTo(a, f, 'Todo');
  const drops = [
    ['Todo 1', 0.25, 'Upper 1'],
    ['Todo 1', 0.75, 'Lower 1'],
    ['Todo 1', 1.25, 'Under 1'],
    ['Todo 3', 0.25, 'Upper 3'],
    ['Todo 3', 0.75, 'Lower 3'],
    ['Todo 3', 1.25, 'Under 3'],
  ] as const;
  for (const [onto, at, name] of drops) {
    await barBack(a);
    await f.dragAdd(async () => {
      const r = (await tasks(a).filter({ hasText: onto }).boundingBox())!;
      return { x: r.x + r.width / 2, y: r.y + r.height * at };
    });
    await expect(card.getByLabel('Title')).toBeFocused();
    await a.keyboard.type(name);
    await a.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
  }
  await expect(inSection(a, 'Todo')).toHaveText([
    'Upper 1',
    'Lower 1',
    'Todo 1',
    'Under 1',
    'Todo 2',
    'Upper 3',
    'Lower 3',
    'Todo 3',
    'Under 3',
  ]);
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test("phone: + dragged on even when its touch stops reaching it (the capture lost), and it doesn't stay stuck", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-drop-lost');
  const f = await fingers(ctx, a);
  const { tap, dragAdd } = f;
  const card = a.getByTestId('new-task-card');

  await goTo(a, f, 'Todo');
  // Halfway, the page loses the pointer capture (as Android's WebView may, e.g. when the bar
  // under + changes): the rest of the drag and the lift go to whatever is under the finger.
  await dragAdd(
    async () => {
      const r = (await tasks(a).filter({ hasText: 'Todo 2' }).boundingBox())!;
      return { x: r.x + r.width / 2, y: r.y + r.height / 4 };
    },
    () =>
      a.evaluate(() => {
        const fab = document.querySelector<HTMLElement>('[data-testid=fab-add]')!;
        for (let id = 0; id < 20; id++)
          if (fab.hasPointerCapture(id)) fab.releasePointerCapture(id);
      }),
  );
  await expect(a.getByTestId('add-drop-cancel')).toHaveCount(0);
  await expect(a.getByTestId('add-drop-inbox')).toHaveCount(0);
  await expect(a.getByTestId('add-drop-line')).toHaveCount(0);
  await expect(card).toBeVisible();
  await a.keyboard.type('Caught anyway');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(inSection(a, 'Todo')).toHaveText(['Todo 1', 'Caught anyway', 'Todo 2', 'Todo 3']);
  // The bar works as before: + taps, Go to opens.
  // (The bar rises back a frame after the card has gone; a CDP touch comes sooner than a finger.)
  await barBack(a);
  await tap(a.getByTestId('fab-go'));
  await expect(a.getByTestId('nav-menu-go')).toBeVisible();
  await ctx.close();
});

test('a new task that fails to save is not lost: a warning, and the next new task starts with it', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-drop-fail');
  const f = await fingers(ctx, a);
  const { tap, dragAdd } = f;
  const card = a.getByTestId('new-task-card');
  const title = card.getByLabel('Title');

  await goTo(a, f, 'Todo');
  await dragAdd(async () => {
    const r = (await tasks(a).filter({ hasText: 'Todo 2' }).boundingBox())!;
    return { x: r.x + r.width / 2, y: r.y + r.height / 4 };
  });
  await expect(title).toBeFocused();
  // What's reported to the server's log (its telemetry): where it got lost and how, never the text.
  // Only with Send diagnostics on (this server collects none, so set it as the switch would).
  await a.evaluate(() => localStorage.setItem('ensydo:error-reports', 'true'));
  const reports: { where: string; level: string; message: string; stack?: string }[] = [];
  a.on('request', (req) => {
    if (req.url().endsWith('/api/client-errors') && req.method() === 'POST')
      reports.push(...(req.postDataJSON() as { errors: typeof reports }).errors);
  });
  // The local database refuses writes (a closed database, a full disk).
  await a.evaluate(() => {
    const w = window as unknown as { e2eRefuse?: () => void };
    const fail = () => {
      throw new DOMException('Refused by the test', 'UnknownError');
    };
    const saved = {
      put: IDBObjectStore.prototype.put,
      add: IDBObjectStore.prototype.add,
      bulk: IDBObjectStore.prototype.delete,
    };
    IDBObjectStore.prototype.put = fail;
    IDBObjectStore.prototype.add = fail;
    w.e2eRefuse = () => {
      IDBObjectStore.prototype.put = saved.put;
      IDBObjectStore.prototype.add = saved.add;
    };
  });
  await a.keyboard.type('Must not vanish');
  await a.keyboard.press('Enter');
  await expect(toast(a, 'Must not vanish')).toBeVisible();
  // The card went (nothing to shrink into), nothing was added.
  await expect(card).toHaveCount(0);
  await expect(inSection(a, 'Todo')).toHaveText(['Todo 1', 'Todo 2', 'Todo 3']);
  await expect
    .poll(() => reports.find((r) => r.where === 'add lost: save failed'))
    .toMatchObject({ level: 'warn', stack: expect.any(String) });
  const lost = reports.find((r) => r.where === 'add lost: save failed')!;
  expect(lost.message).toContain('title=15');
  expect(lost.message).toMatch(/steps: .*\+ down.*\+ dragging.*\+ let go on=task.*card.*saving/);
  expect(JSON.stringify(reports)).not.toContain('vanish');
  // Nothing else the refused writes took (a tip counted, TbKy5mLC) comes up as an unexpected
  // error (its toast lay over + for 6 s, and the tap below went to it): the problem card says
  // only that the task wasn't saved (8hkzzCvi: failures show there, at the top on phones).
  const problem = a.getByTestId('crash-toast');
  await expect(problem).toContainText('Must not vanish');
  await expect(problem).not.toContainText('Something went wrong');
  await a.evaluate(() => (window as unknown as { e2eRefuse: () => void }).e2eRefuse());

  // The next new task starts with what was written; added now, it's saved.
  await tap(a.getByTestId('fab-add'));
  await expect(card).toBeVisible();
  await expect(title).toHaveValue('Must not vanish');
  await expect(card).toContainText('Draft restored');
  await title.press('Enter');
  await expect(card).toHaveCount(0);
  await reload(a);
  await expect(tasks(a).filter({ hasText: 'Must not vanish' })).toHaveCount(1);
  await ctx.close();
});

// idScs9jR: after Go to › Todo, a tap on + added the task to Backlog, above it.
test('phone: + tapped after Go to adds the task to the section at the top', async ({ browser }) => {
  const { ctx, a } = await phone(browser, 'e2e-tap-goto');
  const f = await fingers(ctx, a);
  const { tap } = f;
  const card = a.getByTestId('new-task-card');

  // As on a phone: Completed in a section at the end, so the filter bar sticks to the top, and
  // Backlog's heading, stuck at its part's end, hides under it.
  await tasks(a).filter({ hasText: 'Doing 12' }).getByRole('checkbox').tap();
  const chip = a.getByTestId('done-filter-chip');
  await a
    .locator('main .overflow-y-auto')
    .first()
    .evaluate((el) => el.scrollTo({ top: 0 }));
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'inline');
  await chip.click();
  await expect(chip).toHaveAttribute('data-mode', 'section');

  // (Off the top: there, with Undo up, the jump menu's button gives Undo its place)
  await a
    .locator('main .overflow-y-auto')
    .first()
    .evaluate((el) => el.scrollTo({ top: 40 }));
  await goTo(a, f, 'Todo');
  await tap(a.getByTestId('fab-add'));
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Tapped in Todo');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(inSection(a, 'Todo')).toHaveText(['Todo 1', 'Todo 2', 'Todo 3', 'Tapped in Todo']);
  await expect(inSection(a, 'Backlog')).toHaveCount(12);
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test('phone: + dropped under a section the filter emptied adds the task there, and it stays in view (OLyuWU5R)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    if (sessionStorage.getItem('e2e-set')) return;
    sessionStorage.setItem('e2e-set', '1');
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await a.setViewportSize({ width: 432, height: 936 });
  await setUp(a, `e2e-drop-filter-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Projects', {
        sections: ['First', 'Middle', 'Last'],
        tasks: [
          { title: 'First a', tags: ['home'], section: 'First' },
          { title: 'First b', section: 'First' },
          { title: 'Middle a', section: 'Middle' },
          { title: 'Middle b', section: 'Middle' },
          { title: 'Last a', tags: ['home'], section: 'Last' },
          { title: 'Last b', tags: ['home'], section: 'Last' },
        ],
      }),
    ),
  );
  await expect(tasks(a)).toHaveCount(6);
  await pickTag(a, 'home');
  await expect(inSection(a, 'Middle')).toHaveCount(2);
  await expect(inSection(a, 'Middle').first()).toBeHidden();
  const f = await fingers(ctx, a);
  const { dragAdd } = f;
  const card = a.getByTestId('new-task-card');

  // Under Middle's heading (all its tasks filtered away): the card opens in Middle, not in Last.
  await dragAdd(async () => {
    const r = (await a
      .locator('main [data-section-heading]')
      .filter({ hasText: 'Middle' })
      .boundingBox())!;
    return { x: r.x + r.width / 2, y: r.y + r.height + 8 };
  });
  await expect(card.getByLabel('Title')).toBeFocused();
  const middle = a
    .locator('main [data-section-id]')
    .filter({ has: a.locator('[data-section-heading]', { hasText: 'Middle' }) });
  await expect(middle.getByTestId('new-task-place')).toHaveCount(1);
  await a.keyboard.type('Written under the filter');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  // Saved there, with the filter's tag, so it's still in view.
  const added = tasks(a).filter({ hasText: 'Written under the filter' });
  await expect(added).toBeVisible();
  await expect(added.getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: home');
  await expect(inSection(a, 'Middle').filter({ hasText: 'Written under' })).toHaveCount(1);
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test('phone: + dragged into a list with no tasks and no sections shows its outline and adds the task there (rKg7H7Fu)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true });
  const a = await ctx.newPage();
  await a.addInitScript(() => {
    if (sessionStorage.getItem('e2e-set')) return;
    sessionStorage.setItem('e2e-set', '1');
    localStorage.setItem('ensydo:phone-details', '"inline"');
  });
  await a.setViewportSize({ width: 432, height: 936 });
  await setUp(a, `e2e-drop-empty-${Date.now()}`, async (s) => s.open(await s.list('Nothing yet')));
  await expect(a.getByTestId('empty-list')).toBeVisible();
  const f = await fingers(ctx, a);
  const { dragAdd } = f;
  const card = a.getByTestId('new-task-card');

  // Over what the empty list says: the outline shows at the list's top (dragAdd waits for it).
  await dragAdd(async () => {
    const r = (await a.getByTestId('empty-list').boundingBox())!;
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('The first one');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).filter({ hasText: 'The first one' })).toBeVisible();
  await ctx.close();
});

// @feature:tasks.add-drag-plus
test("phone: + let go on the outline's New note spot adds a note there; on New task, a task (t7gbqbHx)", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-drop-note');
  const f = await fingers(ctx, a);
  const { touch, center, dragAdd } = f;
  const card = a.getByTestId('new-task-card');
  const line = a.getByTestId('add-drop-line');
  const taskSpot = a.getByTestId('add-drop-task');
  const noteSpot = a.getByTestId('add-drop-note');

  await goTo(a, f, 'Todo');
  // + held, over the upper half of Todo 2 on the left: New task is lit, New note beside it.
  const r = (await tasks(a).filter({ hasText: 'Todo 2' }).boundingBox())!;
  const y = r.y + r.height / 4;
  const from = await center(a.getByTestId('fab-add'));
  await touch('touchStart', from.x, from.y);
  for (let i = 1; i <= 12; i++)
    await touch(
      'touchMove',
      from.x + (r.x + 40 - from.x) * (i / 12),
      from.y + (y - from.y) * (i / 12),
    );
  await expect(line).toBeVisible();
  await expect(taskSpot).toHaveText('New task');
  await expect(noteSpot).toHaveText('Note');
  await expect(taskSpot).toHaveAttribute('data-on');
  await expect(noteSpot).not.toHaveAttribute('data-on');
  // New task on the left, New note on the right.
  const t = (await taskSpot.boundingBox())!;
  const n = (await noteSpot.boundingBox())!;
  expect(t.x).toBeLessThan(n.x);

  // Slid right onto New note: it's lit, and that's what letting go adds.
  for (let i = 1; i <= 6; i++)
    await touch('touchMove', r.x + 40 + (n.x + n.width / 2 - r.x - 40) * (i / 6), y);
  await expect(noteSpot).toHaveAttribute('data-on');
  await expect(taskSpot).not.toHaveAttribute('data-on');
  await expect(line).toHaveAttribute('data-note');
  await touch('touchEnd');
  await expect(line).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Door code');
  await a.keyboard.press('Enter');
  // (A new note opens to be written on.)
  await expect(a.getByTestId('inline-detail')).toBeVisible();
  await a.goBack();
  await expect(a.getByTestId('inline-detail')).toHaveCount(0);
  await expect(inSection(a, 'Todo')).toHaveText(['Todo 1', 'Door code', 'Todo 2', 'Todo 3']);
  const note = tasks(a).filter({ hasText: 'Door code' });
  await expect(note.getByTestId('note-icon')).toBeVisible();

  // Let go on New task (the row's middle, as before): a task, as ever.
  await dragAdd(async () => {
    const b = (await tasks(a).filter({ hasText: 'Todo 3' }).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 4 };
  });
  await expect(card.getByLabel('Title')).toBeFocused();
  await a.keyboard.type('Call back');
  await a.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  const expected = ['Todo 1', 'Door code', 'Todo 2', 'Call back', 'Todo 3'];
  await expect(inSection(a, 'Todo')).toHaveText(expected);
  await expect(tasks(a).filter({ hasText: 'Call back' }).getByTestId('note-icon')).toHaveCount(0);

  // Saved as a note, not only shown as one.
  await a.reload();
  await expect(inSection(a, 'Todo')).toHaveText(expected);
  await expect(tasks(a).filter({ hasText: 'Door code' }).getByTestId('note-icon')).toBeVisible();
  await ctx.close();
});

test(
  'phone: the jump button steps aside with the bar while a task is open in place, and comes back with it (2wG5UzbB)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-jump-card');
    const f = await fingers(ctx, a);
    const button = a.getByTestId('jump-menu-button');
    const bar = a.getByTestId('nav-bar');
    // A long list: the button is there (more below).
    await expect(button).toBeVisible();

    // A task opened in place: the bar steps aside, and the button with it.
    await f.tap(tasks(a).filter({ hasText: 'Backlog 2' }).getByTestId('task-title'));
    await expect(a.getByTestId('inline-detail')).toBeVisible();
    await expect(bar).toHaveAttribute('data-away');
    await expect(button).toBeHidden();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('inline-detail')).toHaveCount(0);
    await barBack(a);
    await expect(button).toBeVisible();

    // A new task's card, opened with +: the same.
    await f.tap(a.getByTestId('fab-add'));
    await expect(a.getByTestId('new-task-card')).toBeVisible();
    await expect(bar).toHaveAttribute('data-away');
    await expect(button).toBeHidden();
    await a.keyboard.press('Escape');
    await expect(a.getByTestId('new-task-card')).toHaveCount(0);
    await barBack(a);
    await expect(button).toBeVisible();
    await ctx.close();
  },
);
