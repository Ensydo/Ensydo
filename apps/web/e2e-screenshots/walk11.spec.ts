// Scratch: the calendar's and attached files' states, for the look comparison
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { setUp, tasks } from '../e2e/helpers';
import { pdf } from '../e2e/pdf-fixture';
import { demo, NOW } from '../e2e-marketing/demo';
import { atRest, lookOf, sameChance, sameUserIds } from './look';
const OUT = process.env.SCREENSHOTS_DIR!;
const phone = process.env.LOOK_CHECK === 'phone';
let n = 0;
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

function wav(seconds: number): Buffer {
  const rate = 8000;
  const n = rate * seconds;
  const out = Buffer.alloc(44 + n * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + n * 2, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    out.writeInt16LE(
      Math.round(Math.sin(i / 5) * 20000 * Math.abs(Math.sin(i / 3000))),
      44 + i * 2,
    );
  return out;
}
const scene = {
  type: 'excalidraw',
  version: 2,
  source: 'ensydo',
  elements: [
    {
      id: 'r1',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 200,
      height: 120,
      angle: 0,
      strokeColor: '#1e1e1e',
      backgroundColor: '#ffc9c9',
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      roundness: null,
      seed: 1,
      version: 1,
      versionNonce: 1,
      isDeleted: false,
      boundElements: null,
      updated: 1,
      link: null,
      locked: false,
      index: 'a0',
    },
  ],
  appState: { viewBackgroundColor: '#ffffff' },
  files: {},
};
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
  'base64',
);
test('walk11', async ({ browser }) => {
  test.setTimeout(25 * 60_000);
  rmSync(OUT, { recursive: true, force: true });
  const ctx = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'Europe/Berlin',
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('ensydo:tips', 'false');
    localStorage.setItem(
      'ensydo:started',
      JSON.stringify({ done: { guide: '2026-10-31T00:00:00.000Z' }, skipped: {}, hidden: null }),
    );
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style');
      s.textContent = '*{caret-color:transparent!important}[data-feedback]{display:none!important}';
      document.head.append(s);
    });
  });
  await ctx.clock.install({ time: NOW });
  await sameChance(ctx);
  sameUserIds();
  const a = await ctx.newPage();
  await setUp(a, 'walk', async (s) => {
    await demo(s, s.engine.personalSpace);
    const at = (d: string) => ({ date: d, time: null });
    s.open(await s.list('Files', { tasks: [{ title: 'Papers' }, { title: 'Memo' }] }));
    await s.tasks(s.inbox, [
      { title: 'Send invoice', deadline: at('2026-11-12') },
      { title: 'Late invoice', deadline: at('2026-11-09') },
    ]);
  });
  const failed: string[] = [];
  const press = (l: import('@playwright/test').Locator) =>
    phone ? l.tap({ timeout: 4000 }) : l.click({ timeout: 4000 });
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      failed.push(`${name}: ${(e as Error).message.split('\n').slice(0, 3).join(' ')}`);
      await shot(a, `failed-${name}`);
    }
  };
  /** Hovers and focuses each, and presses it when `reopen` can bring the place back */
  const each = async (
    name: string,
    all: import('@playwright/test').Locator,
    reopen?: () => Promise<unknown>,
    max = 40,
  ) => {
    const count = Math.min(await all.count(), max);
    for (let i = 0; i < count; i++)
      await step(`${name}-${i}`, async () => {
        const b = all.nth(i);
        if (!(await b.count())) return;
        if (!phone) {
          await b.hover({ timeout: 2000 });
          await shot(a, `${name}-${i}-hover`, i < 4);
        }
        await b.evaluate((e) => (e as HTMLElement).focus({ focusVisible: true } as FocusOptions));
        await shot(a, `${name}-${i}-focus`);
        if (!reopen) return;
        await press(b);
        await a.mouse.move(700, 790);
        await shot(a, `${name}-${i}-pressed`, i % 3 === 0);
        await reopen();
      });
  };

  // Attached files
  await step('files', async () => {
    await press(tasks(a).filter({ hasText: 'Papers' }).getByTestId('task-title'));
    const d = a.getByTestId('task-detail').filter({ visible: true });
    await d.getByTestId('attach-input').setInputFiles([
      { name: 'photo.png', mimeType: 'image/png', buffer: PNG },
      {
        name: 'plan.excalidraw',
        mimeType: 'application/vnd.excalidraw+json',
        buffer: Buffer.from(JSON.stringify(scene)),
      },
      { name: 'contract.pdf', mimeType: 'application/pdf', buffer: pdf(2) },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Paid in cash.\nTwice.\n') },
      {
        name: 'budget.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from('PK'),
      },
      {
        name: 'letter.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: Buffer.from('PK'),
      },
      { name: 'memo.wav', mimeType: 'audio/wav', buffer: wav(3) },
      { name: 'things.zip', mimeType: 'application/zip', buffer: Buffer.from('PK') },
    ]);
    await expect(d.getByTestId('attachment')).toHaveCount(8);
    await a.waitForTimeout(4000);
    await d.getByTestId('attachment').last().scrollIntoViewIfNeeded();
    await a.mouse.move(2, 2);
    await shot(a, 'files', true);
    const all = d.getByTestId('attachment').locator('button:visible, [role=slider]');
    await each('file', all, undefined, 40);
    await step('remove', async () => {
      const b = d.getByTestId('attachment').first().getByRole('button').last();
      if (!phone) await d.getByTestId('attachment').first().hover();
      await press(b);
      await a.waitForTimeout(400);
      await a.mouse.move(2, 2);
      await shot(a, 'removed', true);
    });
    // Pressed: the audio plays (its own picture is never still), the rest open the viewer
    for (const name of [
      'Open photo.png',
      'Open plan.excalidraw',
      'Open notes.txt',
      'Open things.zip',
    ])
      await step(name, async () => {
        const b = d.getByRole('button', { name });
        if (!(await b.count())) return;
        await press(b);
        await a.waitForTimeout(1500);
        await a.mouse.move(2, 2);
        await shot(a, `pressed-${name}`);
        await a.keyboard.press('Escape');
        await a.waitForTimeout(600);
      });
  });
  for (const range of phone ? ['month', '3day', 'schedule'] : ['week', 'day', 'month', 'schedule'])
    await step(`calendar-${range}`, async () => {
      await a.evaluate((r) => {
        localStorage.setItem('ensydo:calendar-range', JSON.stringify(r));
        localStorage.setItem('ensydo:calendar-phone-range', JSON.stringify(r));
      }, range);
      await a.goto('/calendar');
      const page = a.getByTestId('calendar-page');
      await expect(page).toBeVisible();
      await a.waitForTimeout(1200);
      await shot(a, `cal-${range}`, true);
      await each(`bar-${range}`, a.getByTestId('calendar-toolbar').locator('button:visible'));
      await each(
        `deadline-${range}`,
        page.getByTestId('calendar-deadline').filter({ visible: true }),
        undefined,
        3,
      );
      await each(
        `habits-${range}`,
        page.getByTestId('calendar-habits').filter({ visible: true }),
        undefined,
        2,
      );
      if (await page.getByTestId('calendar-habits').filter({ visible: true }).count()) {
        await press(page.getByTestId('calendar-habits').filter({ visible: true }).first());
        await shot(a, `habits-open-${range}`, true);
        await each(`habit-${range}`, a.getByTestId('calendar-habit'), async () => {}, 4);
        await a.keyboard.press('Escape');
        await a.waitForTimeout(300);
      }
      if (range === 'month')
        await each('month-day', page.getByTestId('calendar-month-day'), undefined, 9);
      if (phone && range === 'month') {
        await press(page.getByTestId('calendar-month-day').nth(17));
        await a.waitForTimeout(500);
        await shot(a, 'month-day-pressed', true);
        await a.keyboard.press('Escape');
        await a.waitForTimeout(400);
      }
      // The month's menu
      const menu = phone ? a.getByTestId('calendar-menu') : a.getByTestId('calendar-title');
      if (await menu.locator('visible=true').count()) {
        await press(menu.first());
        await a.waitForTimeout(500);
        await shot(a, `menu-${range}`, true);
        await press(menu.first());
        await a.waitForTimeout(500);
      }
      // What's shown
      const layers = a.getByTestId('calendar-layers-button').filter({ visible: true });
      if (await layers.count()) {
        await press(layers.first());
        await a.waitForTimeout(500);
        await shot(a, `layers-${range}`, true);
        const box = phone
          ? a.getByTestId('calendar-layers-sheet')
          : a.locator('[data-slot=popover-content]');
        await each(`layers-${range}`, box.locator('button:visible'), undefined, 30);
        const fold = box.getByTestId('calendar-layers-group');
        for (let i = 0; i < (await fold.count()); i++) {
          await press(fold.nth(i));
          await shot(a, `layers-fold-${range}-${i}`);
          await press(fold.nth(i));
        }
        await a.keyboard.press('Escape');
        await a.waitForTimeout(500);
      }
      if (!phone && range === 'week') {
        const side = a.getByTestId('calendar-sidebar');
        await each('side', side.locator('button:visible'), undefined, 60);
        const fold = side.getByTestId('calendar-layers-group');
        for (let i = 0; i < (await fold.count()); i++) {
          await press(fold.nth(i));
          await shot(a, `side-fold-${i}`);
          await press(fold.nth(i));
        }
      }
      // Plan
      await press(a.getByTestId('calendar-plan').filter({ visible: true }).first());
      await a.mouse.move(2, 2);
      await a.waitForTimeout(600);
      await shot(a, `plan-${range}`, true);
      if (phone) {
        await each(`planbar-${range}`, a.getByTestId('calendar-planbar').locator('button'));
        await press(a.getByTestId('calendar-plan-open'));
        await a.waitForTimeout(500);
        await shot(a, `plan-sheet-${range}`, true);
        await each(`tray-${range}`, a.getByTestId('tray-task'), undefined, 3);
        if (await a.getByTestId('tray-task').count()) {
          await press(a.getByTestId('tray-task').first());
          await a.waitForTimeout(500);
          await shot(a, `placing-${range}`, true);
          await press(a.getByTestId('calendar-place-cancel'));
          await a.waitForTimeout(400);
        }
        await press(a.getByTestId('calendar-plan-done'));
      } else await press(a.getByTestId('calendar-plan').filter({ visible: true }).first());
      await a.waitForTimeout(400);
    });
  await shot(a, 'end', true);
  writeFileSync(join(OUT, 'failed.txt'), failed.join('\n'));
  console.log(n, 'shots', failed);
});
