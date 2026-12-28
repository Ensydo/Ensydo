import { expect } from '@playwright/test';
import { createComment } from '@ensydo/kernel';
import { settled, setUp, tasks, test } from './helpers';

// The search palette's context per result (qYjgTriq): who commented and when, where the words
// are and how many more there are, lists by a section, filters as chips (typed after a prefix,
// from the filter button) and the tips behind "?".

// @feature:search.search @feature:search.filters
test('search shows context per result and filters by chips', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-search-palette-${Date.now()}`, async (s) => {
    const trip = await s.list('Trip to Lisbon', {
      sections: ['Prep', 'Bookings'],
      tasks: [
        {
          title: 'Renew passport',
          body: 'Bring the old passport and a photo',
          tags: ['travel'],
          section: 'Prep',
        },
        { title: 'Packing list', tags: ['travel'], section: 'Prep' },
      ],
    });
    await s.tasks(s.inbox, [{ title: 'Water the plants', tags: ['home'] }]);
    await createComment(s.engine, trip.tasks['Packing list']!, {
      body: "Don't forget the **passport**, it's in the drawer",
      author: s.userId,
    });
  });

  const popup = a.getByTestId('search-dialog');
  const field = popup.getByTestId('search-input');
  const found = popup.getByTestId('search-task');
  await a.getByTestId('sidebar-search').click();

  // Nothing typed: the recent tasks say what happened to them last, and who did it.
  await expect(
    found.filter({ hasText: 'Packing list' }).getByTestId('search-recent-change'),
  ).toHaveText(/You commented · just now$/);

  // A word in a title and in a comment: the comment shows under its task with who and when.
  await field.fill('passport');
  await expect(found).toHaveText([/Renew passport/, /Packing list/]);
  const packing = found.filter({ hasText: 'Packing list' });
  await expect(packing.getByTestId('search-context-source')).toHaveText(/You\s*· just now/);
  await expect(packing.getByTestId('search-context')).toHaveText(
    "Don't forget the passport, it's in the drawer",
  );
  // Every word in the title: no context line.
  await expect(found.first().getByTestId('search-context')).toHaveCount(0);

  // Two words, one only in the description: it shows, with the other match counted.
  await field.fill('renew photo');
  await expect(found).toHaveText([/Renew passport/]);
  await expect(found.getByTestId('search-context-source')).toHaveText('Description');
  await expect(found.getByTestId('search-context')).toHaveText(
    'Bring the old passport and a photo',
  );

  // Moving over the results never moves them.
  await field.fill('passport');
  await expect(found).toHaveCount(2);
  const boxes = async () => Promise.all((await found.all()).map((r) => r.boundingBox()));
  const before = await boxes();
  await found.nth(1).hover();
  await found.nth(0).hover();
  await a.keyboard.press('ArrowDown');
  expect(await boxes()).toEqual(before);

  // A list is found by one of its sections, which it names, with its open tasks.
  await field.fill('prep');
  await expect(popup.getByTestId('search-list')).toHaveText([/Trip to Lisbon/]);
  await expect(popup.getByTestId('search-list-info')).toHaveText('Section Prep · 2 open');

  // "#" offers the tags; one chosen becomes a chip and only its tasks show.
  await field.fill('#tr');
  await expect(popup.getByTestId('search-suggestion')).toHaveText(['travel']);
  // The tag to open and its tasks still show below, as before filters.
  await expect(popup.getByTestId('tag-view')).toHaveText([/travel/]);
  await expect(found).toHaveCount(2);
  await a.keyboard.press('Enter');
  const chips = popup.getByTestId('search-filter-chip');
  await expect(chips).toHaveText([/^\s*#travel\s*$/]);
  await expect(field).toHaveValue('');
  await expect(found).toHaveText([/Renew passport/, /Packing list/]);
  await field.fill('packing');
  await expect(found).toHaveText([/Packing list/]);
  // Backspace in an empty field takes the chip off again.
  await field.fill('');
  await a.keyboard.press('Backspace');
  await expect(chips).toHaveCount(0);

  // The filter button lists the kinds; a list picked from it narrows to that list.
  await popup.getByTestId('search-filter-button').click();
  const kinds = popup.getByTestId('search-filter-kind');
  await expect(kinds).toHaveText([
    /Tag\s*#/,
    /List\s*in:/,
    /Person\s*@/,
    /Status\s*is:/,
    /Commands\s*>/,
  ]);
  await kinds.filter({ hasText: 'List' }).click();
  await expect(field).toHaveValue('in:');
  await expect(field).toBeFocused();
  await a.keyboard.type('lis');
  await expect(popup.getByTestId('search-suggestion')).toHaveText(['Trip to Lisbon']);
  await a.keyboard.press('Enter');
  await expect(chips).toHaveText([/^\s*in:Trip to Lisbon\s*$/]);
  await expect(found).toHaveText([/Renew passport/, /Packing list/]);
  await chips.getByRole('button', { name: 'Remove in:Trip to Lisbon' }).click();
  await expect(chips).toHaveCount(0);

  // "?" shows the filters with their keys, and the keyboard's.
  await field.fill('?');
  await expect(kinds).toHaveCount(5);
  await expect(popup.getByTestId('search-tips')).toContainText('Remove the last filter');
  await kinds.filter({ hasText: 'Tag' }).click();
  await expect(field).toHaveValue('#');
  await expect(popup.getByTestId('search-suggestion')).toHaveText(['home', 'travel']);

  await ctx.close();
});

// Desktop: the dialog's foot names a few keys, "?" among them (syaUe6h3);
// clicked, "?" shows the tips. Phones (touch) have none: no keys there.
// @feature:keys.search-palette
test('desktop search: key hints at the foot, ? shows the tips', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  await setUp(a, `e2e-search-keys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const popup = a.getByTestId('search-dialog');
  const field = popup.getByTestId('search-input');
  await a.getByTestId('sidebar-search').click();
  const keys = popup.getByTestId('search-keys');
  await expect(keys).toBeVisible();
  await expect(keys.locator('kbd')).toHaveText(['↑', '↓', '↵', '?', 'Esc']);
  await expect(keys).toContainText('Tips');
  // At the dialog's foot, below the results
  const k = (await keys.boundingBox())!;
  const d = (await popup.boundingBox())!;
  expect(Math.abs(k.y + k.height - (d.y + d.height))).toBeLessThan(2);
  await keys.getByTestId('search-keys-tips').click();
  await expect(field).toHaveValue('?');
  await expect(field).toBeFocused();
  await expect(popup.getByTestId('search-tips')).toContainText('Remove the last filter');
  await ctx.close();
});

// @feature:search.open-shortcut
test('Ctrl+K right after Back, before its page has landed: search stays open (wfgdxuBA)', async ({
  page: a,
}) => {
  await setUp(a, `e2e-search-back-${Date.now()}`, (s) => s.tasks(s.inbox, ['Buy stamps']));
  await a.getByTestId('view').filter({ hasText: 'Today' }).click();
  await expect(a).toHaveURL(/\/today$/);
  await a.evaluate(() => {
    const pressed = () =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
      );
    // In the popstate: the app's URL follows it a moment later.
    addEventListener('popstate', pressed, { once: true });
    history.back();
  });
  await expect(a).not.toHaveURL(/\/today$/);
  await expect(tasks(a)).toHaveCount(1);
  await settled(a);
  await a.getByTestId('search-input').fill('stamps', { timeout: 5000 });
  await expect(a.getByTestId('search-task')).toHaveCount(1);
});
