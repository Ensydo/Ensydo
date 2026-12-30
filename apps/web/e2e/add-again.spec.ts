import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, addTask } from './helpers';

/**
 * (QAot4uCi, brA9mCfX) Desktop: Shift+Enter in a new task's card adds it and opens the next one
 * right below it; Enter adds it and stops there. Escape or a click beside the card stops a chain,
 * and a note's card never chains (a routine is written in its own editor, not in a card).
 */
test.use({ viewport: { width: 1280, height: 900 } });

const newCard = (a: Page) => a.getByTestId('new-task-card');
const title = (a: Page) => newCard(a).getByLabel('Title');
const titles = (a: Page) => tasks(a).getByTestId('task-title');
/** A new card below the task `over`, written from T (N for a note) with the pointer over it */
async function below(a: Page, over: string, key = 't') {
  await a.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await tasks(a).filter({ hasText: over }).hover();
  await a.keyboard.press(key);
  await expect(title(a)).toBeFocused();
}

// @feature:tasks.add-again
test('Shift+Enter keeps adding tasks below, Enter stops', async ({ page: a }) => {
  await setUp(a, `e2e-add-again-${Date.now()}`, async (s) => s.open(await s.list('Trip')));
  await addTask(a, 'Book flights');
  await addTask(a, 'Pack');

  // Shift+Enter: added, and the next card is open right below it, its title ready.
  await below(a, 'Book flights');
  await a.keyboard.type('Rent a car');
  await a.keyboard.press('Shift+Enter');
  await expect(titles(a)).toHaveText(['Book flights', 'Rent a car', 'Pack']);
  await expect(newCard(a)).toHaveCount(1);
  await expect(title(a)).toBeFocused();
  await expect(title(a)).toHaveValue('');
  // (Once the rows have made its room.)
  await expect(async () => {
    const car = (await tasks(a).filter({ hasText: 'Rent a car' }).boundingBox())!;
    const pack = (await tasks(a).filter({ hasText: 'Pack' }).boundingBox())!;
    const card = (await newCard(a).boundingBox())!;
    expect(card.y).toBeGreaterThan(car.y + car.height / 2);
    expect(card.y).toBeLessThan(pack.y);
  }).toPass();

  // Again, then Enter: added below the one before, and no card follows.
  await a.keyboard.type('Book the hotel');
  await a.keyboard.press('Shift+Enter');
  await expect(titles(a)).toHaveText(['Book flights', 'Rent a car', 'Book the hotel', 'Pack']);
  await expect(title(a)).toBeFocused();
  await a.keyboard.type('Buy a guidebook');
  await a.keyboard.press('Enter');
  await expect(newCard(a)).toHaveCount(0);
  await expect(titles(a)).toHaveText([
    'Book flights',
    'Rent a car',
    'Book the hotel',
    'Buy a guidebook',
    'Pack',
  ]);

  // Plain Enter from the start: one task, no next card.
  await below(a, 'Pack');
  await a.keyboard.type('Water the plants');
  await a.keyboard.press('Enter');
  await expect(newCard(a)).toHaveCount(0);
  await expect(titles(a).last()).toHaveText('Water the plants');

  // Escape stops a chain: the empty next card goes, nothing more is added.
  await below(a, 'Pack');
  await a.keyboard.type('Charge the camera');
  await a.keyboard.press('Shift+Enter');
  await expect(title(a)).toBeFocused();
  await expect(title(a)).toHaveValue('');
  await a.keyboard.press('Escape');
  await expect(newCard(a)).toHaveCount(0);
  await expect(titles(a)).toHaveCount(7);

  // So does a click beside the card.
  await below(a, 'Pack');
  await a.keyboard.type('Print the tickets');
  await a.keyboard.press('Shift+Enter');
  await expect(title(a)).toBeFocused();
  await a.getByRole('main').getByRole('heading', { name: 'Trip' }).click();
  await expect(newCard(a)).toHaveCount(0);
  await expect(titles(a)).toHaveCount(8);

  // A note's card (N) adds the note and stops, Shift+Enter or not.
  await below(a, 'Pack', 'n');
  await a.keyboard.type('Passport in the blue bag');
  await a.keyboard.press('Shift+Enter');
  await expect(
    tasks(a).filter({ hasText: 'Passport in the blue bag' }).getByTestId('note-icon'),
  ).toBeVisible();
  await expect(newCard(a)).toHaveCount(0);
  await expect(titles(a)).toHaveCount(9);
});

// @feature:tasks.add-again
test('A press beside the card right after Shift+Enter stops the chain (AGvzrtMO)', async ({
  page: a,
}) => {
  await setUp(a, `e2e-add-again-press-${Date.now()}`, async (s) =>
    s.open(await s.list('Trip', { tasks: ['Book flights', 'Pack'] })),
  );
  await below(a, 'Book flights');
  await a.keyboard.type('Rent a car');
  // Before the added task's row has come, which the next card waits for: both in one go, as on a
  // busy machine. (The press was lost, and the next card opened and stayed, empty.)
  await title(a).evaluate((field) => {
    field.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    const heading = document.querySelector('main h1')!;
    heading.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
  });
  await expect(titles(a)).toHaveText(['Book flights', 'Rent a car', 'Pack']);
  await expect(newCard(a)).toHaveCount(0);
  // Not a moment later either.
  await a.waitForTimeout(300);
  await expect(newCard(a)).toHaveCount(0);
  // Nothing left of the chain: the next Shift+Enter goes on as ever.
  await below(a, 'Pack');
  await a.keyboard.type('Water the plants');
  await a.keyboard.press('Shift+Enter');
  await expect(titles(a).last()).toHaveText('Water the plants');
  await expect(title(a)).toHaveValue('');
  await expect(title(a)).toBeFocused();
});
