import { expect, type Page } from '@playwright/test';
import { fromMore, localDay, reload, saved, setUp, tasks, test } from './helpers';

/**
 * Ask's bulk changes and Suggest steps (a9p7Ewvq, behind the ask developer flag): the
 * model is Ollama on this computer (set up in this device's storage, no key), answered here (the
 * page's CSP allows it; Playwright answers before anything leaves).
 */
const row = (page: Page, title: string) => tasks(page).filter({ hasText: title });

async function withModel(page: Page, answer: (system: string, user: string) => unknown) {
  await page.addInitScript(() => {
    localStorage.setItem('ensydo:ask', 'true');
    localStorage.setItem('ensydo:meaning-on', 'false');
    localStorage.setItem(
      'ensydo:ai-model',
      JSON.stringify({ provider: 'ollama', base: 'http://localhost:11434/v1', model: 'm' }),
    );
  });
  const sent: string[] = [];
  await page.route('http://localhost:11434/v1/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = req.postDataJSON() as { messages: { role: string; content: string }[] };
    const system = body.messages.find((m) => m.role === 'system')?.content ?? '';
    const user = body.messages.at(-1)!.content;
    sent.push(user);
    return route.fulfill({
      headers: cors,
      json: { choices: [{ message: { content: JSON.stringify(answer(system, user)) } }] },
    });
  });
  return sent;
}

const none = {
  title: null,
  start: null,
  deadline: null,
  priority: null,
  addTags: [],
  removeTags: [],
  list: null,
  done: null,
};

// @feature:ask.changes
test('Ask changes tasks after a before → after preview, and its last change is undone a reload later, a field changed since left alone', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'desktop: the palette’s Ask row');
  const ref = (system: string, title: string) =>
    new RegExp(`^(t\\d+): ${title}`, 'm').exec(system)?.[1];
  await withModel(page, (system) => ({
    answer: 'Done: both are high priority, and the rent is paid.',
    tasks: [],
    make: [],
    change: [
      { ...none, task: ref(system, 'Water plants'), priority: 'high', start: localDay(2) },
      { ...none, task: ref(system, 'Pay rent'), priority: 'high', done: true },
      { ...none, task: ref(system, 'Buy stamps'), list: /^(l\d+): Errands/m.exec(system)?.[1] },
    ],
  }));
  await setUp(page, `e2e-ask-changes-${Date.now()}`, async (s) => {
    await s.list('Errands');
    await s.tasks(s.inbox, [
      { title: 'Water plants' },
      { title: 'Pay rent' },
      { title: 'Buy stamps' },
    ]);
  });

  await page.keyboard.press('ControlOrMeta+k');
  await page.getByTestId('search-input').fill('Can you make plants and rent high priority?');
  await page.keyboard.press('Enter');
  const ask = page.getByTestId('ask-sheet');
  // Ollama on this computer: the lighter consent, then the answer
  await ask.getByTestId('ask-consent-send').click();
  const changes = ask.getByTestId('ask-change');
  await expect(changes).toHaveCount(3);
  // Before → after, field by field, each ticked
  const plants = changes.filter({ hasText: 'Water plants' });
  await expect(plants.getByTestId('ask-change-field')).toHaveCount(2);
  await expect(
    plants.locator('[data-field="priority"] [data-testid="ask-change-before"]'),
  ).toHaveText('No priority');
  await expect(
    plants.locator('[data-field="priority"] [data-testid="ask-change-after"]'),
  ).toHaveText('High');
  await expect(ask.getByRole('checkbox', { checked: true })).toHaveCount(5);
  // Nothing changed until it's applied
  await expect(row(page, 'Water plants').locator('[data-priority="3"]')).toHaveCount(0);
  await ask.getByTestId('ask-changes-apply').click();
  await expect(ask.getByTestId('ask-changes-applied')).toHaveText('Changed 3 tasks');
  // As applied: still ticked, nothing read as changed since
  await expect(ask.getByRole('checkbox', { checked: true })).toHaveCount(5);
  await expect(ask.getByTestId('ask-change-why')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Moved to Errands
  await expect(row(page, 'Buy stamps')).toHaveCount(0);
  await expect(row(page, 'Water plants').locator('[data-priority="3"]')).toHaveCount(1);
  // Checked off: out of the open tasks
  await expect(row(page, 'Pay rent')).toHaveCount(0);

  // Meanwhile Water plants' priority is changed by hand (as another device's change would come in)
  await row(page, 'Water plants').click({ button: 'right' });
  await page.getByRole('menuitemradio', { name: 'Medium' }).click();
  await expect(row(page, 'Water plants').locator('[data-priority="2"]')).toHaveCount(1);
  await saved(page);

  // A reload later, Undo last Ask change: that field unticked, the rest ticked
  await reload(page);
  await page.getByTestId('sidebar-ask').click();
  await ask.getByTestId('ask-undo-last').click();
  const undo = ask.getByTestId('ask-undo');
  await expect(undo.getByTestId('ask-change')).toHaveCount(3);
  const priority = undo
    .getByTestId('ask-change')
    .filter({ hasText: 'Water plants' })
    .locator('[data-field="priority"]');
  await expect(priority.getByRole('checkbox')).not.toBeChecked();
  await expect(priority.getByTestId('ask-change-why')).toContainText('Changed since');
  await expect(undo.getByRole('checkbox', { checked: true })).toHaveCount(4);
  await undo.getByTestId('ask-undo-apply').click();
  await expect(undo).toHaveCount(0);
  await expect(ask.getByTestId('ask-undo-last')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Rent open again, its priority back, the stamps back in the Inbox; the plants keep the
  // priority set by hand
  await expect(row(page, 'Pay rent')).toHaveCount(1);
  await expect(row(page, 'Buy stamps')).toHaveCount(1);
  await expect(row(page, 'Pay rent').locator('[data-priority="3"]')).toHaveCount(0);
  await expect(row(page, 'Water plants').locator('[data-priority="2"]')).toHaveCount(1);
});

// @feature:tasks.suggest-steps
test('Suggest steps in a task’s ⋯ menu: faded drafts under it, kept as subtasks', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'desktop: the side panel');
  const sent = await withModel(page, () => ({
    steps: ['Pick a date', 'Invite friends', 'Book a venue tomorrow #party'],
  }));
  await setUp(page, `e2e-ask-steps-${Date.now()}`, (s) =>
    s.tasks(s.inbox, [{ title: 'Plan party', body: 'For Ana’s 30th' }]),
  );
  await row(page, 'Plan party').getByTestId('task-title').click();
  await fromMore(page, 'more-steps');
  const detail = page.getByTestId('task-detail');
  const drafts = detail.getByTestId('step-drafts');
  // The first request to this place asks first, in place
  await drafts.getByTestId('ask-consent-send').click();
  await expect(drafts.getByTestId('step-draft')).toHaveText([
    'Pick a date',
    'Invite friends',
    'Book a venue tomorrow #party',
  ]);
  expect(sent[0]).toContain('Task: Plan party');
  expect(sent[0]).toContain('For Ana’s 30th');
  // Not subtasks yet
  await expect(detail.getByTestId('detail-subtasks').locator('li')).toHaveCount(0);
  await drafts
    .getByTestId('step-draft')
    .filter({ hasText: 'Invite friends' })
    .getByTestId('step-drop')
    .click();
  await drafts
    .getByTestId('step-draft')
    .filter({ hasText: 'Pick a date' })
    .getByTestId('step-keep')
    .click();
  await expect(detail.getByTestId('detail-subtasks')).toContainText('Pick a date');
  await expect(drafts.getByTestId('step-draft')).toHaveText(['Book a venue tomorrow #party']);
  await drafts.getByTestId('steps-add-all').click();
  await expect(drafts).toHaveCount(0);
  await expect(detail.getByTestId('detail-subtasks').locator('li')).toHaveText([
    /Pick a date/,
    // Word for word: no date or tag is read from a step (d2t8UDG3)
    /Book a venue tomorrow #party/,
  ]);
});

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
