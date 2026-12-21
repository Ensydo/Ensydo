import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { test, setUp, signedInOnly, tasks, syncNow, saved, addTask, PASSWORD } from './helpers';

// The data is all there after the server restarts (rNnIhgCz; for the maintainers' dogfooding,
// 0bbpfLH6, it stands in for days of use across deploys). In two runs, with the restart between
// them, so it only runs when it's asked for: E2E_RESTART_PHASE=before writes through the app and
// leaves a note of who wrote what; the server restarts; E2E_RESTART_PHASE=after opens it on a
// new device of each person (the password unlock, the first sync from nothing) and finds it all.
// ci.yml's e2e job runs it so (shard 1, when the crates changed and in full runs).

const PHASE = process.env.E2E_RESTART_PHASE;
const NOTE = join(tmpdir(), 'ensydo-e2e-restart.json');

interface Note {
  ann: string;
  bob: string;
}

const MINE = ['Renew passport', 'Call the plumber'];
const SHARED = ['Tent', 'Stove', 'Sleeping bags'];

test('what was written before a restart of the server is there after it: before (rNnIhgCz)', async ({
  browser,
}) => {
  test.skip(PHASE !== 'before', 'runs with E2E_RESTART_PHASE=before');
  const stamp = Date.now();
  const note: Note = { ann: `e2e-restart-a-${stamp}`, bob: `e2e-restart-b-${stamp}` };
  const bob = await (await browser.newContext()).newPage();
  await setUp(bob, note.bob);
  const ann = await (await browser.newContext()).newPage();
  await setUp(ann, note.ann, async (s) => {
    const camping = await s.list('Camping', { tasks: ['Tent'] });
    await s.share(camping, bob);
    await s.list('Errands');
  });

  // Written in the app, as a person would.
  await ann.getByTestId('list').filter({ hasText: 'Errands' }).click();
  for (const title of MINE) await addTask(ann, title);
  await ann.getByTestId('list').filter({ hasText: 'Camping' }).click();
  await addTask(ann, 'Stove');
  await syncNow(bob);
  await bob.getByTestId('list').filter({ hasText: 'Camping' }).click();
  await addTask(bob, 'Sleeping bags');
  for (const page of [ann, bob]) {
    await saved(page);
    await syncNow(page);
  }
  writeFileSync(NOTE, JSON.stringify(note));
});

test('what was written before a restart of the server is there after it: after (rNnIhgCz)', async ({
  browser,
}) => {
  test.skip(PHASE !== 'after', 'runs with E2E_RESTART_PHASE=after');
  const note = JSON.parse(readFileSync(NOTE, 'utf8')) as Note;
  for (const [user, lists] of [
    [note.ann, { Errands: MINE, Camping: SHARED }],
    [note.bob, { Camping: SHARED }],
  ] as const) {
    const page = await (await browser.newContext()).newPage();
    await signedInOnly(page, user);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Unlock', exact: true }).click();
    for (const [list, titles] of Object.entries(lists)) {
      await page.getByTestId('list').filter({ hasText: list }).click();
      await expect(tasks(page)).toHaveCount(titles.length);
      for (const title of titles)
        await expect(tasks(page).filter({ hasText: title })).toHaveCount(1);
    }
  }
});
