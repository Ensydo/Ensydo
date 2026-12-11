/**
 * Where the time goes when a big list opens: logs in (as bench.ts), opens the list under the
 * CPU profiler and prints the functions with the most time of their own.
 *
 *   node dev/profile.ts <app url> <email> <list name> [password]
 *   PROFILE=reload node dev/profile.ts …   # a warm start (reload) with the list open
 *   PROFILE=edit node dev/profile.ts …   # checking off a task in the list
 *   PROFILE=add [CPU=4] node dev/profile.ts …   # adding a task to it (T, a title, Enter):
 *     prints how long from Enter until the first frame without the new-task card, 5 rounds
 *     (that includes its fold into the row, MOTION.morph: ~465 ms at CPU=4 in a 20-task list)
 *   PROFILE=sync [PROFILE_MS=30000] node dev/profile.ts …   # the first sync instead
 * Build without minifying first (`vite build --minify false`) to get readable names.
 */
import { chromium } from '@playwright/test';

const [base, email, listName, password = 'correct horse battery staple'] = process.argv.slice(2);
if (!base || !email || !listName) {
  console.error('usage: profile.ts <app url> <email> <list name> [password]');
  process.exit(1);
}
const browser = await chromium.launch();
const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.setDefaultTimeout(600_000);
const cdp = await ctx.newCDPSession(page);
await page.goto('/');
await page.getByTestId('start-login').click();
await page.getByLabel('Email').fill(email);
await page.getByLabel('Password', { exact: true }).fill(password);
const link = page.locator('[data-sidebar] [data-testid=list]').filter({ hasText: listName });
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
const t = performance.now();
if (process.env.PROFILE === 'sync') {
  await cdp.send('Profiler.start');
  await page.locator('button[type=submit]').click();
  await link.waitFor();
  console.log(`the list shows after ${Math.round(performance.now() - t)} ms`);
  await page.waitForTimeout(Number(process.env.PROFILE_MS ?? 30_000));
} else if (process.env.PROFILE === 'reload') {
  // A warm start with the list open: everything is read from IndexedDB.
  await page.locator('button[type=submit]').click();
  await link.waitFor();
  await page.waitForTimeout(40_000);
  await link.click();
  await page.getByTestId('task').first().waitFor();
  await page.waitForTimeout(2000);
  await cdp.send('Profiler.start');
  const r = performance.now();
  await page.reload();
  await page.getByTestId('task').first().waitFor();
  console.log(`first row after ${Math.round(performance.now() - r)} ms`);
  await page.waitForTimeout(1000);
} else if (process.env.PROFILE === 'edit') {
  // Checking off the list's first task.
  await page.locator('button[type=submit]').click();
  await link.waitFor();
  await page.waitForTimeout(40_000);
  await link.click();
  await page.getByTestId('task').first().waitFor();
  await page.waitForTimeout(2000);
  await cdp.send('Profiler.start');
  await page.getByTestId('task').first().getByRole('checkbox').click();
  await page.waitForTimeout(3000);
} else if (process.env.PROFILE === 'add') {
  // Adding tasks to the list: Enter until the first frame drawn without the card (c4PmPug6).
  await page.locator('button[type=submit]').click();
  await link.waitFor();
  await page.waitForTimeout(40_000);
  await link.click();
  await page.getByTestId('task').first().waitFor();
  await page.waitForTimeout(2000);
  if (process.env.CPU)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU) });
  const card = page.getByTestId('new-task-card');
  for (let round = 0; round < 6; round++) {
    await page.mouse.move(1, 1);
    await page.keyboard.press('t');
    await card.getByLabel('Title').fill(`Added ${round + 1}`);
    await page.waitForTimeout(1000);
    if (round === 5) await cdp.send('Profiler.start');
    const ms = page.evaluate(
      () =>
        new Promise<number>((done) => {
          let at = 0;
          addEventListener('keydown', (e) => e.key === 'Enter' && (at = e.timeStamp), {
            capture: true,
            once: true,
          });
          const frame = (now: number) => {
            if (at && !document.querySelector('[data-testid=new-task-card]'))
              done(Math.round(now - at));
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }),
    );
    await card.getByLabel('Title').press('Enter');
    // (The first round warms up; the last one is profiled.)
    console.log(`round ${round}: card gone in the frame ${await ms} ms after Enter`);
    await page.waitForTimeout(2000);
  }
} else {
  await page.locator('button[type=submit]').click();
  await link.waitFor();
  await page.waitForTimeout(8000);
  await cdp.send('Profiler.start');
  await link.click();
  await page.getByTestId('task').first().waitFor();
  console.log(`first row after ${Math.round(performance.now() - t)} ms`);
  await page.waitForTimeout(1000);
}
const { profile } = await cdp.send('Profiler.stop');

// Self time per function (by name and place), from the samples.
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map<string, number>();
const dt = profile.timeDeltas ?? [];
(profile.samples ?? []).forEach((id, i) => {
  const f = byId.get(id)!.callFrame;
  const key = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`;
  self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
});
const total = [...self.values()].reduce((a, b) => a + b, 0);
console.log(`profiled ${Math.round(total)} ms`);
for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 30))
  console.log(`${Math.round(v).toString().padStart(7)} ms  ${k}`);
await browser.close();
