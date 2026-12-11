import { expect, type Browser, type Page } from '@playwright/test';
import { test, setUp, tasks, reload, withMotion, holdFab } from './helpers';

// Z7WmLOS6 (chosen design): after the third task added by tapping +, + shows once
// by itself that it can be dragged: it lifts, glides up into the list while the room opens, and
// goes back. Once per device, never again, and nothing is added.

/** A phone with tips on (the demo belongs to them), no tip bubble today (they'd cover +) */
async function phone(browser: Browser, user: string, taps = 0, dragged = false) {
  const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
  await ctx.addInitScript(
    ([taps, dragged]) => {
      localStorage.setItem('ensydo:tips', 'true');
      if (dragged)
        localStorage.setItem(
          'ensydo:tips-seen',
          JSON.stringify({ 'add-drag': '2026-11-01T00:00:00Z' }),
        );
      localStorage.setItem('ensydo:tip-last', String(Date.now()));
      if (taps && localStorage.getItem('ensydo:add-demo') === null)
        localStorage.setItem('ensydo:add-demo', String(taps));
    },
    [taps, dragged] as const,
  );
  const a = await ctx.newPage();
  await a.setViewportSize({ width: 412, height: 915 });
  await setUp(a, `${user}-${Date.now()}`, async (s) => {
    s.open(await s.list('Demo', { tasks: ['One', 'Two', 'Three'].map((title) => ({ title })) }));
  });
  await expect(tasks(a)).toHaveCount(3);
  return { ctx, a };
}

/** + tapped, a title typed, Enter: a task added the tap's way, its sheet closed again */
async function tapAdd(a: Page, title: string) {
  await a.getByTestId('fab-add').tap();
  const sheet = a.getByTestId('new-task-sheet');
  await sheet.getByLabel('Title').fill(title);
  await sheet.getByLabel('Title').press('Enter');
  await expect(sheet).toHaveCount(0);
}

/** Whether the demo shows within `ms`: the room's outline in the list, + moved off its place */
async function demoWithin(a: Page, ms: number) {
  return a.evaluate(
    (ms) =>
      new Promise<{ line: boolean; rise: number }>((done) => {
        const fab = document.querySelector<HTMLElement>('[data-testid=fab-add]')!;
        const home = fab.getBoundingClientRect().top;
        let line = false;
        let rise = 0;
        const t0 = performance.now();
        const look = () => {
          line ||= !!document.querySelector('[data-testid=add-drop-line]');
          rise = Math.max(rise, home - fab.getBoundingClientRect().top);
          if (performance.now() - t0 < ms) requestAnimationFrame(look);
          else done({ line, rise });
        };
        look();
      }),
    ms,
  );
}

test('phone: after the third task added by tapping +, + shows once that it can be dragged, adding nothing', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-add-demo');

  // Two taps: nothing yet.
  await tapAdd(a, 'Tapped 1');
  await tapAdd(a, 'Tapped 2');
  expect((await demoWithin(a, 2500)).line).toBe(false);

  // The third: + lifts, glides up into the list (the room opens there), and goes back.
  await tapAdd(a, 'Tapped 3');
  const shown = await demoWithin(a, 4000);
  expect(shown.line).toBe(true);
  expect(shown.rise).toBeGreaterThan(100);
  await expect(a.getByTestId('add-drop-line')).toHaveCount(0);
  await expect(a.getByTestId('add-drop-cancel')).toHaveCount(0);
  // Nothing added by it, no card opened.
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(6);
  // + back at its place, at rest
  await expect
    .poll(() => a.getByTestId('fab-add').evaluate((e) => getComputedStyle(e).translate))
    .toMatch(/^(none|0px)$/);

  // Never again: not on the next taps, not after a reload.
  await tapAdd(a, 'Tapped 4');
  expect((await demoWithin(a, 2500)).line).toBe(false);
  await reload(a);
  await expect(tasks(a)).toHaveCount(7);
  await tapAdd(a, 'Tapped 5');
  expect((await demoWithin(a, 2500)).line).toBe(false);
  await expect(tasks(a)).toHaveCount(8);
  await ctx.close();
});

test('phone: a touch while the demo plays stops it, and nothing is added', async ({ browser }) => {
  // Two taps already counted on this device: the next one is the third.
  const { ctx, a } = await phone(browser, 'e2e-add-demo-stop', 2);
  await tapAdd(a, 'Tapped 3');
  const demo = a.locator('[data-add-demo]');
  // The room opens as + glides up: a touch on the list's empty part then ends it at once (at
  // the right, away from where + glides: a touch on + is a press of it).
  await expect(a.getByTestId('add-drop-line')).toBeVisible({ timeout: 4000 });
  await a.touchscreen.tap(380, 480);
  await expect(demo).toHaveCount(0, { timeout: 500 });
  await expect(a.getByTestId('add-drop-line')).toHaveCount(0);
  // Nothing added then, nor a moment later.
  await a.waitForTimeout(1500);
  await expect(a.getByTestId('new-task-sheet')).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(4);
  await ctx.close();
});

test('phone: no demo for someone who has dragged + into a list already', async ({ browser }) => {
  const { ctx, a } = await phone(browser, 'e2e-add-demo-known', 2, true);
  await tapAdd(a, 'Tapped 3');
  expect((await demoWithin(a, 2500)).line).toBe(false);
  await ctx.close();
});

test('phone, a fresh start: the demo plays after the third task added in place (jXzXN1xa)', async ({
  browser,
}) => {
  // As a new phone is: tips on, Get started showing, new tasks written in place (the card in the
  // list, not the sheet). The demo never played there (chosen design).
  const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => {
    if (sessionStorage.getItem('e2e-fresh')) return;
    sessionStorage.setItem('e2e-fresh', '1');
    for (const key of ['ensydo:phone-details', 'ensydo:tips']) localStorage.removeItem(key);
    // Get started showing; the guide's minute over (guide.spec has it).
    localStorage.setItem(
      'ensydo:started',
      JSON.stringify({ done: { guide: '2026-10-31T00:00:00.000Z' }, skipped: {}, hidden: null }),
    );
  });
  const a = await ctx.newPage();
  await a.setViewportSize({ width: 412, height: 915 });
  await setUp(a, `e2e-add-demo-fresh-${Date.now()}`);
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  const card = a.getByTestId('new-task-card');
  for (const title of ['Fresh 1', 'Fresh 2', 'Fresh 3']) {
    await a.getByTestId('fab-add').tap();
    await card.getByLabel('Title').fill(title);
    await card.getByLabel('Title').press('Enter');
    await expect(tasks(a).filter({ hasText: title })).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
  }
  const shown = await demoWithin(a, 5000);
  expect(shown.line, 'the room opened in the list').toBe(true);
  expect(shown.rise).toBeGreaterThan(100);
  await expect.poll(() => a.evaluate(() => localStorage.getItem('ensydo:add-demo'))).toBe('done');
  await expect(tasks(a)).toHaveCount(3);
  await ctx.close();
});

test('phone: + held says it can be dragged too, until it has been (jXzXN1xa)', async ({
  browser,
}) => {
  // A line at the top of the hold menu (FFDjCKKn), no bubble.
  const fresh = await phone(browser, 'e2e-add-hint');
  // (Its menu's code loaded: before that a hold opens the old sheet.)
  await expect(fresh.a.getByTestId('fab-add')).toHaveAttribute('aria-haspopup', 'menu');
  await holdFab(fresh.a, 900);
  const menu = fresh.a.getByTestId('hold-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('add-drag-hint')).toHaveText('Or drag + into the list');
  await fresh.ctx.close();

  // Someone who has dragged + into a list: no line.
  const known = await phone(browser, 'e2e-add-hint-known', 0, true);
  await expect(known.a.getByTestId('fab-add')).toHaveAttribute('aria-haspopup', 'menu');
  await holdFab(known.a, 900);
  await expect(known.a.getByTestId('hold-menu')).toBeVisible();
  await expect(known.a.getByTestId('add-drag-hint')).toHaveCount(0);
  await known.ctx.close();
});

test('phone: the demo due while a dialog is open waits, and plays once it has closed (jXzXN1xa)', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'e2e-add-demo-dialog', 2);
  // Something open over the list that isn't one of the bar's own sheets (they hold the demo off
  // by themselves): a stand-in that takes no touches.
  await a.evaluate(() => {
    const d = document.createElement('div');
    d.setAttribute('role', 'dialog');
    d.id = 'e2e-dialog';
    d.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none';
    document.body.append(d);
  });
  await tapAdd(a, 'Tapped 3');
  expect((await demoWithin(a, 2000)).line).toBe(false);
  await a.evaluate(() => document.getElementById('e2e-dialog')!.remove());
  expect((await demoWithin(a, 4000)).line).toBe(true);
  await expect(tasks(a)).toHaveCount(4);
  await ctx.close();
});
