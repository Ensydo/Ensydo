import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import {
  anotherDevice,
  localDay,
  NOT_WARM,
  saved,
  settled,
  setUp,
  tasks,
  test,
  toast,
  touchAgain,
} from './helpers';

/**
 * The guide for someone new (X6hx668Y, FxBME9om): a new account's empty Inbox
 * teaches adding with examples and points at Save, then one bubble per beat on their own task (open,
 * its date button, its ⋯, finish), then Routines and Calendar (on phones in the bar or Browse), and Get
 * started takes over after it. Skip ends it for good. An account
 * that already has tasks never sees it.
 */

const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/** The guide and Get started on (helpers.ts ends and hides them for every other test), once */
const fresh = (ctx: BrowserContext) =>
  ctx.addInitScript(() => {
    if (sessionStorage.getItem('e2e-started')) return;
    sessionStorage.setItem('e2e-started', '1');
    localStorage.setItem('ensydo:started', JSON.stringify({ done: {}, skipped: {}, hidden: null }));
  });

const bubble = (page: Page) => page.getByTestId('guide');

/**
 * Every bubble that shows from now on, by its `data-guide` (a frame's flash too: a recording
 * showed "Tick the circle" over the ⋯ menu as it opened).
 */
const watchBubbles = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { guideSeen: string[]; guideWatch?: MutationObserver };
    w.guideSeen = [];
    w.guideWatch?.disconnect();
    const note = () => {
      const key = document.querySelector('[data-testid=guide]')?.getAttribute('data-guide');
      if (key && w.guideSeen.at(-1) !== key) w.guideSeen.push(key);
    };
    w.guideWatch = new MutationObserver(note);
    w.guideWatch.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-guide'],
    });
  });
const bubblesSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { guideSeen: string[] }).guideSeen);

/** `inner` lies inside `outer` (the dim's hole around what the bubble points at) */
const around = async (outer: Locator, inner: Locator) => {
  const [o, i] = [await outer.boundingBox(), await inner.boundingBox()];
  expect(o && i).toBeTruthy();
  expect(o!.x).toBeLessThanOrEqual(i!.x);
  expect(o!.y).toBeLessThanOrEqual(i!.y);
  expect(o!.x + o!.width).toBeGreaterThanOrEqual(i!.x + i!.width);
  expect(o!.y + o!.height).toBeGreaterThanOrEqual(i!.y + i!.height);
};

// @feature:onboarding.guide @feature:onboarding.get-started
test('desktop: their own task without a date is walked from Save to done, with a reload at its date button, then Routines, Calendar and Get started', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await fresh(ctx);
  const a = await ctx.newPage();
  await setUp(a, `e2e-guide-${stamp()}`);

  // Beat 1: the empty Inbox with its examples, and the bubble at the sidebar's add; no checklist.
  const empty = a.getByTestId('empty-guide');
  await expect(empty).toContainText('Add your first task');
  await expect(bubble(a)).toHaveAttribute('data-guide', 'add');
  await expect(bubble(a)).toContainText("Welcome! What's on your mind?");
  await expect(a.getByTestId('start-card')).toHaveCount(0);
  // The first bubble dims the screen too, all but the add button (2026-12-01).
  const spot = a.getByTestId('guide-spot');
  await expect(() => around(spot, a.getByTestId('sidebar-add'))).toPass();

  // Their own words, no date: the line under the examples says it stays in the Inbox.
  await empty.getByTestId('empty-new-task').click();
  const title = a.getByTestId('new-task-card').getByLabel('Title');
  await title.fill('Pay rent');
  const hint = a.getByTestId('guide-hint');
  await expect(hint).toHaveAttribute('data-typed', 'undated');
  await expect(hint).toContainText('stays here in the Inbox');
  await expect(a.getByTestId('guide-try')).toHaveCount(3);
  // A pause in typing: the bubble points at Save (not while typing: it would cover the title).
  await expect(bubble(a)).toHaveAttribute('data-guide', 'add-save');
  await expect(bubble(a)).toContainText('Click Save, or press Enter.');
  await title.press('Enter');
  const row = tasks(a).filter({ hasText: 'Pay rent' });
  await expect(row).toBeVisible();

  // 2: open it. Get started waits until the guide is over.
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await expect(a.getByTestId('start-card')).toHaveCount(0);
  // The whole row is lit, not only its title (2026-12-01).
  await expect(() => around(spot, row)).toPass();
  await row.getByTestId('task-title').click();

  // 3: its date button (no date yet, so no When chip), the screen dimmed around it.
  await expect(bubble(a)).toHaveAttribute('data-guide', 'when');
  await expect(bubble(a)).toContainText('Set a date here');
  const calendar = a.getByTestId('detail-panel').getByRole('button', { name: 'When' });
  await expect(spot).toBeVisible();
  // (The panel may still be sliding in: the hole follows it.)
  await expect(() => around(spot, calendar)).toPass();
  // The first touch lifts the dim (here on the bubble's own text); the bubble stays.
  await bubble(a).locator('p').click();
  await expect(spot).toHaveCount(0);
  await expect(bubble(a)).toHaveAttribute('data-guide', 'when');

  // A reload at When: the task opens again with it, at the same beat.
  await saved(a);
  await a.reload();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'when');
  await expect(bubble(a).getByTestId('guide-count')).toHaveText('3 of 7');
  // A click on the date button it points at answers it: its picker opens instead (round 6).
  await calendar.click();
  await expect(bubble(a)).toHaveCount(0);
  await a.keyboard.press('Escape');

  // 4: the ⋯ it names is what it points at; opening it answers the beat.
  await expect(bubble(a)).toHaveAttribute('data-guide', 'more');
  await expect(bubble(a)).toContainText('More is in here');
  const more = a.getByTestId('detail-panel').getByTestId('detail-more');
  await expect(() => around(spot, more)).toPass();
  await more.click();
  await expect(a.getByTestId('more-menu')).toBeVisible();
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');

  // 5: ticking it off goes on to Routines and Calendar, at the sidebar's switch.
  await expect(bubble(a)).toHaveAttribute('data-guide', 'finish');
  await row.getByRole('checkbox').click();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'routines');
  await expect(() => around(spot, a.getByTestId('tool-habits'))).toPass();
  await bubble(a).getByTestId('guide-go').click();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'calendar');
  await expect(() => around(spot, a.getByTestId('tool-calendar'))).toPass();
  await bubble(a).getByTestId('guide-go').click();

  // Over; its note stays long enough to read (round 8: 2.5 s was gone too quickly), and Get
  // started follows with the tour.
  await expect(bubble(a)).toHaveCount(0);
  const end = toast(a, "That's the basics.");
  await expect(end).toBeVisible();
  await a.waitForTimeout(5000);
  await expect(end).toBeVisible();
  const card = a.getByTestId('start-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('start-step')).toHaveAttribute('data-step', 'showcase');

  // Over for good: a reload doesn't bring it back.
  await a.reload();
  await expect(a.getByTestId('start-card')).toBeVisible();
  await expect(bubble(a)).toHaveCount(0);
  await ctx.close();
});

// @feature:onboarding.guide
test('desktop: a date word is added with the card staying open; their task trashed and back with Undo, the guide goes on with it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await fresh(ctx);
  const a = await ctx.newPage();
  await setUp(a, `e2e-guide-trash-${stamp()}`);

  await a.getByTestId('empty-new-task').click();
  const card = a.getByTestId('new-task-card');
  const title = card.getByLabel('Title');
  await title.fill('Pay rent');
  // A press beside the card (the date word under the examples) would close it elsewhere.
  await a.getByTestId('guide-try').filter({ hasText: 'fri 5pm' }).click();
  await expect(title).toHaveValue('Pay rent fri 5pm');
  await expect(card).toBeVisible();
  await expect(a.getByTestId('guide-hint')).toHaveAttribute('data-typed', 'dated');
  await title.press('Enter');
  const row = tasks(a).filter({ hasText: 'Pay rent' });
  await expect(row).toBeVisible();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');

  // Trashed: back to adding one. Undo: on with the same task, from opening it.
  await a.keyboard.press('Escape');
  await row.click({ button: 'right' });
  await a.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
  await expect(a.getByTestId('empty-guide')).toBeVisible();
  await saved(a);
  await toast(a, 'Task moved to the trash').getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeVisible();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await ctx.close();
});

// @feature:onboarding.guide
test('desktop: their task out of sight (another view): the bubble points at its list in the sidebar, which goes back to it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await fresh(ctx);
  const a = await ctx.newPage();
  await setUp(a, `e2e-guide-lost-${stamp()}`);
  await a.getByTestId('guide-example').filter({ hasText: 'Buy milk' }).click();
  await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');

  // Upcoming doesn't have an undated task: the bubble points at where it is, the Inbox.
  await a.getByTestId('view').filter({ hasText: 'Upcoming' }).click();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open-where');
  await expect(bubble(a)).toContainText('Your task is in Inbox. Click here to see it.');
  const inbox = a.locator('[data-testid=list][data-inbox]');
  await expect(() => around(a.getByTestId('guide-spot'), inbox)).toPass();
  await inbox.click();
  await expect(tasks(a).filter({ hasText: 'Buy milk' })).toBeVisible();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await ctx.close();
});

// @feature:onboarding.guide
test('phone: with the keyboard up the hint answers what is typed and a date word is added without losing the keyboard; Skip can be undone', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  await fresh(ctx);
  const a = await ctx.newPage();
  await setUp(a, `e2e-guide-phone-${stamp()}`);

  // Beat 1's bubble at + stays (round 6 showed it until the empty Inbox was drawn, then it went),
  // and comes back when the new task is closed without saving it.
  // The first words welcome them (round 8); back at + later, only where.
  const atAdd = async (text: string) => {
    await expect(bubble(a)).toHaveAttribute('data-guide', 'add');
    await expect(bubble(a)).toContainText(text);
  };
  await atAdd("Welcome! What's on your mind? Write it down here.");
  await a.waitForTimeout(1500);
  await atAdd('Welcome!');
  await a.getByTestId('fab-add').tap();
  await expect(a.locator(`[data-testid=new-task-sheet]${NOT_WARM}`)).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.locator(`[data-testid=new-task-sheet]${NOT_WARM}`)).toHaveCount(0);
  await atAdd("Write down what's on your mind here.");

  await a.getByTestId('fab-add').tap();
  const title = a.locator(`[data-testid=new-task-sheet]${NOT_WARM} textarea[data-detail-title]`);
  await expect(title).toBeFocused();
  // The keyboard takes the lower half (app.html resizes the page for it).
  await a.setViewportSize({ width: 390, height: 430 });
  await title.pressSequentially('Call mum');
  // The sheet covers the line under the examples, so the bubble at the title says it, with the
  // date words, in what can be seen (never under the keyboard).
  await expect(bubble(a)).toHaveAttribute('data-guide', 'add-typing');
  await expect(bubble(a)).toContainText('stays here in the Inbox');
  await expect(bubble(a)).toBeVisible();
  await expect(async () => {
    const box = (await bubble(a).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(430);
  }).toPass();

  // A date word added: in the title, the keyboard (the focus) still there.
  await bubble(a).getByTestId('guide-try').filter({ hasText: 'tomorrow' }).tap();
  await expect(title).toHaveValue('Call mum tomorrow');
  await expect(title).toBeFocused();
  await expect(bubble(a)).toContainText('It has a date');
  await a.setViewportSize({ width: 390, height: 800 });
  await title.press('Enter');
  const row = tasks(a).filter({ hasText: 'Call mum' });
  await expect(row).toBeVisible();

  // Skip, then Undo: back at the same beat. Skip again: over, Get started takes over.
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await bubble(a).getByTestId('guide-quiet').tap();
  await expect(bubble(a)).toHaveCount(0);
  const skipped = toast(a, 'Guide skipped');
  await skipped.getByRole('button', { name: 'Undo' }).tap();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await bubble(a).getByTestId('guide-quiet').tap();
  await expect(bubble(a)).toHaveCount(0);
  await expect(a.getByTestId('start-card')).toBeVisible();
  await ctx.close();
});

// @feature:onboarding.guide
test('phone: ⋯ shows nothing over its menu; after the tick Routines in the bar, then Browse, which they open, and Calendar in it; a tap on Calendar ends it', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 800 },
    hasTouch: true,
    isMobile: true,
  });
  await fresh(ctx);
  const a = await ctx.newPage();
  // Tasks open in place, as on the phone in round 8's recording.
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `e2e-guide-browse-${stamp()}`);

  // An example: the bubble points at how to save it.
  await a.getByTestId('guide-example').filter({ hasText: 'Buy milk' }).tap();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'add-save');
  await a
    .locator('[data-testid=detail-save], [data-testid=draft-send]')
    .filter({ visible: true })
    .first()
    .tap();
  const row = tasks(a).filter({ hasText: 'Buy milk' });
  await expect(row).toBeVisible();

  // Opened: its date button, then the ⋯ it names, each pointed at in the phone's sheet.
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  // A touch on the row that turns into nothing (a scroll begun there): the bubble comes back.
  const cdp = await ctx.newCDPSession(a);
  const r = (await row.boundingBox())!;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }],
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await a.waitForTimeout(2000);
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await row.getByTestId('task-title').tap();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'when');
  await bubble(a).getByTestId('guide-go').tap();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'more');
  const spot = a.getByTestId('guide-spot');
  await expect(() =>
    around(spot, a.locator(`[data-testid=detail-more]`).filter({ visible: true }).first()),
  ).toPass();
  // A tap on ⋯ itself answers it: nothing shows while its menu opens and is open (round 8's
  // video: "Tick the circle" over the menu), Finish only once it's closed.
  // (A finger rests a moment before the menu opens on its release: that's when it showed.)
  const box = (await a
    .locator(`[data-testid=detail-more]`)
    .filter({ visible: true })
    .first()
    .boundingBox())!;
  const touch = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  await watchBubbles(a);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch });
  await a.waitForTimeout(250);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(a.getByRole('dialog').filter({ hasText: 'Delete task' })).toBeVisible();
  await a.waitForTimeout(1000);
  // (The ⋯ bubble itself, fading out, aside.)
  expect((await bubblesSeen(a)).filter((k) => k !== 'more')).toEqual([]);
  await a.keyboard.press('Escape');
  await expect(a.getByRole('dialog').filter({ hasText: 'Delete task' })).toHaveCount(0);

  // Ticked off: Browse is taught, not opened for them (round 8), once the tick has played.
  await a.keyboard.press('Escape');
  await expect(bubble(a)).toHaveAttribute('data-guide', 'finish');
  await watchBubbles(a);
  await row.getByRole('checkbox').tap();
  // It doesn't wait for the tick's Done note to go (2026-12-01): it comes beside it,
  // and the note with its Undo stays over the dim.
  const note = a.getByTestId('undo-dock').filter({ visible: true });
  await expect(note).toBeVisible();
  // Routines is in the bar (its slot by default): the bubble points at its button there.
  await expect(bubble(a)).toHaveAttribute('data-guide', 'routines');
  await expect(note).toBeVisible();
  await expect(async () => {
    const [b, n] = [(await bubble(a).boundingBox())!, (await note.boundingBox())!];
    const apart =
      b.x >= n.x + n.width ||
      n.x >= b.x + b.width ||
      b.y >= n.y + n.height ||
      n.y >= b.y + b.height;
    expect(apart).toBe(true);
  }).toPass();
  // (Over the dim: stacked above it. elementFromPoint can't tell, the dim takes no pointer.)
  const z = (l: Locator) => l.evaluate((el) => Number(getComputedStyle(el).zIndex));
  expect(await z(note)).toBeGreaterThan(await z(spot));
  await expect(bubble(a)).toContainText('Try Routines');
  expect((await bubblesSeen(a)).filter((k) => k !== 'finish')).toEqual(['routines']);
  await expect(() => around(spot, a.locator('[data-nav-button][data-value=habits]'))).toPass();
  // A reload there: at Routines again.
  await saved(a);
  await a.reload();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'routines');
  // Got it: Calendar, in Browse (its row): first Browse itself, which they open.
  await bubble(a).getByTestId('guide-go').tap();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'calendar-closed');
  await expect(bubble(a)).toContainText('all in Browse. Tap it to have a look.');
  const browse = a.getByTestId('nav-menu-places');
  await expect(browse).toBeHidden();
  await expect(() => around(spot, a.getByTestId('fab-places'))).toPass();
  await a.getByTestId('fab-places').tap();
  await expect(browse).toBeVisible();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'calendar');
  await expect(() => around(spot, browse.getByTestId('tool-calendar'))).toPass();
  await browse.getByTestId('tool-calendar').tap();
  await expect(bubble(a)).toHaveCount(0);
  await expect(browse).toBeHidden();
  await expect.poll(() => a.evaluate(() => localStorage.getItem('ensydo:guide-beat'))).toBeNull();
  // Calendar has no Get started: the end note says where it is, stays to be read, and takes
  // them there (2026-12-01).
  const end = toast(a, 'Get started, in your Inbox, has the rest.');
  await expect(end).toBeVisible();
  // (Past an Undo's 6 s: it has the time to read it.)
  await a.waitForTimeout(7000);
  await expect(end).toBeVisible();
  await a.getByTestId('feedback-action').filter({ hasText: 'Open' }).tap();
  await expect(a.getByTestId('start-card')).toBeVisible();
  await ctx.close();
});

// @feature:onboarding.guide
test('phone: a task dated tomorrow, added from Today, leaves the view: the bubble points at the Inbox at once, and on from there', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    isMobile: true,
  });
  await fresh(ctx);
  const a = await ctx.newPage();
  await setUp(a, `e2e-guide-dated-${stamp()}`);
  await expect(bubble(a)).toHaveAttribute('data-guide', 'add');
  // The first bubble dims all but + (2026-12-01).
  await expect(() => around(a.getByTestId('guide-spot'), a.getByTestId('fab-add'))).toPass();

  const today = a.getByTestId('fab-slot-1');
  await expect(today).toHaveAttribute('aria-label', 'Today');
  await today.tap();
  await expect(today).toHaveAttribute('aria-current', 'page');
  await a.getByTestId('fab-add').tap();
  await a.keyboard.type('Call mum tomorrow');
  await a
    .locator('[data-testid=detail-save], [data-testid=draft-send]')
    .filter({ visible: true })
    .first()
    .tap();
  // Not in Today: pointed at the Inbox in the bar right away (round 8 said nothing for 6 s,
  // then floated a bubble pointing nowhere: open-lost).
  await watchBubbles(a);
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open-where');
  expect(await bubblesSeen(a)).not.toContain('open-lost');
  await expect(bubble(a)).toContainText('Your task is in Inbox. Tap here to see it.');
  const inbox = a.locator('[data-nav-button^=slot-][data-inbox]');
  await expect(() => around(a.getByTestId('guide-spot'), inbox)).toPass();
  await inbox.tap();
  const row = tasks(a).filter({ hasText: 'Call mum' });
  await expect(row).toBeVisible();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await row.getByTestId('task-title').tap();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'when');
  await ctx.close();
});

// @feature:onboarding.guide
test("phone: their task in a list of their own that is a bar place, out of sight: the bubble points at that list's place", async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    isMobile: true,
  });
  await fresh(ctx);
  const a = await ctx.newPage();
  let work = '';
  await setUp(a, `e2e-guide-place-${stamp()}`, async (s) => {
    work = (await s.list('Work')).id;
  });
  // Work in the bar's first place, Today in the second.
  await a.evaluate(
    (id) => localStorage.setItem('ensydo:bar-slots', JSON.stringify([id, 'today'])),
    work,
  );
  await touchAgain(a);
  const place = a.getByTestId('fab-slot-0');
  await expect(place).toHaveAttribute('aria-label', 'Work');
  await place.tap();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Work');
  await a.getByTestId('fab-add').tap();
  await a.keyboard.type('Water the plants');
  await a
    .locator('[data-testid=detail-save], [data-testid=draft-send]')
    .filter({ visible: true })
    .first()
    .tap();
  const row = tasks(a).filter({ hasText: 'Water the plants' });
  await expect(row).toBeVisible();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');

  // Today hasn't got it: the bubble points at Work's own place in the bar (before, only the
  // centred "Your task is in Work" with Show it, after 1.2 s).
  await a.getByTestId('fab-slot-1').tap();
  await expect(a.getByTestId('fab-slot-1')).toHaveAttribute('aria-current', 'page');
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open-where');
  await expect(bubble(a)).toContainText('Your task is in Work. Tap here to see it.');
  await expect(() => around(a.getByTestId('guide-spot'), place)).toPass();
  await place.tap();
  await expect(row).toBeVisible();
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await ctx.close();
});

// @feature:onboarding.guide
test('a second device: its guide stops when the first task comes from the other; an account with tasks never sees it', async ({
  browser,
}) => {
  const user = `e2e-guide-two-${stamp()}`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await fresh(ctx);
  const a = await ctx.newPage();
  await setUp(a, user);
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await fresh(ctx2);
  const b = await ctx2.newPage();
  await anotherDevice(b, user);
  await expect(b.getByTestId('empty-guide')).toBeVisible();

  // The first task is added on A: B's guide steps back without a word (A's runs on).
  await a.getByTestId('guide-example').first().click();
  await a.getByTestId('new-task-card').getByLabel('Title').press('Enter');
  await expect(bubble(a)).toHaveAttribute('data-guide', 'open');
  await expect(tasks(b).filter({ hasText: 'Call Anna' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => b.evaluate(() => localStorage.getItem('ensydo:guide-beat'))).toBeNull();
  await expect(bubble(b)).toHaveCount(0);
  await ctx.close();
  await ctx2.close();

  // Someone with tasks already (another device, an import): no guide.
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await fresh(ctx3);
  const c = await ctx3.newPage();
  await setUp(c, `e2e-guide-has-${stamp()}`, async (s) => {
    await s.tasks(s.inbox, ['Pack for Amsterdam']);
  });
  await expect(tasks(c).filter({ hasText: 'Pack for Amsterdam' })).toBeVisible();
  await expect(c.getByTestId('empty-guide')).toHaveCount(0);
  await expect(bubble(c)).toHaveCount(0);
  await ctx3.close();
});

// @feature:onboarding.guide
test('week 1: a daily task is offered as a routine; made one, Undo brings the task back', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => {
    // Offers come only with tips on (helpers.ts turns them off).
    localStorage.setItem('ensydo:tips', 'true');
    // The guide is over; offers without waiting for the next day (the onboarding lab's switch).
    sessionStorage.setItem('ensydo:guide-offers-now', '1');
    if (sessionStorage.getItem('e2e-started')) return;
    sessionStorage.setItem('e2e-started', '1');
    const at = new Date().toISOString();
    localStorage.setItem(
      'ensydo:started',
      JSON.stringify({ done: { task: at, guide: at }, skipped: {}, hidden: at }),
    );
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-guide-routine-${stamp()}`, async (s) => {
    await s.tasks(s.inbox, [
      {
        title: 'Stretch',
        start: { date: localDay(0), time: null },
        repeat: { freq: 'daily' as const, interval: 1 },
      },
    ]);
  });
  const row = tasks(a).filter({ hasText: 'Stretch' });
  await expect(row).toBeVisible();
  // It comes once the screen is calm, at that task.
  await expect(bubble(a)).toHaveAttribute('data-guide', 'offer-routine', { timeout: 30_000 });
  await bubble(a).getByTestId('guide-go').click();
  await expect(row).toHaveCount(0);
  const done = toast(a, 'Now a routine, in Routines');
  await expect(done).toBeVisible();
  await a.getByTestId('tool-habits').click();
  await expect(a.getByText('Stretch', { exact: true }).first()).toBeVisible();

  // Undo: the routine goes, the task is back.
  await a.getByTestId('tool-tasks').click();
  await done.getByRole('button', { name: 'Undo' }).click();
  await expect(tasks(a).filter({ hasText: 'Stretch' })).toBeVisible();
  await a.getByTestId('tool-habits').click();
  await expect(a.getByText('Stretch', { exact: true })).toHaveCount(0);
  await ctx.close();
});

// @feature:onboarding.guide
test('week 1 (desktop): a busy Inbox and no list of their own: the Lists offer points at the foot’s New (UgFUVoOw)', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => {
    localStorage.setItem('ensydo:tips', 'true');
    sessionStorage.setItem('ensydo:guide-offers-now', '1');
    if (sessionStorage.getItem('e2e-started')) return;
    sessionStorage.setItem('e2e-started', '1');
    const at = new Date().toISOString();
    localStorage.setItem(
      'ensydo:started',
      JSON.stringify({ done: { task: at, guide: at }, skipped: {}, hidden: at }),
    );
  });
  const a = await ctx.newPage();
  await setUp(a, `e2e-guide-lists-${stamp()}`, async (s) => {
    await s.tasks(
      s.inbox,
      Array.from({ length: 10 }, (_, i) => ({ title: `Errand ${i + 1}` })),
    );
  });
  await expect(tasks(a)).toHaveCount(10);
  await expect(bubble(a)).toHaveAttribute('data-guide', 'offer-lists', { timeout: 30_000 });
  await settled(a);
  // Above New, its arrow over it (it pointed at a row without New, brA9mCfX → UgFUVoOw).
  const newButton = a.getByTestId('sidebar-foot-new');
  await expect(newButton).toBeVisible();
  const [b, n] = [await bubble(a).boundingBox(), await newButton.boundingBox()];
  expect(b && n).toBeTruthy();
  expect(b!.y + b!.height).toBeLessThanOrEqual(n!.y + 1);
  expect(b!.x).toBeLessThanOrEqual(n!.x + n!.width / 2);
  expect(b!.x + b!.width).toBeGreaterThanOrEqual(n!.x + n!.width / 2);
  await bubble(a).getByRole('button', { name: 'Got it' }).click();
  await expect(bubble(a)).toHaveCount(0);
  // New makes the list the bubble talks about.
  await newButton.click();
  await a.getByRole('menu').getByTestId('new-list').click();
  await expect(a.getByRole('dialog', { name: 'New list' })).toBeVisible();
  await ctx.close();
});
