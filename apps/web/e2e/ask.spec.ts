import { expect } from '@playwright/test';
import { account, localDay, settingsTab, setUp, test } from './helpers';

/**
 * Ask (cNWkU9Bm, behind the ask developer flag): set up a cloud model in Settings ›
 * AI, ask from search, agree to send, get an answer with the task it's about and a task to
 * make, make it, and find the request under What was sent. The model is OpenAI's address,
 * answered here (the page's CSP allows it; Playwright answers before anything leaves).
 */
// @feature:ask.ask @feature:ask.make-tasks
test('ask about the tasks with your own model, make the task it suggests, see what was sent', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'desktop: the palette’s Ask row and Settings dialog');
  await page.addInitScript(() => {
    localStorage.setItem('ensydo:ask', 'true');
    // (No model download for search by meaning: not what this checks)
    localStorage.setItem('ensydo:meaning-on', 'false');
  });
  const sent: { auth: string | undefined; body: Record<string, unknown> }[] = [];
  await page.route('https://api.openai.com/v1/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.url().endsWith('/models'))
      return route.fulfill({ headers: cors, json: { data: [{ id: 'gpt-test' }] } });
    const body = req.postDataJSON() as { messages: { role: string; content: string }[] };
    sent.push({ auth: req.headers()['authorization'], body });
    // The task's ref, as the request named it
    const ref = /^(t\d+): Renew passport/m.exec(body.messages[0]!.content)?.[1];
    const answer = {
      answer: 'Your passport is due tomorrow.',
      tasks: [ref, 't999'],
      make: [
        { title: 'Book a photo booth', list: null, date: null, note: 'Two photos,\n35 × 45 mm' },
        { title: 'Buy a new wallet', list: null, date: null, note: null },
      ],
    };
    return route.fulfill({
      headers: cors,
      json: { choices: [{ message: { content: JSON.stringify(answer) } }] },
    });
  });
  await setUp(page, `e2e-ask-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Renew passport', start: { date: localDay(1), time: null } }]),
  );

  // Ask without a model: the way to set one up
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('search-input').fill('When is my passport due?');
  await expect(page.getByTestId('search-ask')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ask-setup')).toBeVisible();
  await page.getByTestId('ask-setup-open').click();

  // Settings › Assist: OpenAI, a key, the model from its list
  await expect(page.getByRole('tab', { name: 'Assist' })).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('ai-provider').click();
  await page.getByTestId('ai-provider-openai').click();
  await page.getByTestId('ai-key').fill('sk-test');
  await page.getByTestId('ai-load').click();
  await expect(page.getByTestId('ai-model-pick')).toHaveText(/gpt-test/);
  await page.getByTestId('ai-save').click();
  await expect(page.getByTestId('ai-status')).toContainText('Ask uses OpenAI');
  await page.keyboard.press('Escape');

  // Ask from search: the first request asks first, naming where it goes
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('search-input').fill('When is my passport due?');
  await page.keyboard.press('Enter');
  const ask = page.getByTestId('ask-sheet');
  await expect(ask.getByTestId('ask-consent')).toContainText('api.openai.com');
  expect(sent).toHaveLength(0);
  await ask.getByTestId('ask-consent-send').click();
  await expect(ask.getByTestId('ask-answer')).toHaveText('Your passport is due tomorrow.');
  // The task it's about (a ref it never got is dropped), and the one it suggests
  await expect(ask.getByTestId('ask-task')).toHaveCount(1);
  await expect(ask.getByTestId('ask-task')).toContainText('Renew passport');
  await expect(ask.getByTestId('ask-make-title')).toHaveText([
    'Book a photo booth',
    'Buy a new wallet',
  ]);
  // None is ticked in advance, and the note that would go along is there to read
  await expect(ask.getByTestId('ask-make').getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(ask.getByTestId('ask-make-add')).toBeDisabled();
  await expect(ask.getByTestId('ask-make-note')).toContainText('35 × 45 mm');
  expect(sent[0]!.auth).toBe('Bearer sk-test');
  expect(JSON.stringify(sent[0]!.body)).not.toContain('sk-test');
  await ask.getByRole('checkbox', { name: 'Book a photo booth' }).click();
  await ask.getByTestId('ask-make-add').click();
  await expect(ask.getByTestId('ask-made')).toBeVisible();

  // A second question goes without asking again, with the first exchange along
  await ask.getByTestId('ask-input').fill('And after that?');
  await ask.getByTestId('ask-input').press('Enter');
  await expect(ask.getByTestId('ask-answer')).toHaveCount(2);
  expect(sent).toHaveLength(2);
  expect((sent[1]!.body.messages as unknown[]).length).toBe(4);
  await page.keyboard.press('Escape');

  // The made task is in the Inbox
  await expect(page.getByRole('main').getByText('Book a photo booth')).toBeVisible();
  await expect(page.getByRole('main').getByText('Buy a new wallet')).toHaveCount(0);

  // Another question from search, the sheet already loaded: that question is asked
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('search-input').fill('What is overdue?');
  await page.keyboard.press('Enter');
  await expect(ask.getByTestId('ask-question').last()).toHaveText('What is overdue?');
  await expect(ask.getByTestId('ask-answer')).toHaveCount(3);
  expect(sent).toHaveLength(3);
  await page.keyboard.press('Escape');

  // What was sent: both requests, the tasks in them, never the key
  await account(page, 'Settings');
  await settingsTab(page, 'Assist');
  const entries = page.getByTestId('ai-sent-entry');
  await expect(entries).toHaveCount(3);
  await expect(entries.first()).toContainText('What is overdue?');
  await entries.last().getByRole('button', { name: 'Show what was sent' }).click();
  await expect(page.getByTestId('ai-sent-request')).toContainText('Renew passport');
  await expect(page.getByTestId('ai-sent-request')).not.toContainText('sk-test');
});

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
