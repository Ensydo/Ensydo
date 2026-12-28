// Scratch: switchers, choice cards, small buttons, for the look comparison
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { createHabit, setCheckin } from '@ensydo/kernel';
import {
  openHistory,
  openNavMenu,
  setUp,
  tasks,
  localDay,
  shiftClock,
  touchAgain,
  phoneTool,
} from '../e2e/helpers';
import { atRest, lookOf, sameChance, sameUserIds } from './look';
const OUT = process.env.SCREENSHOTS_DIR!;
const phone = process.env.LOOK_CHECK === 'phone';
let n = 0;
let ids = false;
async function shot(page: Page, name: string, both = false) {
  await atRest(page);
  await page.evaluate(() => {
    for (const a of document.getAnimations())
      if (a.effect?.getComputedTiming().iterations !== Infinity) a.finish();
  });
  for (const theme of both ? ['light', 'dark'] : ['light']) {
    await page.evaluate(
      (t) => document.documentElement.classList.toggle('dark', t === 'dark'),
      theme,
    );
    await atRest(page);
    const f = join(
      OUT,
      `${String(++n).padStart(3, '0')}-${name.replace(/\W+/g, '-').slice(0, 60)}.${theme}.png`,
    );
    mkdirSync(dirname(f), { recursive: true });
    await page.screenshot({ path: f });
    writeFileSync(`${f}.look.gz`, await lookOf(page));
  }
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
}
test('walk15', async ({ browser }) => {
  test.setTimeout(25 * 60_000);
  rmSync(OUT, { recursive: true, force: true });
  const failed: string[] = [];
  const open = async (
    name: string,
    started: object,
    seedIt?: NonNullable<Parameters<typeof setUp>[2]>,
  ) => {
    const ctx = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1400, height: 900 },
      hasTouch: phone,
      isMobile: phone,
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'Europe/Berlin',
    });
    await ctx.addInitScript((st) => {
      if (!sessionStorage.getItem('w')) {
        sessionStorage.setItem('w', '1');
        localStorage.setItem('ensydo:tips', 'false');
        localStorage.setItem('ensydo:started', JSON.stringify(st));
      }
      document.addEventListener('DOMContentLoaded', () => {
        const s = document.createElement('style');
        s.textContent = '*{caret-color:transparent!important}';
        document.head.append(s);
      });
    }, started);
    await shiftClock(ctx);
    await sameChance(ctx);
    if (!ids) sameUserIds();
    ids = true;
    const a = await ctx.newPage();
    await setUp(a, name, seedIt);
    if (phone) await touchAgain(a);
    return { a, ctx };
  };
  const press = (l: Locator) => (phone ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 }));
  const step = async (a: Page, name: string, fn: () => Promise<unknown>) => {
    try {
      const over = new Promise((_, no) => setTimeout(() => no(new Error('over 90 s')), 90_000));
      await Promise.race([fn(), over]);
    } catch (e) {
      failed.push(`${name}: ${(e as Error).message.split('\n').slice(0, 3).join(' ')}`);
      await shot(a, `failed-${name}`);
    }
  };
  const each = async (a: Page, name: string, all: Locator, max = 12) => {
    const count = Math.min(await all.count(), max);
    if (!count) failed.push(`${name}: none`);
    for (let i = 0; i < count; i++)
      await step(a, `${name}-${i}`, async () => {
        const b = all.nth(i);
        if (!(await b.count())) return;
        if (!phone) {
          await b.hover({ timeout: 2000 });
          await shot(a, `${name}-${i}-hover`, i < 3);
        }
        await b.evaluate((e) => (e as HTMLElement).focus({ focusVisible: true } as FocusOptions));
        await shot(a, `${name}-${i}-focus`, i < 3);
      });
  };
  const GUIDED = {
    done: { guide: '2026-10-31T00:00:00.000Z' },
    skipped: {},
    hidden: '2026-10-31T00:00:00.000Z',
  };
  const { a: sam, ctx: samCtx } = await open('walk15sam', GUIDED);
  const samId = ((await (await sam.request.get('/api/me')).json()) as { id: string }).id;
  const { a, ctx } = await open('walk15', GUIDED, async (s) => {
    const home = await s.list('Home', {
      tasks: [
        { title: 'Mop', description: '- [ ] one\n- [x] two' },
        { title: 'Shop' },
        { title: 'Reminded', start: { date: localDay(-1), time: '09:00' }, reminders: [0] },
      ],
    });
    await s.list('Old stuff', { tasks: [{ title: 'Dusty' }] });
    await s.share(home, sam);
    const bath = await createHabit(
      s.engine,
      {
        name: 'Bathroom',
        order: 'a0',
        startDate: localDay(-30),
        kind: 'chore',
        often: { type: 'every', n: 1, unit: 'week', from: 'done' },
        who: { mode: 'turns', members: [samId, s.userId] },
      },
      home.id,
    );
    await setCheckin(s.engine, bath, localDay(-3), { count: 1 });
    await createHabit(
      s.engine,
      { name: 'Smoke', order: 'a1', startDate: localDay(-3), kind: 'quit' } as never,
      null,
    );
    s.open(home.path);
  });
  await expect(tasks(a).filter({ hasText: 'Mop' })).toBeVisible();
  const homeUrl = a.url();
  const esc = async (k = 1) => {
    for (let i = 0; i < k; i++) {
      await a.keyboard.press('Escape');
      await a.waitForTimeout(350);
    }
  };
  const tool = async (id: 'habits' | 'calendar' | 'updates') => {
    if (phone) await phoneTool(a, id);
    else if (id === 'updates') await a.getByTestId('sidebar-updates').click();
    else await a.getByTestId(`tool-${id}`).click();
  };
  const restart = async () => {
    await a.goto(homeUrl);
    await a.waitForTimeout(1200);
    if (phone) await touchAgain(a);
  };
  const settings = async (tab: string) => {
    await a.goto('/today');
    await a.waitForTimeout(1000);
    if (phone) await touchAgain(a);
    if (phone) await phoneTool(a, 'settings');
    else {
      await press(a.getByTestId('sidebar-account'));
      await press(a.getByTestId('open-settings'));
    }
    await press(a.locator(`#settings-tab-${tab}`));
    await a.waitForTimeout(500);
  };
  await expect(tasks(a).filter({ hasText: 'Mop' })).toBeVisible();
  await step(a, 'when', async () => {
    await press(tasks(a).filter({ hasText: 'Mop' }).getByTestId('task-title'));
    const when = a.getByRole('button', { name: 'When', exact: true }).last();
    await each(a, 'when-empty', when);
    await press(when);
    const ed = a.getByTestId('due-editor');
    await expect(ed).toBeVisible();
    await shot(a, 'when-open', true);
    await ed.getByRole('button', { name: /^Start time/ }).click({ timeout: 4000 });
    await a.waitForTimeout(400);
    await shot(a, 'start-time', true);
    await each(a, 'segments', a.locator('[data-testid^=start-timed-]'), 4);
    await press(a.getByTestId('start-timed-timed'));
    await a.waitForTimeout(300);
    await shot(a, 'timed', true);
    await esc();
    await shot(a, 'detail-set', true);
    await each(a, 'when-chip', a.getByRole('button', { name: 'When', exact: true }).last());
  });
  await step(a, 'checklist', async () => {
    await a.goto(homeUrl);
    await a.waitForTimeout(1000);
    if (phone) await touchAgain(a);
    await press(tasks(a).filter({ hasText: 'Shop' }).getByTestId('task-title'));
    await press(a.getByRole('button', { name: /checklist/i }).last());
    await a.waitForTimeout(400);
    await a.keyboard.type('one');
    await a.keyboard.press('Enter');
    await a.keyboard.type('two');
    await a.waitForTimeout(300);
    await press(a.getByTestId('checklist-item').first().getByRole('checkbox'));
    await shot(a, 'checklist', true);
    await each(
      a,
      'check',
      a.getByTestId('checklist-item').locator('textarea, input, [role=checkbox]'),
      4,
    );
  });
  await step(a, 'crash', async () => {
    await restart();
    const crash = (sticky: boolean) =>
      a.evaluate(
        (s) =>
          dispatchEvent(
            new CustomEvent('ensydo:crash-test', {
              detail: { where: 'list', in: 'render', sticky: s },
            }),
          ),
        sticky,
      );
    await crash(false);
    await expect(a.getByTestId('crash-toast')).toBeVisible();
    await shot(a, 'crash', true);
    await each(a, 'crash-b', a.getByTestId('crash-toast').locator('button'), 4);
    await restart();
    await crash(true);
    await expect(a.getByTestId('crash-toast')).toBeVisible();
    await shot(a, 'crash-sticky', true);
    await each(a, 'crash-s', a.getByTestId('crash-toast').locator('button'), 4);
  });
  await step(a, 'share', async () => {
    await restart();
    await press(a.getByRole('main').getByRole('button', { name: 'List menu' }));
    await press(
      phone
        ? a.getByText('Share', { exact: true }).last()
        : a.getByRole('menuitem', { name: /^Share/ }),
    );
    const d = a.getByTestId('share-dialog');
    await expect(d).toBeVisible();
    await a.waitForTimeout(800);
    await shot(a, 'share', true);
    await each(a, 'person', d.getByTestId('member-role'), 4);
    const link = d.getByTestId('share-link-start');
    if (await link.count()) {
      await press(link);
      await a.waitForTimeout(400);
      await shot(a, 'link-options', true);
      await each(a, 'link-create', d.getByTestId('share-link-create'));
    }
    await esc(2);
  });
  await step(a, 'share-suggest', async () => {
    await restart();
    if (phone) await openNavMenu(a, 'places');
    await press(a.getByTestId('list').filter({ hasText: 'Old stuff' }).first());
    await a.waitForTimeout(600);
    await press(a.getByRole('main').getByRole('button', { name: 'List menu' }));
    await press(
      phone
        ? a.getByText('Share', { exact: true }).last()
        : a.getByRole('menuitem', { name: /^Share/ }),
    );
    await a.getByLabel('Email of the person to share with').focus();
    await a.waitForTimeout(800);
    await shot(a, 'suggest', true);
    await esc(2);
  });
  await step(a, 'chore', async () => {
    await restart();
    await tool('habits');
    await a.waitForTimeout(600);
    await shot(a, 'routines', true);
    await a.goto(homeUrl);
    await a.waitForTimeout(1000);
    if (phone) await touchAgain(a);
    await press(a.getByTestId('habit-check').first());
    await expect(a.getByTestId('routine-ask')).toBeVisible();
    await shot(a, 'who', true);
    await each(a, 'who-choice', a.locator('[data-testid^=routine-who-]'));
    await press(a.getByTestId('routine-who-them'));
    await a.waitForTimeout(500);
  });
  await step(a, 'editor', async () => {
    await restart();
    await tool('habits');
    await press(a.getByRole('button', { name: 'New routine' }).first());
    const ed = a.getByTestId('habit-editor');
    await expect(ed.getByTestId('routine-kind')).toBeVisible();
    await shot(a, 'editor', true);
    await each(a, 'kind', ed.locator('[data-testid^=routine-kind-]'), 4);
    await press(ed.getByTestId('routine-kind').getByRole('radio').last());
    await shot(a, 'editor-kind-last', true);
    await esc(2);
  });
  await step(a, 'move', async () => {
    await restart();
    await tool('habits');
    await press(a.getByTestId('habit').filter({ hasText: 'Smoke' }).first());
    await press(a.getByTestId('habit-detail').getByTestId('habit-share'));
    const move = a.getByTestId('habit-move');
    await expect(move).toBeVisible();
    await a.waitForTimeout(400);
    await each(a, 'way', move.locator('[data-testid^=habit-share-way-]'), 3);
    await press(move.getByTestId('habit-share-way-list'));
    await press(move.getByTestId('habit-move-place'));
    await press(a.getByTestId('habit-move-lists').getByRole('menuitem', { name: /Home/ }));
    await a.waitForTimeout(300);
    await shot(a, 'modes', true);
    await each(a, 'mode', move.locator('[data-testid^=habit-mode-]'), 4);
    await press(move.locator('[data-testid^=habit-mode-]').last());
    await shot(a, 'mode-last', true);
    await esc(3);
  });
  await step(a, 'updates', async () => {
    await restart();
    await tool('updates');
    await press(a.getByTestId('updates-tab-reminders'));
    await a.waitForTimeout(500);
    await shot(a, 'reminders', true);
    await each(a, 'all-seen', a.getByTestId('reminders-all-seen'));
  });
  await step(a, 'overdue', async () => {
    await restart();
    await a.goto('/today');
    if (phone) await touchAgain(a);
    await expect(a.getByTestId('reschedule').first()).toBeVisible({ timeout: 5000 });
    await shot(a, 'overdue', true);
    await each(a, 'reschedule', a.getByTestId('reschedule'));
    await press(a.getByTestId('reschedule').first());
    await shot(a, 'reschedule-open', true);
    await esc();
  });
  await step(a, 'account', async () => {
    await a.goto('/today');
    await a.waitForTimeout(1000);
    if (phone) await touchAgain(a);
    if (phone) {
      await openNavMenu(a, 'places');
      await press(
        a
          .getByTestId('nav-menu-places')

          .getByTestId('sidebar-account')
          .first(),
      );
    } else await press(a.getByTestId('sidebar-account'));
    await a.waitForTimeout(400);
    await shot(a, 'account', true);
    await each(a, 'theme', a.getByTestId('account-theme').locator('button'), 3);
    await each(a, 'sync', a.getByTestId('sync-now'), 1);
  });
  for (const tab of ['ai', 'agents', 'about', 'import', 'privacy', 'calendars'])
    await step(a, `settings-${tab}`, async () => {
      await restart();
      await settings(tab);
      await shot(a, `settings-${tab}`, true);
      const also = a.locator('[data-testid^=settings-see-also-]');
      if (await also.count()) await each(a, `also-${tab}`, also, 2);
    });
  await step(a, 'archive', async () => {
    await restart();
    if (phone) return;
    await a.goto('/today');
    await a.getByTestId('list').filter({ hasText: 'Old stuff' }).click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Archive' }).click();
    await openHistory(a, 'Archived lists');
    await expect(a.getByTestId('archive')).toBeVisible({ timeout: 5000 });
    await shot(a, 'archive', true);
    await each(a, 'archived', a.getByTestId('archive').locator('button'), 4);
  });
  // Signed out: the auth screens' buttons
  await step(a, 'auth', async () => {
    const c = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1400, height: 900 },
      hasTouch: phone,
      isMobile: phone,
      reducedMotion: 'reduce',
      locale: 'en-US',
    });
    const p = await c.newPage();
    await p.goto('/login');
    await p.waitForTimeout(1500);
    await shot(p, 'login', true);
    await each(p, 'auth', p.locator('button'), 8);
    await c.close();
  });
  writeFileSync(join(OUT, 'failed.txt'), failed.join('\n'));
  console.log(failed.join('\n'));
  await ctx.close();
  await samCtx.close();
});
