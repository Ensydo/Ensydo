/**
 * Checks a long list rendered in chunks (WindowedRows) on an account from apps/cli/dev/seed.ts:
 * scrolls far down and back, looks for empty space where rows should be, opens a task there,
 * picks a range with Shift and counts what's rendered.
 *
 *   pnpm exec tsx dev/window-check.ts <app url> <email> <list name> [password]
 */
import { chromium } from '@playwright/test';

const [base, email, listName, password = 'correct horse battery staple'] = process.argv.slice(2);
if (!base || !email || !listName) {
  console.error('usage: window-check.ts <app url> <email> <list name> [password]');
  process.exit(1);
}
const browser = await chromium.launch();
const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.setDefaultTimeout(600_000);
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto('/');
await page.getByLabel('Email').fill(email);
await page.getByLabel('Password', { exact: true }).fill(password);
await page.getByRole('button', { name: 'Log in', exact: true }).click();
const link = page.locator('[data-sidebar] [data-testid=list]').filter({ hasText: listName });
await link.waitFor();
await page.waitForTimeout(Number(process.env.WAIT_MS ?? 15_000));
await link.click();
const rows = page.getByTestId('task');
await rows.first().waitFor();

/** What's under a few points down the middle of the list: a row, or empty space */
const probe = () =>
  page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('main .overflow-y-auto')!;
    const r = scroller.getBoundingClientRect();
    const out: string[] = [];
    for (let y = r.top + 150; y < r.bottom - 20; y += 120) {
      const el = document.elementFromPoint(r.left + 200, y);
      out.push(
        el?.closest('[data-testid=task]')
          ? 'row'
          : el?.closest('[data-rows-hidden]')
            ? 'EMPTY'
            : 'other',
      );
    }
    return {
      out: out.join(' '),
      rendered: document.querySelectorAll('main [data-testid=task]').length,
      top: Math.round(scroller.scrollTop),
      height: scroller.scrollHeight,
    };
  });
console.log('top:', await probe());
for (const at of [0.25, 0.5, 0.9, 1, 0.5, 0]) {
  await page.evaluate((at) => {
    const s = document.querySelector<HTMLElement>('main .overflow-y-auto')!;
    s.scrollTop = (s.scrollHeight - s.clientHeight) * at;
  }, at);
  // Right after the jump, then once the observer has caught up.
  console.log(`at ${at} at once:`, await probe());
  await page.waitForTimeout(500);
  console.log(`at ${at} later:`, await probe());
}
// Far down: open a task and pick a range with Shift.
await page.evaluate(() => {
  const s = document.querySelector<HTMLElement>('main .overflow-y-auto')!;
  s.scrollTop = s.scrollHeight / 2;
});
await page.waitForTimeout(500);
const visible = rows.filter({ visible: true });
const first = visible.nth(2);
const title = await first.getByTestId('task-title').textContent();
await first.getByTestId('task-title').click();
await page.waitForTimeout(500);
console.log(
  'opened far down:',
  title,
  '| open in place:',
  await page.locator('main [data-testid=inline-detail]').count(),
  '| rendered:',
  await rows.count(),
);
await page.keyboard.press('Escape');
// Shift range from a row at the top of the list to one far down.
await page.evaluate(
  () => (document.querySelector<HTMLElement>('main .overflow-y-auto')!.scrollTop = 0),
);
await page.waitForTimeout(500);
await rows.nth(1).getByTestId('task-title').click();
await page.keyboard.press('Escape');
await page.evaluate(() => {
  const s = document.querySelector<HTMLElement>('main .overflow-y-auto')!;
  s.scrollTop = 40 * 400;
});
await page.waitForTimeout(500);
await rows
  .filter({ visible: true })
  .nth(2)
  .getByTestId('task-title')
  .click({ modifiers: ['Shift'] });
await page.waitForTimeout(500);
console.log(
  'batch bar:',
  await page
    .getByTestId('batch-bar')
    .textContent()
    .catch(() => 'none'),
);
await page.screenshot({ path: process.env.SHOT ?? 'window-check.png' });
await browser.close();
