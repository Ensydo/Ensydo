import { expect, type Browser } from '@playwright/test';
import { test, setUp } from './helpers';

/**
 * A browser whose speech recognizer is a stand-in: `__say(text)` hands the page what it "heard",
 * as Chrome's Web Speech does while listening. `brand` is the browser it claims to be.
 */
async function phone(browser: Browser, brand: string) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  await ctx.addInitScript((brand) => {
    const w = window as unknown as Record<string, unknown>;
    class Recognition {
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      start() {
        w.__rec = this;
        w.__starts = ((w.__starts as number) ?? 0) + 1;
      }
      stop() {
        setTimeout(() => this.onend?.(), 0);
      }
      abort() {}
    }
    w.webkitSpeechRecognition = w.SpeechRecognition = Recognition;
    w.__say = (text: string) =>
      (w.__rec as Recognition).onresult?.({ results: [[{ transcript: text }]] });
    Object.defineProperty(navigator, 'userAgentData', {
      value: { brands: [{ brand, version: '142' }] },
    });
  }, brand);
  const page = await ctx.newPage();
  await setUp(page, `e2e-voice-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-pointer', 'touch');
  return { ctx, page };
}

// @feature:tasks.voice-add
test('a new task with nothing typed has a mic in place of ✓: explained once, its words go into the title', async ({
  browser,
}) => {
  const { ctx, page } = await phone(browser, 'Google Chrome');
  await page.getByTestId('fab-add').tap();
  const card = page.locator(
    '[data-testid=new-task-card]:visible, [data-testid=new-task-sheet]:visible',
  );
  const title = card.getByLabel('Title', { exact: true });
  await expect(title).toBeFocused();
  // Enter adds the task: the keyboard shows send, not a new line.
  await expect(title).toHaveAttribute('enterkeyhint', 'send');
  const mic = card.getByTestId('voice-speak');
  await expect(mic).toBeVisible();
  await expect(card.getByTestId('detail-save')).toHaveCount(0);
  await expect(card.getByTestId('draft-send')).toHaveCount(0);

  // The first time: where it runs first (Chrome: Google's servers), nothing listens yet.
  await mic.tap();
  const explain = page.getByTestId('voice-explain');
  await expect(explain.getByTestId('voice-explain-where')).toHaveText(/Google's servers/);
  expect(
    await page.evaluate(() => (window as unknown as { __starts?: number }).__starts),
  ).toBeFalsy();
  await explain.getByTestId('voice-explain-go').tap();

  // Listening: the words go into the title as they come, with a capital.
  const stop = card.getByTestId('voice-stop');
  await expect(stop).toBeVisible();
  await page.evaluate(() => (window as unknown as { __say(t: string): void }).__say('buy'));
  await expect(title).toHaveValue('Buy');
  await page.evaluate(() => (window as unknown as { __say(t: string): void }).__say('buy stamps'));
  await expect(title).toHaveValue('Buy stamps');
  // Still listening, the pill stays though the title isn't empty; stopped, ✓ is back.
  await expect(stop).toBeVisible();
  await stop.tap();
  await expect(stop).toHaveCount(0);
  await expect(mic).toHaveCount(0);
  await expect(card.locator('[data-testid=detail-save], [data-testid=draft-send]')).toBeVisible();

  // Emptied again: the mic is back, and listens at once (explained already).
  await title.fill('');
  await mic.tap();
  await expect(stop).toBeVisible();
  await expect(explain).toHaveCount(0);
  await ctx.close();
});

test('a browser whose recognizer never works (Brave) gets no mic: ✓ as before', async ({
  browser,
}) => {
  const { ctx, page } = await phone(browser, 'Brave');
  await page.getByTestId('fab-add').tap();
  const card = page.locator(
    '[data-testid=new-task-card]:visible, [data-testid=new-task-sheet]:visible',
  );
  await expect(card.getByLabel('Title', { exact: true })).toBeFocused();
  await expect(card.locator('[data-testid=detail-save], [data-testid=draft-send]')).toBeVisible();
  await expect(card.getByTestId('voice-speak')).toHaveCount(0);
  await ctx.close();
});

test('a new task with only a description: the mic gives way to ✓, which adds it as “Unnamed task” (qTu0DKlU)', async ({
  browser,
}) => {
  const { ctx, page } = await phone(browser, 'Google Chrome');
  await page.getByTestId('fab-add').tap();
  const card = page.locator(
    '[data-testid=new-task-card]:visible, [data-testid=new-task-sheet]:visible',
  );
  await expect(card.getByTestId('voice-speak')).toBeVisible();
  await card.getByLabel('Description').click();
  await page.keyboard.type('Only notes');
  await expect(card.getByTestId('voice-speak')).toHaveCount(0);
  const add = card.locator('[data-testid=detail-save], [data-testid=draft-send]');
  await expect(add).toBeEnabled();
  await add.tap();
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId('task').filter({ hasText: 'Unnamed task' })).toHaveCount(1);
  await ctx.close();
});
