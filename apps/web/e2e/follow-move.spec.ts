import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, account, settingsTab, phoneView, reload } from './helpers';

// "Show in …" (Undo's button) after a task was moved to another section of the same list, on a
// phone, in a long list of projects, its Completed section shown at the end (the
// filter bar's chip), a completed task moved from its sheet (nmwSkLTq). The list scrolled there in
// steps and stopped short of the task.

/** Long enough to wrap onto two or three lines on a phone, as the user's titles do */
const LONG = 'with a longer title, as people write them, that wraps onto a second and a third line';
const OPEN = 60;
const DONE = 400;

/** A TickTick backup of one list "Projects": open tasks in three sections, many completed ones */
function backup() {
  const head =
    '"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"';
  const rows: string[] = [];
  const sections = ['Backlog', 'Todo', 'Doing'];
  const now = Date.now();
  const at = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, '+0000');
  for (let i = 0; i < OPEN; i++) {
    const s = sections[i % 3]!;
    rows.push(
      `"","Projects","Open ${i} ${LONG}","TEXT","","","N","","","","","0","0","","","${i}","UTC","false","false","${s}","","list","o${i}",""`,
    );
  }
  for (let i = 0; i < DONE; i++) {
    const s = i % 5 === 0 ? 'Backlog' : 'Doing';
    rows.push(
      `"","Projects","Done ${i} ${LONG}","TEXT","","","N","","","","","0","2","","${at(now - i * 60_000)}","${i}","UTC","false","false","${s}","","list","d${i}",""`,
    );
  }
  return ['"Date: 2026-10-29+0000"', head, ...rows].join('\n');
}

/** The list's scroller */
const list = (a: Page) => a.locator('main .overflow-y-auto').first();

test(
  'phone: Show after moving a completed task to another section glides to it in one go',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ hasTouch: true });
    const a = await ctx.newPage();
    await setUp(a, `e2e-follow-move-${Date.now()}`);
    await account(a, 'Settings');
    await settingsTab(a, 'Import');
    await a.getByTestId('import-source-ticktick').click();
    await a.getByTestId('import-file').setInputFiles({
      name: 'backup.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(backup()),
    });
    const preview = a.getByTestId('import-preview');
    await preview.getByRole('button', { name: 'Import' }).click();
    await expect(a.getByTestId('import-done')).toBeVisible({ timeout: 60_000 });
    await a.keyboard.press('Escape');
    // Settings closed and its URL left before the reload: the Escape lands 100–350 ms after the
    // press while the import's tasks come in, and a reload before it opened Settings again, over
    // the phone's bar, which no tap then reached (Dm4ryXtT).
    await expect(a.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
    await expect(a).not.toHaveURL(/\/settings/);

    await a.setViewportSize({ width: 412, height: 860 });
    await reload(a);
    await phoneView(a, 'Projects');
    await expect(a.getByRole('heading', { level: 1 })).toHaveText('Projects');
    // Completed as a section at the end: the chip goes off → in place → section.
    const chip = a.getByTestId('done-filter-chip');
    await chip.tap();
    await chip.tap();
    await expect(chip).toHaveAttribute('data-mode', 'section');
    await expect(a.getByTestId('completed-list')).toBeVisible();

    // Down into Completed, a few rows in, as on a phone.
    const named = (a: Page) =>
      tasks(a).filter({ has: a.getByTestId('task-title').filter({ hasText: /^Done 6 with/ }) });
    const row = named(a);
    // (Its rows are built once they come near: to the section's heading first.)
    await expect
      .poll(async () => {
        await a
          .getByTestId('completed-section')
          .getByRole('button', { name: 'Show or hide Completed' })
          .evaluate((el) => el.scrollIntoView({ block: 'start' }));
        return row.count();
      })
      .toBe(1);
    await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await a.waitForTimeout(500);
    const left = (await row.boundingBox())!.y;
    await row.getByTestId('task-title').tap();
    const sheet = a.getByTestId('task-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByTestId('detail-place').tap();
    const level = a.getByTestId('place-sheet').getByTestId('move-level');
    await level.getByTestId('move-near').filter({ hasText: 'Todo' }).tap();
    await expect(a.getByTestId('place-sheet')).toBeHidden();
    await expect(a.getByTestId('undo-dock')).toContainText('Moved to Todo');
    // Its sheet closes by itself (moved to another section on a phone, TaskActions.move) and leaves
    // its history entry. A Back here (the test's, when the sheet was still fading out) went one
    // entry further, out of the list (Dm4ryXtT).
    await expect(sheet).toBeHidden();
    await a.waitForTimeout(500);
    await expect(a.getByRole('heading', { level: 1 })).toHaveText('Projects');

    // Back where the list was left (bkr2gTKW): the next completed row has taken the moved
    // row's place. Show scrolls far only because the task now lives up in Todo.
    const next = tasks(a).filter({
      has: a.getByTestId('task-title').filter({ hasText: /^Done 7 with/ }),
    });
    await expect(next, 'the next completed row is there').toBeVisible();
    expect(
      Math.abs((await next.boundingBox())!.y - left),
      'list stays where it was left',
    ).toBeLessThan(40);

    // The list's scrollTop on every frame from the tap on.
    await a.evaluate(() => {
      const w = window as unknown as { tops: number[] };
      w.tops = [];
      const el = document.querySelector<HTMLElement>('main .overflow-y-auto')!;
      const t0 = performance.now();
      const f = () => {
        w.tops.push(el.scrollTop);
        if (performance.now() - t0 < 4000) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    await a.getByTestId('undo-show').tap();
    await a.waitForTimeout(4200);
    const tops = await a.evaluate(() => (window as unknown as { tops: number[] }).tops);

    // There: the moved task's row in sight, in the middle part of the list.
    const box = (await list(a).boundingBox())!;
    const r = (await named(a).boundingBox())!;
    expect(r, 'the moved task is shown').toBeTruthy();
    expect(r.y).toBeGreaterThan(box.y + 40);
    expect(r.y + r.height).toBeLessThan(box.y + box.height - 40);

    // One glide: the scroll moves one way only, and once it has started it doesn't stop and go
    // again (a pause of more than two frames between moves is a step).
    const moves = tops.slice(1).map((t, i) => t - tops[i]!);
    const signs = new Set(moves.filter((d) => Math.abs(d) > 1).map(Math.sign));
    expect(signs.size, `one direction: ${tops.join(',')}`).toBeLessThanOrEqual(1);
    const moving = moves.map((d) => Math.abs(d) > 0.5);
    const first = moving.indexOf(true);
    const last = moving.lastIndexOf(true);
    let pause = 0;
    let longest = 0;
    for (let i = first; i <= last && first >= 0; i++) {
      pause = moving[i] ? 0 : pause + 1;
      longest = Math.max(longest, pause);
    }
    expect(longest, `no steps: ${tops.join(',')}`).toBeLessThanOrEqual(2);
    await ctx.close();
  },
);
