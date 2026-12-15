import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, saved } from './helpers';

// kRyyv2ka: files dragged onto the app, anywhere, make a new task with them attached. In a list
// the rows part where it will go and its outline shows there; let go, its card opens there with
// the files, its title focused. In Routines and the calendar it's an Inbox task (the calendar's:
// on today), in the card floating in the middle.

/** Drags a file from outside over the app at (x, y), as the browser does: dragenter, dragover */
async function dragFileTo(
  page: Page,
  x: number,
  y: number,
  type: 'dragover' | 'drop' | 'dragleave',
) {
  await page.evaluate(
    ({ x, y, type }) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['Agenda: budget'], 'notes.txt', { type: 'text/plain' }));
      const el = document.elementFromPoint(x, y) ?? document.body;
      const init = { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true };
      if (type === 'dragover') el.dispatchEvent(new DragEvent('dragenter', init));
      el.dispatchEvent(new DragEvent(type, init));
    },
    { x, y, type },
  );
}

const row = (a: Page, title: string) => tasks(a).filter({ hasText: title });

/** Holds a file over (x, y) until its outline shows: as a browser, dragover again and again (the
 * code that takes it loads with the first drag) */
async function holdFileAt(page: Page, x: number, y: number) {
  await expect(async () => {
    await dragFileTo(page, x, y, 'dragover');
    await expect(page.getByTestId('file-drop')).toBeVisible({ timeout: 200 });
  }).toPass();
}

// @feature:attachments.add
test('desktop: a file dropped between two tasks: the rows part, the card opens there with it', async ({
  page: a,
}) => {
  await setUp(a, `e2e-file-drop-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { tasks: ['Alpha', 'Bravo', 'Charlie'] })),
  );
  await expect(tasks(a)).toHaveCount(3);
  const ghost = a.getByTestId('file-drop');

  // Passing over and out of the window leaves nothing behind, at once.
  const b = (await row(a, 'Bravo').boundingBox())!;
  await holdFileAt(a, b.x + b.width / 2, b.y + b.height / 2);
  await dragFileTo(a, -1, b.y + b.height / 2, 'dragleave');
  await expect(ghost).toHaveCount(0, { timeout: 500 });
  await expect(row(a, 'Bravo')).toHaveCount(1);

  // Over Bravo: its outline between Alpha and Bravo, which moved down for it (the spot whose
  // outline's middle is nearest, as for phones' +).
  await dragFileTo(a, b.x + b.width / 2, b.y + b.height / 2, 'dragover');
  await expect(ghost).toBeVisible();
  await expect(ghost).toHaveText('New task');
  await expect.poll(async () => (await row(a, 'Bravo').boundingBox())!.y).toBeGreaterThan(b.y + 10);
  const g = (await ghost.boundingBox())!;
  const alpha = (await row(a, 'Alpha').boundingBox())!;
  const bravo = (await row(a, 'Bravo').boundingBox())!;
  expect(g.y).toBeGreaterThanOrEqual(alpha.y + alpha.height - 1);
  expect(g.y + g.height).toBeLessThanOrEqual(bravo.y + 1);

  await dragFileTo(a, b.x + b.width / 2, b.y + b.height / 2, 'drop');
  await expect(ghost).toHaveCount(0);
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(card.getByTestId('attachment')).toHaveText([/notes\.txt/]);
  await a.keyboard.type('Read the notes');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(tasks(a).getByTestId('task-title')).toHaveText([
    'Alpha',
    'Read the notes',
    'Bravo',
    'Charlie',
  ]);
  await row(a, 'Read the notes').getByTestId('task-title').click();
  await expect(a.getByTestId('task-detail').getByTestId('attachment')).toHaveText([/notes\.txt/]);
});

// @feature:attachments.add
test('desktop: a file dropped in Routines or the calendar is an Inbox task (the calendar: today)', async ({
  page: a,
}) => {
  await setUp(a, `e2e-file-drop-inbox-${Date.now()}`, async (s) =>
    s.tasks(s.inbox, ['Already here']),
  );
  const ghost = a.getByTestId('file-drop');
  const card = a.getByTestId('new-task-card');
  const dropIn = async (tool: 'habits' | 'calendar', title: string) => {
    await a.getByTestId(`tool-${tool}`).click();
    const size = a.viewportSize()!;
    const [x, y] = [size.width / 2, size.height / 2];
    await holdFileAt(a, x, y);
    await expect(ghost).toHaveText('New task in the Inbox');
    await dragFileTo(a, x, y, 'drop');
    await expect(ghost).toHaveCount(0);
    await expect(card.getByLabel('Title')).toBeFocused();
    await expect(card.getByTestId('attachment')).toHaveText([/notes\.txt/]);
    await a.keyboard.type(title);
    await a.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
  };
  await dropIn('habits', 'From routines');
  await dropIn('calendar', 'From the calendar');
  await saved(a);

  await a.getByTestId('tool-tasks').click();
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  await expect(row(a, 'From routines')).toHaveCount(1);
  await expect(row(a, 'From routines').getByTestId('due')).toHaveCount(0);
  await expect(row(a, 'From the calendar').getByTestId('due')).toHaveText(/Today/);
  await row(a, 'From the calendar').getByTestId('task-title').click();
  await expect(a.getByTestId('task-detail').getByTestId('attachment')).toHaveText([/notes\.txt/]);
});

// (bMqfyM8p's cause too: beside a pinned task the card went into its section, where that task
// isn't shown, so none showed.)
// @feature:attachments.add
test('desktop: a file dropped on a pinned task: the card opens in Pinned, the task added pinned', async ({
  page: a,
}) => {
  await setUp(a, `e2e-file-drop-pinned-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Project', {
        sections: ['Trip'],
        tasks: [
          { title: 'Visa', section: 'Trip', pinnedAt: '2026-01-01T00:00:00.000Z' },
          { title: 'Book flights', section: 'Trip' },
        ],
      }),
    ),
  );
  const pinned = a.getByTestId('pinned-group');
  await expect(pinned.getByTestId('task-title')).toHaveText(['Visa']);
  const v = (await row(a, 'Visa').boundingBox())!;
  await holdFileAt(a, v.x + v.width / 2, v.y + v.height - 4);
  await dragFileTo(a, v.x + v.width / 2, v.y + v.height - 4, 'drop');
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect(card.getByTestId('attachment')).toHaveText([/notes\.txt/]);
  await a.keyboard.type('Passport photo');
  await a.keyboard.press('Enter');
  await a.keyboard.press('Escape');
  await expect(pinned.getByTestId('task-title')).toHaveText(['Visa', 'Passport photo']);
});

// @feature:attachments.add
test("desktop: a file dropped on an open task's details is attached to it, no new task", async ({
  page: a,
}) => {
  await setUp(a, `e2e-file-drop-detail-${Date.now()}`, async (s) =>
    s.open(await s.list('Project', { tasks: ['Alpha', 'Bravo'] })),
  );
  await row(a, 'Alpha').getByTestId('task-title').click();
  const detail = a.getByTestId('task-detail');
  const d = (await detail.boundingBox())!;
  const [x, y] = [d.x + d.width / 2, d.y + d.height / 2];
  await dragFileTo(a, x, y, 'dragover');
  await expect(a.getByTestId('file-drop')).toHaveCount(0);
  await dragFileTo(a, x, y, 'drop');
  await expect(detail.getByTestId('attachment')).toHaveText([/notes\.txt/]);
  await expect(a.getByTestId('new-task-card')).toHaveCount(0);
  await expect(tasks(a)).toHaveCount(2);
});
