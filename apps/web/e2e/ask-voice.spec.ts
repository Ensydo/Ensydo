import { expect } from '@playwright/test';
import { setUp, test } from './helpers';

/**
 * Speaking Ask's question on a phone (t0eCIQXR, behind the ask developer flag): with
 * nothing typed, the mic sits in ↑'s place (as in a new task); its words go into the field, ↑
 * sends them once it's stopped, and the tasks the answer suggests are made. The speech recognizer
 * is a stand-in (`__say`), the model Ollama on this computer answered here.
 */
// @feature:ask.voice
test('phone: Ask’s question spoken into the field, sent, and the tasks it suggests made', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'its own phone context');
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 760 },
  });
  await ctx.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    class Recognition {
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      start() {
        w.__rec = this;
      }
      stop() {
        w.__stops = ((w.__stops as number) ?? 0) + 1;
        setTimeout(() => this.onend?.(), 0);
      }
      abort() {}
    }
    w.webkitSpeechRecognition = w.SpeechRecognition = Recognition;
    w.__say = (text: string) =>
      (w.__rec as Recognition).onresult?.({ results: [[{ transcript: text }]] });
    Object.defineProperty(navigator, 'userAgentData', {
      value: { brands: [{ brand: 'Google Chrome', version: '142' }] },
    });
    localStorage.setItem('ensydo:ask', 'true');
    localStorage.setItem('ensydo:meaning-on', 'false');
    localStorage.setItem('ensydo:voice-explained', '1');
    localStorage.setItem(
      'ensydo:ai-model',
      JSON.stringify({ provider: 'ollama', base: 'http://localhost:11434/v1', model: 'm' }),
    );
  });
  const page = await ctx.newPage();
  const asked: string[] = [];
  await page.route('http://localhost:11434/v1/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = req.postDataJSON() as { messages: { role: string; content: string }[] };
    const q = body.messages.at(-1)!.content;
    asked.push(q);
    const moving = /move/i.test(q);
    return route.fulfill({
      headers: cors,
      json: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                answer: moving ? 'Three tasks for the move.' : 'Nothing is due.',
                tasks: [],
                make: moving
                  ? ['Book a van', 'Pack the kitchen', 'Tell the bank'].map((title) => ({
                      title,
                      list: null,
                      date: null,
                      note: null,
                    }))
                  : [],
              }),
            },
          },
        ],
      },
    });
  });
  await setUp(page, `e2e-ask-voice-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-pointer', 'touch');

  // Ask from the phone's search, a first question typed
  await page.getByTestId('fab-go').tap();
  await page.getByTestId('nav-search').tap();
  await page.getByTestId('fs-input').fill('What is due today?');
  await page.getByText('Ask “What is due today?”').tap();
  const ask = page.getByTestId('ask-sheet');
  await ask.getByTestId('ask-consent-send').tap();
  await expect(ask.getByTestId('ask-answer')).toHaveText('Nothing is due.');

  // Nothing typed: the mic in ↑'s place; its words go into the field as they're heard
  const mic = ask.getByTestId('voice-speak');
  await expect(mic).toBeVisible();
  await expect(ask.getByTestId('ask-send')).toHaveCount(0);
  await mic.tap();
  const stop = ask.getByTestId('voice-stop');
  await expect(stop).toBeVisible();
  const say = (t: string) =>
    page.evaluate((t) => (window as unknown as { __say(t: string): void }).__say(t), t);
  await say('make tasks for');
  await expect(ask.getByTestId('ask-input')).toHaveValue('Make tasks for');
  await say('make tasks for the move a van the kitchen and the bank');
  const spoken = 'Make tasks for the move a van the kitchen and the bank';
  await expect(ask.getByTestId('ask-input')).toHaveValue(spoken);
  // Still listening: Enter doesn't send half a sentence (a send shows its question at once)
  await ask.getByTestId('ask-input').press('Enter');
  await expect(ask.getByTestId('ask-question')).toHaveCount(1);
  expect(asked).toHaveLength(1);

  // Stopped: ↑ sends it, the suggested tasks are made
  await stop.tap();
  await expect(stop).toHaveCount(0);
  await ask.getByTestId('ask-send').tap();
  await expect(ask.getByTestId('ask-answer').last()).toHaveText('Three tasks for the move.');
  expect(asked[1]).toBe(spoken);
  await expect(ask.getByTestId('ask-make-title')).toHaveText([
    'Book a van',
    'Pack the kitchen',
    'Tell the bank',
  ]);
  // (None is ticked in advance)
  for (const box of await ask.getByTestId('ask-make').getByRole('checkbox').all()) await box.tap();
  await ask.getByTestId('ask-make-add').tap();
  await expect(ask.getByTestId('ask-made')).toBeVisible();
  // The field is empty again: the mic is back for the next question
  await expect(mic).toBeVisible();

  // Closed while listening: the mic stops with it
  await mic.tap();
  await expect(stop).toBeVisible();
  const stops = await page.evaluate(() => (window as unknown as { __stops?: number }).__stops ?? 0);
  await page.goBack();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __stops?: number }).__stops ?? 0))
    .toBe(stops + 1);
  await expect(ask).toHaveCount(0);
  await ctx.close();
});

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
