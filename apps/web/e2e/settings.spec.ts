import { expect, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { updateSettings } from '@ensydo/kernel';
import {
  afterSetup,
  test,
  account,
  layers,
  login,
  phoneTool,
  openNavMenu,
  phoneView,
  setUp,
  settingsTab,
  syncNow,
  tasks,
  newList,
  addTask,
  openSettings,
  openHidden,
  signedInOnly,
  PASSWORD,
} from './helpers';

// @feature:settings.language
test('German: follows the browser, can be switched in Settings', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const a = await ctx.newPage();
  await a.goto('/');
  // The start screen first, in German too.
  await expect(a.getByRole('button', { name: 'Anmelden oder registrieren' })).toBeVisible();
  // The login screen in German, then the new account's recovery key (its password unlocks).
  await login(a, `e2e-de-${Date.now()}`);
  const key = (await a.getByTestId('recovery-key').textContent())!.trim();
  await a.getByTestId('rk-next').click();
  await a.getByLabel('Wiederherstellungsschlüssel', { exact: true }).fill(key);
  await a.getByRole('button', { name: 'Einrichtung abschließen' }).click();
  await afterSetup(a);
  // As in setUp: the Eingang is made after the first sync, which under load takes a while.
  await expect(a.getByTestId('rk-confirm')).toHaveCount(0);
  await expect(a.getByTestId('list')).toHaveText([/Eingang/], { timeout: 15_000 });

  const heading = a.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Eingang');
  // A view like Jederzeit (hidden from the sidebar, K1QQfQmn): N writes it in a card at its top;
  // it adds to the Eingang.
  await openHidden(a, 'anytime', 'Jederzeit');
  await a.keyboard.press('t');
  const card = a.getByTestId('new-task-card');
  await card.getByLabel('Titel').fill('Zahnarzt morgen 15 Uhr');
  await card.getByLabel('Titel').press('Enter');
  await expect(card).toHaveCount(0);
  await a.getByTestId('list').filter({ hasText: 'Eingang' }).click();
  await expect(tasks(a).filter({ hasText: 'Zahnarzt' }).getByTestId('due')).toHaveText(
    /Morgen, 15:00/,
  );

  await a.getByTestId('sidebar-account').click();
  await expect(a.getByTestId('open-settings')).toContainText('Einstellungen');
  await a.getByTestId('open-settings').click();
  await settingsTab(a, 'Sprache & Region');
  await a.getByRole('combobox', { name: 'Sprache' }).click();
  await a.getByRole('option', { name: 'English' }).click();
  await expect(heading).toHaveText('Inbox');
  await ctx.close();
});

// @feature:settings.sections-nav @feature:settings.accent @feature:settings.density @feature:settings.text-size
test('settings: sections, the brand accent for everyone, density and text size per device', async ({
  browser,
}) => {
  const user = `e2e-settings-${Date.now()}`;
  const ctxA = await browser.newContext();
  const a = await ctxA.newPage();
  // An accent picked while there was a picker (Violet) stays stored but no longer shows
  // (ACCENT_PICKER off: only the brand colour).
  await setUp(a, user, (s) => updateSettings(s.engine, { accent: 'violet' }));
  const html = a.locator('html');

  await account(a, 'Settings');
  // One section at a time.
  await settingsTab(a, 'Language & region');
  await expect(a.getByLabel('Time format')).toBeVisible();
  await settingsTab(a, 'Appearance');
  await expect(a.getByText('Density')).toBeVisible();
  await expect(a.getByText('Accent colour')).toHaveCount(0);
  await expect(a.getByRole('radio', { name: 'Violet' })).toHaveCount(0);
  await expect(html).toHaveAttribute('data-accent', 'ensydo');
  // Density's three choices are right in the row; Text size's five open a list.
  await a
    .getByRole('radiogroup', { name: 'Density' })
    .getByRole('radio', { name: 'Compact' })
    .click();
  await a.getByLabel('Text size').click();
  await a.getByRole('option', { name: 'Large', exact: true }).click();
  await expect(html).toHaveAttribute('data-density', 'compact');
  await expect(html).toHaveAttribute('data-text', 'large');
  // The page colour, one for light and one for dark: the page turns the swatch's colour.
  const pageColour = () => a.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const before = await pageColour();
  const ivory = a.getByRole('radio', { name: 'Ivory' });
  await ivory.click();
  await a.getByRole('radio', { name: 'Ash' }).click();
  await expect(ivory).toBeChecked();
  const ivoryColour = await ivory.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect.poll(pageColour).toBe(ivoryColour);
  expect(ivoryColour).not.toBe(before);
  // The browser's and the phone's bar take it too.
  await expect(a.locator('meta[name=theme-color]').first()).toHaveAttribute(
    'content',
    await a.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--background').trim(),
    ),
  );
  // Reminder emails (the server has SMTP here): the server keeps the choice.
  await settingsTab(a, 'Notifications');
  // The daily limit is said where they're turned on (lKuPjb7S).
  await expect(a.getByText('At most 50 reminder emails a day (UTC)')).toBeVisible();
  await a.getByLabel('Email me when a reminder is due').click();
  await expect(a.getByLabel('Email me when a reminder is due')).toBeChecked();
  await a.keyboard.press('Escape');
  await syncNow(a);

  // Applied before the app starts after a reload.
  await a.reload();
  await expect(html).toHaveAttribute('data-accent', 'ensydo');
  await expect(html).toHaveAttribute('data-text', 'large');
  expect(await pageColour()).toBe(ivoryColour);
  await account(a, 'Settings');
  await settingsTab(a, 'Notifications');
  await expect(a.getByLabel('Email me when a reminder is due')).toBeChecked();
  await a.keyboard.press('Escape');

  // Another device doesn't get the per-device choices.
  const ctxB = await browser.newContext();
  const b = await ctxB.newPage();
  await signedInOnly(b, user);
  await b.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await b.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(b.locator('html')).toHaveAttribute('data-accent', 'ensydo');
  await expect(b.locator('html')).toHaveAttribute('data-light-bg', 'ivory');
  await expect(b.locator('html')).toHaveAttribute('data-dark-bg', 'ash');
  await expect(b.locator('html')).not.toHaveAttribute('data-text', 'large');

  await ctxA.close();
  await ctxB.close();
});

// @feature:import.text @feature:import.ticktick
test('import: the sources, TickTick, pasted Markdown', async ({ browser }) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-import-${Date.now()}`);
  await test.step('import: the source first, then a page with only its controls and the preview', async () => {
    await account(a, 'Settings');
    await settingsTab(a, 'Import');
    const sources = a.getByTestId('import-sources');
    // What each source's page has (the file inputs are hidden, so attached, not visible).
    const controls = {
      ticktick: 'import-file',
      google: 'import-google-file',
      todoist: 'import-todoist-token',
      ics: 'import-ics-file',
      pasted: 'import-pasted-text',
    };
    await expect(sources.getByRole('button')).toHaveText([
      'TickTick',
      'Google Tasks',
      'Todoist',
      'Calendar tasks (.ics)',
      'Text or Markdown',
    ]);
    for (const id of Object.values(controls)) await expect(a.getByTestId(id)).toHaveCount(0);
    for (const [source, control] of Object.entries(controls)) {
      await sources.getByTestId(`import-source-${source}`).click();
      await expect(sources).toHaveCount(0);
      for (const [other, id] of Object.entries(controls))
        await expect(a.getByTestId(id)).toHaveCount(other === source ? 1 : 0);
      await a.getByTestId('import-back').click();
      await expect(a.getByTestId(control)).toHaveCount(0);
    }
    // The preview is on the source's page.
    await sources.getByTestId('import-source-pasted').click();
    await a.getByTestId('import-pasted-text').fill('- Pack\n- Tickets');
    await expect(a.getByTestId('import-pasted-preview')).toContainText('2 tasks');
    await a.getByTestId('import-back').click();
    await expect(a.getByTestId('import-pasted-preview')).toHaveCount(0);
    await expect(sources).toBeVisible();
    await a.keyboard.press('Escape');
    await expect(sources).toHaveCount(0);
  });

  await test.step('import from TickTick: preview, names you already have, lists and tasks', async () => {
    await newList(a);
    await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Groceries');
    await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
    // (Opened before the task is written: on a slow machine T wrote it in the Inbox's card, which
    // the list opening then took away.)
    await expect(a.getByRole('heading', { level: 1 })).toHaveText('Groceries');
    await addTask(a, 'Eggs');

    const csv = [
      '"Date: 2026-10-14+0000"',
      '"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"',
      '"","Groceries","Milk","TEXT","","","N","","","","","5","0","","","1","UTC","false","false","","","list","t1",""',
      '"Home","Chores","Vacuum","TEXT","","","N","","","","","0","0","","","1","UTC","false","false","","","list","t2",""',
    ].join('\n');
    await account(a, 'Settings');
    await settingsTab(a, 'Import');
    await a.getByTestId('import-source-ticktick').click();
    const file = a.getByTestId('import-file');
    await file.setInputFiles({
      name: 'x.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('a,b\n1,2'),
    });
    await expect(a.getByRole('alert')).toContainText("doesn't look like a TickTick backup");
    await file.setInputFiles({
      name: 'backup.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    const preview = a.getByTestId('import-preview');
    await expect(preview).toContainText('Found 2 lists with 2 tasks.');
    await preview.getByRole('radio', { name: 'Add to mine' }).click();
    await preview.getByRole('button', { name: 'Import' }).click();
    // (The folder is an area: not a list to count.)
    await expect(a.getByTestId('import-done')).toHaveText('Imported: 1 new list, 2 tasks.');
    await a.keyboard.press('Escape');

    // Groceries got Milk; the folder became an area with Chores in it.
    await expect(tasks(a)).toHaveText([/Eggs|Milk/, /Eggs|Milk/]);
    await expect(a.getByTestId('list').filter({ hasText: 'Groceries' })).toHaveCount(1);
    const home = a
      .getByTestId('area')
      .filter({ has: a.getByTestId('area-name').getByText('Home') });
    await expect(home.locator('xpath=following-sibling::*[1]').getByTestId('list-name')).toHaveText(
      ['Chores'],
    );
    await a.getByTestId('list').filter({ hasText: 'Chores' }).click();
    await expect(tasks(a)).toHaveText(['Vacuum']);
  });

  await test.step('import pasted Markdown: preview, into a new list or one you have', async () => {
    await account(a, 'Settings');
    await settingsTab(a, 'Import');
    await a.getByTestId('import-source-pasted').click();
    const text = a.getByTestId('import-pasted-text');
    await text.fill('# Trip\n## Before\n- [ ] Pack\n  - [x] Adapter\n## There\n- Tram 28 #fun');
    const preview = a.getByTestId('import-pasted-preview');
    await expect(preview).toContainText('3 tasks · 2 sections');
    await expect(preview.getByTestId('import-pasted-rows').locator('li')).toHaveText([
      'Before',
      'Pack',
      'Adapter',
      'There',
      /Tram 28\s*#fun/,
    ]);
    // The title heading names the new list.
    await expect(a.getByTestId('import-pasted-name')).toHaveAttribute('placeholder', 'Trip');
    await preview.getByRole('button', { name: 'Add 3 tasks' }).click();
    await expect(a.getByTestId('import-pasted-done')).toHaveText('Added 3 tasks to Trip.');
    await expect(text).toHaveValue('');

    // Into a list you have: the Inbox.
    await text.fill('Call the plumber\nWater the plants');
    await a.getByTestId('import-pasted-target').click();
    await a.getByRole('option', { name: 'Inbox' }).click();
    await expect(a.getByTestId('import-pasted-name')).toHaveCount(0);
    await a.getByRole('button', { name: 'Add 2 tasks' }).click();
    await expect(a.getByTestId('import-pasted-done')).toHaveText('Added 2 tasks to Inbox.');
    await a.keyboard.press('Escape');

    await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
    await expect(tasks(a)).toHaveText(['Call the plumber', 'Water the plants']);
    await a.getByTestId('list').filter({ hasText: 'Trip' }).click();
    await expect(a.getByRole('heading', { level: 1 })).toHaveText('Trip');
    // Pack with its done subtask Adapter (1 of 1 done).
    await expect(tasks(a).first()).toHaveText(/Pack\s*1\/1/);
  });
  await ctx.close();
});

// @feature:import.google-tasks
test('import from Google Tasks: the Takeout zip, lists, subtasks, done tasks', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-import-google-${Date.now()}`);
  const json = JSON.stringify({
    kind: 'tasks#taskLists',
    items: [
      {
        kind: 'tasks#taskList',
        title: 'Errands',
        items: [
          { id: 'p', title: 'Passport', position: '00000000000000000000', status: 'needsAction' },
          { id: 'c', title: 'Photos', parent: 'p', position: '00000000000000000000' },
          {
            id: 'd',
            title: 'Old form',
            parent: 'p',
            position: '00000000000000000001',
            status: 'completed',
            completed: '2026-10-01T10:00:00.000Z',
          },
          { id: 'x', title: 'Gone', position: '00000000000000000001', deleted: true },
        ],
      },
    ],
  });
  await account(a, 'Settings');
  await settingsTab(a, 'Import');
  await a.getByTestId('import-source-google').click();
  const file = a.getByTestId('import-google-file');
  await file.setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b') });
  await expect(a.getByRole('alert')).toContainText("doesn't look like a Google Tasks export");
  await file.setInputFiles({
    name: 'takeout-20261102T120000Z-001.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(zipSync({ 'Takeout/Tasks/Tasks.json': strToU8(json) })),
  });
  const preview = a.getByTestId('import-google-preview');
  await expect(preview).toContainText('Found 1 list with 3 tasks.');
  await preview.getByRole('button', { name: 'Import' }).click();
  await expect(a.getByTestId('import-google-done')).toHaveText('Imported: 1 new list, 3 tasks.');
  await a.keyboard.press('Escape');

  await a.getByTestId('list').filter({ hasText: 'Errands' }).click();
  // Passport with its subtasks under it, one of two done: hidden while Completed is off (w09tM9XK).
  await expect(tasks(a)).toHaveText([/Passport\s*1\/2/, /Photos/]);
  await a.getByTestId('done-filter-chip').click();
  await expect(tasks(a)).toHaveText([/Passport\s*1\/2/, /Photos/, /Old form/]);
  await ctx.close();
});

// @feature:import.todoist
test('import from Todoist: token read in the browser only, projects, Inbox, comments', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-import-todoist-${Date.now()}`);
  await newList(a);
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Work');
  await a.getByRole('dialog').getByLabel('Name', { exact: true }).press('Enter');
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Work');

  const TOKEN = '0123456789abcdef0123456789abcdef01234567';
  // Todoist's API, answered here: the page's CSP must let the fetch out to it.
  const seen: string[] = [];
  await ctx.route('https://api.todoist.com/**', async (route) => {
    const req = route.request();
    seen.push(`${req.method()} ${new URL(req.url()).pathname}`);
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.headers().authorization !== `Bearer ${TOKEN}`)
      return route.fulfill({ status: 401, headers: cors, body: 'Unauthorized' });
    if (req.url().endsWith('/api/v1/sync')) return route.fulfill({ headers: cors, json: SYNC });
    return route.fulfill({ headers: cors, json: { items: [], next_cursor: null } });
  });
  // Nothing that goes to our own server carries the token.
  const leaks: string[] = [];
  ctx.on('request', (req) => {
    if (req.url().startsWith('https://api.todoist.com/')) return;
    if (JSON.stringify(req.headers()).includes(TOKEN) || req.postData()?.includes(TOKEN))
      leaks.push(req.url());
  });

  await account(a, 'Settings');
  await settingsTab(a, 'Import');
  await a.getByTestId('import-source-todoist').click();
  const token = a.getByTestId('import-todoist-token');
  await token.fill('wrong');
  await a.getByRole('button', { name: 'Read from Todoist' }).click();
  await expect(a.getByRole('alert')).toContainText("Todoist didn't accept this token");
  await token.fill(TOKEN);
  await token.press('Enter');
  const preview = a.getByTestId('import-todoist-preview');
  await expect(preview).toContainText('Found 3 lists with 3 tasks.');
  await expect(token).toHaveValue('');
  await preview.getByRole('radio', { name: 'Add to mine' }).click();
  await preview.getByRole('button', { name: 'Import' }).click();
  await expect(a.getByTestId('import-todoist-done')).toHaveText('Imported: 1 new list, 3 tasks.');
  expect(seen).toContain('POST /api/v1/sync');
  expect(leaks).toEqual([]);
  await a.keyboard.press('Escape');

  // The Inbox got Todoist's Inbox; Work got the project's task with its comment; Meetings, a
  // project inside it, made Work an area holding the list Work and Meetings (the fold after a
  // sync, docs/decisions 2026-11-10).
  const work = a.getByTestId('area').filter({ has: a.getByTestId('area-name').getByText('Work') });
  await expect(work.locator('xpath=following-sibling::*[1]').getByTestId('list-name')).toHaveText([
    'Work',
    'Meetings',
  ]);
  await a.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  // With its date and label (the repeat moved nothing: Jan 7, 2030 is a Monday).
  await expect(tasks(a)).toHaveText([/Call mom\s*Jan 7, 2030/]);
  await expect(tasks(a).getByTestId('task-tags')).toHaveAttribute('aria-label', 'Tags: family');
  await a.getByTestId('list').filter({ hasText: 'Meetings' }).click();
  await expect(tasks(a)).toHaveText([/Standup notes/]);
  await a
    .getByTestId('list')
    .filter({ has: a.getByTestId('list-name').getByText('Work', { exact: true }) })
    .click();
  await expect(a.getByRole('heading', { level: 1 })).toHaveText('Work');
  await tasks(a).filter({ hasText: 'Weekly report' }).getByText('Weekly report').click();
  await expect(a.getByText('Use the template')).toBeVisible();
  await ctx.close();
});

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Authorization,Content-Type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

/** A small Todoist account, shaped like api/v1's sync answer */
const SYNC = {
  user: { tz_info: { timezone: 'UTC' } },
  projects: [
    { id: 'p-inbox', name: 'Inbox', parent_id: null, child_order: 0, inbox_project: true },
    { id: 'p-work', name: 'Work', parent_id: null, child_order: 1 },
    { id: 'p-meet', name: 'Meetings', parent_id: 'p-work', child_order: 0 },
  ],
  sections: [],
  items: [
    {
      id: 'i1',
      project_id: 'p-inbox',
      section_id: null,
      parent_id: null,
      content: 'Call mom',
      priority: 4,
      due: { date: '2030-01-07', string: 'every monday', lang: 'en', is_recurring: true },
      labels: ['family'],
      child_order: 0,
    },
    {
      id: 'i2',
      project_id: 'p-work',
      section_id: null,
      parent_id: null,
      content: 'Weekly report',
      priority: 1,
      due: null,
      child_order: 0,
    },
    {
      id: 'i3',
      project_id: 'p-meet',
      section_id: null,
      parent_id: null,
      content: 'Standup notes',
      priority: 1,
      due: null,
      child_order: 0,
    },
  ],
  notes: [
    { id: 'n1', item_id: 'i2', content: 'Use the template', posted_at: '2026-10-01T09:00:00Z' },
  ],
  reminders: [],
};

// @feature:settings.sections-nav
test("phone settings: a sheet, Back and × close it; Import's Back goes from a source to the sources", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-settings-phone-${Date.now()}`);
  await a.setViewportSize({ width: 390, height: 800 });
  await phoneView(a, 'Inbox');
  await test.step('phone settings: a sheet; Back goes from a section to the list, then out; × closes from anywhere', async () => {
    const settings = a.getByTestId('settings-sheet');
    const open = async () => {
      await phoneTool(a, 'settings');
      await expect(settings).toBeVisible();
    };
    const title = settings.getByTestId('settings-title');
    await open();
    await expect(title).toHaveText('Settings');
    await expect(a).toHaveURL(/\/settings$/);
    // The profile on top, the sections in groups.
    await expect(settings.getByTestId('settings-profile-card')).toBeVisible();
    await expect(settings.getByRole('tablist', { name: 'App' }).getByRole('tab')).toHaveText([
      'Appearance',
      /Notifications/,
      /Language & region/,
      // Search by meaning (n232y15P), named Assist since K3ehW9jX
      /Assist/,
    ]);
    await settings.getByRole('tab', { name: 'Appearance' }).click();
    await expect(title).toHaveText('Appearance');
    await expect(a).toHaveURL(/\/settings\/appearance$/);
    // Back: to the list, then out of the settings.
    await a.goBack();
    await expect(title).toHaveText('Settings');
    await expect(a).toHaveURL(/\/settings$/);
    await a.goBack();
    await expect(settings).toHaveCount(0);
    await expect.poll(() => layers(a)).toBe(0);
    await expect(a).not.toHaveURL(/settings/);
    // The back arrow goes to the list; × closes from a section at once, leaving no history behind.
    await open();
    await settings.getByRole('tab', { name: /Language & region/ }).click();
    await expect(title).toHaveText('Language & region');
    await settings.getByTestId('settings-back').click();
    await expect(title).toHaveText('Settings');
    await settings.getByRole('tab', { name: /Language & region/ }).click();
    await expect(title).toHaveText('Language & region');
    await settings.getByTestId('settings-close').click();
    await expect(settings).toHaveCount(0);
    await expect.poll(() => layers(a)).toBe(0);
    await expect(a).not.toHaveURL(/settings/);
  });

  await test.step('phone import: Back goes from a source to the sources, then to the settings list', async () => {
    await phoneTool(a, 'settings');
    const settings = a.getByTestId('settings-sheet');
    const title = settings.getByTestId('settings-title');
    await settings.getByRole('tab', { name: 'Import' }).click();
    await expect(title).toHaveText('Import');
    await settings.getByTestId('import-source-todoist').click();
    await expect(settings.getByTestId('import-todoist-token')).toBeVisible();
    await expect(settings.getByTestId('import-sources')).toHaveCount(0);
    await a.goBack();
    await expect(settings.getByTestId('import-sources')).toBeVisible();
    await expect(settings.getByTestId('import-todoist-token')).toHaveCount(0);
    await expect(title).toHaveText('Import');
    await a.goBack();
    await expect(title).toHaveText('Settings');
  });
  await ctx.close();
});

test('phone settings: a swipe right after picking a section (or Back) scrolls, mid-slide too', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-settings-swipe-${Date.now()}`);
  // Short, so the list and Appearance both scroll.
  await a.setViewportSize({ width: 390, height: 560 });
  await phoneView(a, 'Inbox');
  const settings = a.getByTestId('settings-sheet');
  await phoneTool(a, 'settings');
  await expect(settings).toBeVisible();
  const cdp = await ctx.newCDPSession(a);
  /** A real touch swipe up the middle of the sheet, started at once */
  const swipeUp = async () => {
    const x = 195;
    const y = 450;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y - 15 * i }],
      });
      await a.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const scrolled = (i: number) =>
    settings
      .locator('[data-sheet-scroll]')
      .nth(i)
      .evaluate((el) => el.scrollTop);
  // The section slides in over the list: the finger lands on the list going away (inert), which
  // made the sheet take the swipe for a drag of its own.
  await settings.getByRole('tab', { name: 'Appearance' }).click();
  await swipeUp();
  await expect.poll(() => scrolled(1)).toBeGreaterThan(80);
  // And back: the list comes in while the section goes.
  await settings.getByTestId('settings-back').click();
  await swipeUp();
  await expect.poll(() => scrolled(0)).toBeGreaterThan(80);
  await expect(settings).toBeVisible();
  await ctx.close();
});

/** A notification tapped (the service worker's message, lib/app/sync-triggers.svelte.ts) */
const notified = (page: Page, taskId: string) =>
  page.evaluate(
    (id) =>
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent('message', { data: { type: 'focus', taskId: id } }),
      ),
    taskId,
  );

test("phone: a notification or a task link closes Settings and the bar's card; Back leaves none behind", async ({
  browser,
}) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-jump-phone-${Date.now()}`, async (s) =>
    s.open(await s.list('Work', { tasks: ['Call back'] })),
  );
  const id = (await tasks(a).first().getAttribute('data-task-id'))!;
  await a.setViewportSize({ width: 390, height: 800 });
  const heading = a.getByRole('heading', { level: 1 });
  await phoneView(a, 'Inbox');
  await expect(heading).toHaveText('Inbox');
  const settings = a.getByTestId('settings-sheet');
  const detail = a.getByTestId('task-detail');

  // In a section of the settings: the task opens in Work, the settings are gone.
  await phoneTool(a, 'settings');
  await settings.getByRole('tab', { name: 'Appearance' }).click();
  await expect(a).toHaveURL(/\/settings\/appearance$/);
  await notified(a, id);
  await expect(settings).toHaveCount(0);
  await expect(heading).toHaveText('Work');
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Call back');
  await expect(a).toHaveURL(/\/t\//);
  const link = a.url();
  // Back: the Inbox where it was, not the settings again.
  await a.goBack();
  await expect(heading).toHaveText('Inbox');
  await expect(settings).toHaveCount(0);
  await expect(a).not.toHaveURL(/settings|\/t\//);

  // A card of the bar open (Browse): it closes too.
  const places = await openNavMenu(a, 'places');
  await notified(a, id);
  await expect(places).toHaveCount(0);
  await expect(heading).toHaveText('Work');
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Call back');
  // (The URL follows what's shown a moment later: Back before it would leave the Inbox.)
  await expect(a).toHaveURL(link);
  await a.goBack();
  await expect(heading).toHaveText('Inbox');
  await expect(places).toHaveCount(0);

  // A link to the task (here pushed like a link clicked in the app) over the settings.
  await phoneTool(a, 'settings');
  await expect(settings).toBeVisible();
  await a.evaluate((href) => {
    const el = document.createElement('a');
    el.href = href;
    document.body.append(el);
    el.click();
    el.remove();
  }, link);
  await expect(settings).toHaveCount(0);
  await expect(heading).toHaveText('Work');
  await expect(detail.getByLabel('Title', { exact: true })).toHaveValue('Call back');
  await ctx.close();
});

test('desktop: a notification opens the task over Settings, which close', async ({ page }) => {
  await setUp(page, `e2e-jump-${Date.now()}`, async (s) =>
    s.open(await s.list('Work', { tasks: ['Call back'] })),
  );
  const id = (await tasks(page).first().getAttribute('data-task-id'))!;
  await page.getByTestId('list').filter({ hasText: 'Inbox' }).click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Inbox');
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: /Settings/ });
  await expect(dialog).toBeVisible();
  await notified(page, id);
  await expect(dialog).toHaveCount(0);
  await expect(heading).toHaveText('Work');
  await expect(page.getByTestId('task-detail').getByLabel('Title', { exact: true })).toHaveValue(
    'Call back',
  );
  await expect(page).not.toHaveURL(/settings/);
});

test('developer: reload with the latest version drops cached files and keeps the data', async ({
  page,
}) => {
  await setUp(page, `e2e-reload-${Date.now()}`, (s) => s.tasks(s.inbox, ['Still here']));
  await syncNow(page);
  await page.evaluate(() => caches.open('stale').then((c) => c.put('/x', new Response('x'))));
  await page.evaluate(() => ((window as { stale?: boolean }).stale = true));

  await account(page, 'Settings');
  // Hidden until the version is tapped five times (remembered on this device).
  await expect(page.getByRole('tab', { name: 'Developer' })).toHaveCount(0);
  // As quick as a finger: they count within 2 s, and five awaited clicks took longer on a busy
  // runner (RWvYu9C8).
  await page.getByTestId('app-version').click({ clickCount: 5 });
  await settingsTab(page, 'Developer');
  await page.getByTestId('settings-dev-reload').click();

  await expect
    .poll(() =>
      // Mid-reload: asked again.
      page.evaluate(() => (window as { stale?: boolean }).stale ?? false).catch(() => true),
    )
    .toBe(false);
  await expect(tasks(page).filter({ hasText: 'Still here' })).toHaveCount(1);
  expect(await page.evaluate(() => caches.has('stale'))).toBe(false);
});

// @feature:settings.about @feature:settings.licenses
test('about: the tools it is built with and every open-source package with its license', async ({
  page,
}) => {
  await setUp(page, `e2e-about-${Date.now()}`);
  await account(page, 'Settings');
  await settingsTab(page, 'About');
  // Ensydo first, its links, then what it's built with; the licenses on a page of their own.
  await expect(page.getByTestId('about-app')).toContainText('Ensydo');
  await expect(page.getByTestId('about-source')).toBeVisible();
  await expect(
    page.getByTestId('about-tools').getByRole('link', { name: 'Svelte & SvelteKit' }),
  ).toBeVisible();
  await expect(page.getByTestId('about-licenses')).toHaveCount(0);
  await page.getByTestId('about-licenses-open').click();
  const list = page.getByTestId('about-licenses');
  // What the build bundled (dev/licenses.ts): the app's packages and the other parts', with texts.
  const svelte = list
    .locator('li', { has: page.locator('summary .font-medium', { hasText: /^svelte$/ }) })
    .first();
  await expect(svelte).toContainText('MIT');
  await svelte.locator('summary').click();
  await expect(svelte.locator('pre')).toContainText('Permission is hereby granted');
  await expect(list.locator('summary .font-medium', { hasText: /^hono$/ }).first()).toBeVisible();
  await expect(list.locator('summary .font-medium', { hasText: /^@todo\// })).toHaveCount(0);
  await expect(svelte.getByTestId('about-package-meta')).toContainText('App');
  // The extension's, and the Android app's native libraries (apps/android/licenses.json).
  await expect(list.locator('summary .font-medium', { hasText: /^turndown$/ })).toBeVisible();
  const work = list
    .locator('li', {
      has: page.locator('summary .font-medium', { hasText: 'androidx.work:work-runtime' }),
    })
    .first();
  await expect(work).toContainText('Apache-2.0');
  await work.locator('summary').click();
  await expect(work.getByTestId('about-package-meta')).toContainText('Android');
  await expect(work.getByRole('link', { name: 'License' })).toBeVisible();
});

// @feature:settings.sections-nav
test('settings in the URL: the open section, a link opens it, closing goes back to the view', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, `e2e-settings-url-${Date.now()}`);
  const settings = a.getByRole('dialog');
  const view = a.url();
  await account(a, 'Settings');
  await expect(a).toHaveURL(/\/settings\/profile$/);
  await settingsTab(a, 'Appearance');
  await expect(a).toHaveURL(/\/settings\/appearance$/);
  // In place: closing leaves no entry behind.
  await a.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(a).toHaveURL(view);

  // Search finds a setting by another word for it: Enter opens its page and flashes its row.
  // Escape clears the search first, then closes.
  await account(a, 'Settings');
  const search = settings.getByTestId('settings-search');
  await expect(search).toBeFocused();
  await search.fill('dark');
  await expect(settings.getByTestId('settings-hits').getByRole('button').first()).toContainText(
    'Theme',
  );
  await search.press('Enter');
  await expect(a).toHaveURL(/\/settings\/appearance$/);
  await expect(settings.locator('.settings-flash')).toContainText('Theme');
  await search.fill('nothing like this');
  await expect(settings.getByTestId('settings-hits')).toContainText('No setting matches');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(settings).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  // A link (or a reload) opens that section.
  // Old links to merged sections land where they went (Backup is part of Backup & export).
  await a.goto('/settings/backup');
  await expect(settings).toBeVisible();
  await expect(a.getByRole('tab', { name: 'Backup & export' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await a.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(a).not.toHaveURL(/settings/);

  // Phones: closing the settings a link opened goes to the view, and stays there.
  await a.setViewportSize({ width: 390, height: 800 });
  await a.goto('/settings/gestures');
  await expect(settings.getByTestId('settings-title')).toHaveText('Appearance');
  await settings.getByTestId('settings-close').click();
  await expect(settings).toHaveCount(0);
  await expect(a).not.toHaveURL(/settings/);
  await a.waitForTimeout(300);
  await expect(settings).toHaveCount(0);
  await ctx.close();
});

// Escape right as the address of Settings lands (a slow device): it was read as a link and opened
// them again. And the other way round: opened again as the address of the view lands (8mE8rkBD).
test('settings in the URL: closed before their address lands they stay closed, opened again they stay open', async ({
  page,
}) => {
  await setUp(page, `e2e-settings-late-${Date.now()}`);
  /** Presses `key` in the moment the address becomes one that matches `at` */
  const pressAs = (at: string, key: string) =>
    page.evaluate(
      ([at, key]) => {
        const replace = history.replaceState.bind(history);
        history.replaceState = (state, unused, url) => {
          replace(state, unused, url);
          if (!new RegExp(at).test(location.pathname)) return;
          history.replaceState = replace;
          (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent('keydown', {
              key,
              ctrlKey: key === ',',
              bubbles: true,
              cancelable: true,
            }),
          );
          document.documentElement.dataset.pressed = key;
        };
      },
      [at, key] as const,
    );
  const pressed = (key: string) =>
    expect(page.locator(`html[data-pressed="${key}"]`)).toHaveCount(1);
  const dialog = page.getByRole('dialog');

  await pressAs('^/settings', 'Escape');
  await openSettings(page);
  await pressed('Escape');
  await expect(page).toHaveURL('/');
  await expect(dialog).toHaveCount(0);

  await openSettings(page);
  await expect(page).toHaveURL(/\/settings/);
  await expect(dialog).toBeVisible();
  await pressAs('^/$', ',');
  await page.keyboard.press('Escape');
  await pressed(',');
  await expect(page).toHaveURL(/\/settings/);
  await expect(dialog).toBeVisible();
});

// @feature:settings.profile @feature:account.profile
test('Profile picture: letters, an own picture, and back and forth', async ({ page }) => {
  await setUp(page, `pic-e2e-${Date.now()}`);
  await account(page, 'Settings');
  const shows = page.getByRole('radiogroup', { name: 'Show' });
  const avatar = shows.locator('xpath=../..').locator('img');
  const option = (name: string) => shows.getByRole('radio', { name });
  await expect(option('Letters')).toHaveAttribute('aria-checked', 'true');
  await expect(option('From login')).toHaveCount(0);
  await expect(avatar).toHaveCount(0);
  // The letters show in place of the picture (an empty circle once).
  const fallback = shows.locator('xpath=../..').locator('[data-slot=avatar-fallback]');
  await expect(fallback).toBeVisible();
  await expect(fallback).not.toBeEmpty();
  // No own picture yet: Picture offers the upload.
  await option('Picture').click();
  await expect(page.getByRole('button', { name: 'Upload picture' })).toBeVisible();
  await page.getByTestId('avatar-file').setInputFiles({
    name: 'me.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(page.getByRole('button', { name: 'Change picture' })).toBeVisible();
  const own = (await avatar.getAttribute('src'))!;
  expect(own).toMatch(/^data:image\//);

  // Letters and back: the own picture comes back.
  await option('Letters').click();
  await expect(avatar).toHaveCount(0);
  await expect(fallback).toBeVisible();
  await option('Picture').click();
  await expect(avatar).toHaveAttribute('src', own);

  // It stays after a reload.
  await page.reload();
  await expect(option('Picture')).toHaveAttribute('aria-checked', 'true');
  await expect(avatar).toHaveAttribute('src', own);
});

// @feature:account.profile
test('Profile picture: an avatar with a picture never shows its letters, however often it is mounted (lM92ouf6)', async ({
  page,
}) => {
  await setUp(page, `pictured-e2e-flash-${Date.now()}`);
  const picture = page.getByTestId('sidebar-account').locator('img[src^="data:image/"]');
  await expect(picture.first()).toBeVisible();
  // Every avatar that gets mounted from here on, in the frame it is added: letters, even for one
  // frame, are the flash (bits-ui's Avatar showed them until the image's onload + a timeout).
  await page.evaluate(() => {
    const w = window as unknown as { __letters: number; __pictures: number };
    w.__letters = 0;
    w.__pictures = 0;
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.addedNodes) {
          if (!(n instanceof Element)) continue;
          w.__letters += n.matches('[data-slot=avatar-fallback]')
            ? 1
            : n.querySelectorAll('[data-slot=avatar-fallback]').length;
          w.__pictures += n.matches('[data-slot=avatar-image]')
            ? 1
            : n.querySelectorAll('[data-slot=avatar-image]').length;
        }
    }).observe(document.body, { childList: true, subtree: true });
  });
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Account' }).first().click();
    await page.keyboard.press('Escape');
  }
  await account(page, 'Settings');
  await expect(page.getByRole('radiogroup', { name: 'Show' })).toBeVisible();
  const seen = await page.evaluate(() => {
    const w = window as unknown as { __letters: number; __pictures: number };
    return { letters: w.__letters, pictures: w.__pictures };
  });
  expect(seen.pictures).toBeGreaterThan(0);
  expect(seen.letters).toBe(0);
});

// @feature:tasks.detail-actions
test('task details: the bottom row shows the actions chosen in Settings, the rest are in ⋯', async ({
  browser,
}) => {
  const user = `e2e-quick-${Date.now()}`;
  const ctx = await browser.newContext();
  const a = await ctx.newPage();
  await setUp(a, user, (s) => s.tasks(s.inbox, ['Water plants']));
  const detail = a.getByTestId('task-detail');
  const open = async () => {
    await tasks(a).filter({ hasText: 'Water plants' }).getByTestId('task-title').click();
    await expect(detail).toBeVisible();
  };
  // By default: the dates and the checklist (Move to is the place at the row's start, fIfRS3I6).
  await open();
  await expect(detail.getByTestId('checklist-toggle')).toBeVisible();
  await expect(detail.getByTestId('move-button')).toHaveCount(0);
  await expect(detail.getByTestId('quick-priority')).toHaveCount(0);

  await account(a, 'Settings');
  await settingsTab(a, 'Appearance');
  const actions = a.getByTestId('detail-actions');
  // Folded behind one row.
  await actions.getByTestId('detail-actions-toggle').click();
  await expect(actions.getByRole('switch', { name: 'Checklist' })).toBeChecked();
  await actions.getByRole('switch', { name: 'Priority' }).click();
  await actions.getByRole('switch', { name: 'Checklist' }).click();
  await actions.getByRole('switch', { name: 'When' }).click();
  await expect(actions.getByRole('switch', { name: 'Priority' })).toBeChecked();
  await a.keyboard.press('Escape');

  await open();
  await expect(detail.getByTestId('checklist-toggle')).toHaveCount(0);
  await detail.getByTestId('quick-priority').click();
  await a.getByRole('menuitem', { name: 'High' }).click();
  await expect(detail.getByTestId('priority')).toHaveAccessibleName('Priority: High');
  // What left the row is in ⋯: the checklist, and the start date, whose menu opens from there.
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-checklist').click();
  await expect(detail.getByTestId('checklist-toggle')).toHaveCount(0);
  await expect(detail.getByTestId('checklist')).toBeVisible();
  await detail.getByTestId('detail-more').click();
  await a.getByTestId('more-due').click();
  await a.getByRole('button', { name: 'Tomorrow' }).click();
  await expect(detail.getByTestId('clear-due')).toBeVisible();
  await syncNow(a);

  // Synced: another device, a phone, has the same row; Priority opens its sheet there.
  const ctxP = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 800 } });
  const p = await ctxP.newPage();
  await signedInOnly(p, user);
  await p.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await p.getByRole('button', { name: 'Unlock', exact: true }).click();
  await tasks(p).filter({ hasText: 'Water plants' }).getByTestId('task-title').tap();
  const pd = p.getByTestId('task-detail');
  await expect(pd.getByTestId('quick-priority')).toBeVisible();
  await expect(pd.getByTestId('checklist-toggle')).toHaveCount(0);
  await pd.getByTestId('quick-priority').tap();
  await p.getByTestId('priority-sheet').getByText('Low').tap();
  await expect(pd.getByTestId('priority')).toHaveAccessibleName('Priority: Low');
  await pd.getByTestId('detail-more').tap();
  await expect(p.getByTestId('more-checklist')).toBeVisible();
  await ctxP.close();
  await ctx.close();
});

test(
  "phone: a switch's knob sits at its track's end when on, as it does when off (XX8uN9L4)",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
    const a = await ctx.newPage();
    await setUp(a, `e2e-switch-phone-${Date.now()}`);
    await a.setViewportSize({ width: 390, height: 800 });
    await phoneView(a, 'Inbox');
    await phoneTool(a, 'settings');
    const settings = a.getByTestId('settings-sheet');
    await expect(settings).toBeVisible();
    // (setUp's clicks moved a mouse; a phone has only a finger.)
    await a.evaluate(() => {
      document.documentElement.dataset.pointer = 'touch';
      dispatchEvent(new Event('ensydo:pointer'));
    });
    await settings.getByRole('tab', { name: 'Notifications' }).click();
    const on = settings.getByRole('switch', { checked: true }).first();
    await expect(on).toBeVisible();
    await expect
      .poll(() => on.locator('[data-slot=switch-thumb]').evaluate((e) => e.getAnimations().length))
      .toBe(0);
    // The knob is at the right end, the track's 2 px ring all round (not in the middle).
    const gaps = await on.evaluate((e) => {
      const t = e.getBoundingClientRect();
      const k = e.querySelector('[data-slot=switch-thumb]')!.getBoundingClientRect();
      return { start: k.left - t.left, end: t.right - k.right };
    });
    expect(gaps.end, JSON.stringify(gaps)).toBeLessThan(3.5);
    await ctx.close();
  },
);

// @feature:calendar.plan-hours
test('phone settings: the planning hours’ weekdays end before their times', async ({ browser }) => {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await setUp(page, `e2e-settings-plan-hours-${Date.now()}`);
  await page.setViewportSize({ width: 390, height: 800 });
  await phoneView(page, 'Inbox');
  await phoneTool(page, 'settings');
  await page.getByTestId('settings-sheet').getByRole('tab', { name: 'Calendars' }).click();
  const hours = page.getByTestId('plan-hours');
  await hours.scrollIntoViewIfNeeded();
  for (let day = 0; day < 7; day++) {
    const gap = await hours.evaluate((el, day) => {
      const range = document.createRange();
      range.selectNodeContents(el.querySelector(`label[for="plan-day-${day}"]`)!);
      const from = el.querySelector(`[data-testid="plan-hours-from-${day}"]`)!;
      return from.getBoundingClientRect().left - range.getBoundingClientRect().right;
    }, day);
    expect(gap, `weekday ${day}`).toBeGreaterThan(0);
  }
  await ctx.close();
});
