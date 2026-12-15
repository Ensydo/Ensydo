import { expect, type Page } from '@playwright/test';
import {
  test,
  frames,
  openSettings,
  settingsTab,
  settled,
  setUp,
  tasks,
  withMotion,
} from './helpers';

/**
 * What moved while `run` ran: every animation and transition that played meanwhile, by what it
 * changes, leaving out fades and spinners (reduced motion keeps those).
 */
async function moving(page: Page, run: () => Promise<unknown>) {
  await page.evaluate(() => {
    const seen = new Set<Animation>();
    const w = window as unknown as { __moving: Set<Animation>; __stopMoving: () => void };
    w.__moving = seen;
    let on = true;
    const frame = () => {
      for (const a of document.getAnimations()) if (a.playState === 'running') seen.add(a);
      if (on) requestAnimationFrame(frame);
    };
    frame();
    w.__stopMoving = () => (on = false);
  });
  await run();
  await page.waitForTimeout(600);
  return page.evaluate(() => {
    const w = window as unknown as { __moving: Set<Animation>; __stopMoving: () => void };
    w.__stopMoving();
    const out: string[] = [];
    for (const a of w.__moving) {
      // Spinners say something is going on (syncing); reduced motion keeps them too.
      if (a.effect?.getTiming().iterations === Infinity) continue;
      const props =
        a instanceof CSSTransition
          ? [a.transitionProperty]
          : ((a.effect as KeyframeEffect | null)
              ?.getKeyframes()
              .flatMap((k) => Object.keys(k))
              .filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)) ??
            []);
      // (Visibility goes with a fade: shown or hidden at its end, nothing moves.)
      const moves = [...new Set(props)].filter((p) => p !== 'opacity' && p !== 'visibility');
      if (!moves.length) continue;
      const el = (a.effect as KeyframeEffect | null)?.target;
      // The tooltip of what focus went back to (a closed dialog's trigger) only fades here
      // (layout.css zeroes the kit's slide): it isn't the card.
      if (el?.getAttribute('data-testid') === 'tip') continue;
      const name = a instanceof CSSAnimation ? a.animationName : a.id || a.constructor.name;
      out.push(`${name} on ${el?.getAttribute('data-testid') ?? el?.tagName}: ${moves}`);
    }
    return out;
  });
}

// @feature:settings.animations
test('Appearance › Animations off: like reduced motion, per device; the card opens and closes without moving', async ({
  browser,
}) => {
  // With motion asked for by the system: the setting alone turns it off.
  const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await setUp(a, `e2e-animations-${Date.now()}`, (s) => s.tasks(s.inbox, ['Second', 'First']));
  const html = a.locator('html');
  const card = a.getByTestId('inline-detail');
  const first = tasks(a).filter({ hasText: 'First' }).getByTestId('task-title');
  await expect(html).toHaveAttribute('data-motion', 'full');

  // The system's choice by default.
  await openSettings(a);
  await settingsTab(a, 'Appearance');
  const select = a.getByLabel('Animations', { exact: true });
  await expect(select).toContainText('Automatic (On)');
  await select.click();
  await a.getByRole('option', { name: 'Off', exact: true }).click();
  await expect(html).toHaveAttribute('data-motion', 'reduced');
  await a.keyboard.press('Escape');
  await settled(a);

  // Opening and closing a task: nothing slides or grows (fades are fine), the card is just there.
  const open = await moving(a, async () => {
    const shown = await frames(a, '[data-testid=inline-detail]', () => first.click());
    expect(shown.find((f) => f)!.height).toBeGreaterThan(100);
  });
  expect(open).toEqual([]);
  await expect(card).toBeVisible();
  const close = await moving(a, () => a.keyboard.press('Escape'));
  expect(close).toEqual([]);
  await expect(card).toHaveCount(0);

  // Kept on this device, applied before the app starts.
  await a.reload();
  await expect(html).toHaveAttribute('data-motion', 'reduced');
  await expect(first).toBeVisible();
  await settled(a);
  expect(await moving(a, () => first.click())).toEqual([]);
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  // Back to the system's: the card moves as it comes again (2c: it slides in a little).
  await openSettings(a);
  await settingsTab(a, 'Appearance');
  await select.click();
  await a.getByRole('option', { name: 'Automatic (On)' }).click();
  await expect(html).toHaveAttribute('data-motion', 'full');
  await a.keyboard.press('Escape');
  await settled(a);
  expect(await moving(a, () => first.click())).not.toEqual([]);
  await expect(card).toBeVisible();

  await ctx.close();
});

// @feature:settings.animations
test('the system asking for reduced motion: Automatic (Off)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-animations-os-${Date.now()}`);
  const html = a.locator('html');
  await expect(html).toHaveAttribute('data-motion', 'reduced');
  await openSettings(a);
  await settingsTab(a, 'Appearance');
  await expect(a.getByLabel('Animations', { exact: true })).toContainText('Automatic (Off)');
  // The system changing its mind is followed at once.
  await a.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(html).toHaveAttribute('data-motion', 'full');
  await expect(a.getByLabel('Animations', { exact: true })).toContainText('Automatic (On)');
  await ctx.close();
});
