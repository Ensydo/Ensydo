import { expect, type Page, type CDPSession } from '@playwright/test';
import { setUp, test, withMotion } from '../e2e/helpers';
import type { SeedTask } from '../e2e/seed';
import { mkdirSync, writeFileSync } from 'node:fs';

const CPU = Number(process.env.CPU ?? 4);
const OUT = process.env.OUT!;
const SIZES = (process.env.SIZES ?? '100,10000').split(',').map(Number);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const LISTS = 20;
const MAIN_N = process.env.MAIN_N ? Number(process.env.MAIN_N) : 0;
const ACTS = process.env.ACTS?.split(',');
const PROFILE = process.env.PROFILE === '1';
mkdirSync(OUT, { recursive: true });

const para = (i: number) =>
  `## Part ${i}\n\nSome **bold** words and a [link](https://example.com/${i}) in a paragraph that goes on for a while, with \`code\` and more text to make it realistic for a work note.\n\n- first point about the thing\n- second point, with *emphasis*\n  - nested detail ${i}\n\n- [ ] a box to tick\n- [x] one ticked\n\n`;
const long = (kb: number) => {
  let s = '';
  for (let i = 1; s.length < kb * 1024; i++) s += para(i);
  return s + 'The end.';
};
const DESCS: Record<string, string> = {
  short: 'A short note about this task.',
  '10kB': long(10),
  '40kB': long(40),
};
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const tasksOf = (n: number, name: string): SeedTask[] =>
  Array.from({ length: n }, (_, i) => ({
    title: `${name} number ${i} measure the thing`,
    ...(i % 3 === 0 ? { body: `Notes for ${i}: ${'some words here '.repeat(12)}` } : {}),
    ...(i % 4 === 0 ? { start: { date: day((i % 60) - 5), time: null } } : {}),
    ...(i % 5 === 0 ? { tags: [`tag${i % 12}`] } : {}),
    ...(i % 3 === 1 ? { completedAt: new Date(Date.now() - (i % 6) * 864e5).toISOString() } : {}),
  })) as SeedTask[];

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]!) : 0;
};

async function begin(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    w.__t0 = performance.now();
    w.__frames = [];
    w.__run = true;
    let last = 0;
    const f = (t: number) => {
      if (last) w.__frames.push(t - last);
      last = t;
      if (w.__run) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
}
async function end(page: Page) {
  await page.waitForTimeout(200);
  return page.evaluate(() => {
    const w = window as any;
    w.__run = false;
    const t0 = w.__t0;
    return {
      ms: performance.now() - t0,
      frames: w.__frames as number[],
      long: w.__long.filter((e: any) => e.s >= t0).map((e: any) => e.d) as number[],
      loaf: w.__loaf.filter((e: any) => e.s >= t0),
      ev: w.__ev.filter((e: any) => e.s >= t0),
    };
  });
}
function sum(r: Awaited<ReturnType<typeof end>>) {
  const keys = r.ev.filter((e: any) => e.n === 'keydown' || e.n === 'pointerdown' || e.n === 'click').map((e: any) => e.d);
  return {
    ms: Math.round(r.ms),
    longTasks: r.long.length,
    longTotal: Math.round(r.long.reduce((a, b) => a + b, 0)),
    longMax: Math.round(Math.max(0, ...r.long)),
    gapP50: q(r.frames, 0.5), gapP95: q(r.frames, 0.95), gapMax: Math.round(Math.max(0, ...r.frames)),
    over50: r.frames.filter((x) => x > 50).length, over100: r.frames.filter((x) => x > 100).length,
    inputN: keys.length, inputP50: q(keys, 0.5), inputP95: q(keys, 0.95), inputMax: Math.round(Math.max(0, ...keys)),
  };
}
const all: any[] = [];
async function timed(page: Page, cdp: CDPSession, label: Record<string, unknown>, act: () => Promise<void>) {
  const name = Object.values(label).join('-').replace(/\W+/g, '_');
  if (PROFILE) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdp.send('Profiler.start');
  }
  await begin(page);
  await act();
  const r = await end(page);
  if (PROFILE) {
    const { profile } = await cdp.send('Profiler.stop');
    writeFileSync(`${OUT}/${name}.cpuprofile`, JSON.stringify(profile));
  }
  const s = { ...label, ...sum(r) };
  all.push({ ...s, loaf: r.loaf });
  console.log('PROBE ' + JSON.stringify(s));
  writeFileSync(`${OUT}/all.json`, JSON.stringify(all));
}

for (const size of SIZES)
  test(`probe ${size}`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...withMotion });
    await ctx.addInitScript(() => {
      localStorage.setItem('ensydo:task-details', JSON.stringify('inline'));
      const w = window as any;
      delete w.__motionChecks; delete w.__hotPath;
      w.__long = []; w.__loaf = []; w.__ev = [];
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__long.push({ s: e.startTime, d: e.duration }); }).observe({ type: 'longtask' });
      new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) w.__loaf.push({ s: e.startTime, d: e.duration, b: e.blockingDuration, scripts: e.scripts.map((x: any) => ({ d: x.duration, i: x.invoker, f: x.sourceFunctionName, l: x.forcedStyleAndLayoutDuration })) }); }).observe({ type: 'long-animation-frame' });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__ev.push({ n: e.name, s: e.startTime, d: e.duration }); }).observe({ type: 'event', durationThreshold: 16 } as any);
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(30_000);
    const paths: Record<string, string> = {};
    await setUp(page, `probe-${size}-${Date.now()}`, async (s) => {
      const main = await s.list('Main', {
        tasks: [
          ...Object.entries(DESCS).map(([k, body]) => ({ title: `Desc ${k}`, body, start: { date: day(0), time: null } })),
          ...tasksOf(MAIN_N || Math.round(size * 0.3), 'Main'),
        ],
      });
      paths.main = main.path;
      for (let i = 1; i < LISTS; i++) {
        const l = await s.list(`List ${i}`, { tasks: tasksOf(Math.round((MAIN_N ? size - MAIN_N : size * 0.7) / (LISTS - 1)), `L${i}`) });
        paths['l' + i] = l.path;
      }
    });
    await expect(page.locator('[data-testid=sync-status]').first()).toHaveAttribute('data-state', 'synced', { timeout: 300_000 });
    await page.waitForTimeout(8000);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    const link = (n: string) => page.locator('[data-sidebar] [data-testid=list]').filter({ hasText: n }).first();
    const row = (t: string) => page.locator('main [data-testid=task]').filter({ hasText: t }).first();
    for (let round = 1; round <= ROUNDS; round++) {
      await timed(page, cdp, { size, round, act: 'switch' }, async () => {
        for (const n of ['List 1', 'List 2', 'Main']) {
          await link(n).click();
          await page.waitForTimeout(1200);
        }
      });
      await timed(page, cdp, { size, round, act: 'scroll' }, async () => {
        await page.mouse.move(720, 500);
        for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(50); }
      });
      await page.mouse.wheel(0, -100000);
      await page.waitForTimeout(1500);
      for (const k of Object.keys(DESCS).filter((k) => !ACTS || ACTS.includes(k))) {
        await timed(page, cdp, { size, round, act: 'open', desc: k }, async () => {
          await row(`Desc ${k}`).click();
          await page.waitForTimeout(1500);
        });
        const ed = page.locator('[data-testid=task-detail] .markdown-editor [contenteditable=true]').filter({ visible: true }).first();
        await ed.waitFor();
        // the cursor at the end without a real click on it
        await ed.focus();
        await page.keyboard.press('Control+End');
        await page.waitForTimeout(800);
        console.log('DOM ' + (await page.evaluate(() => JSON.stringify({ el: document.querySelectorAll('*').length, rows: document.querySelectorAll('main [data-testid=task]').length, warm: document.querySelectorAll('.warm-card *').length }))));
        // 60 keys at 100 ms, no pause over the 300 ms save delay
        await timed(page, cdp, { size, round, act: 'type-steady', desc: k }, async () => {
          for (let i = 0; i < 60; i++) { await page.keyboard.press(i % 6 === 5 ? 'Space' : 'abcdef'[i % 6]!); await page.waitForTimeout(100); }
        });
        await page.waitForTimeout(2500);
        // as people type: words, with 450 ms between them (each pause saves)
        await timed(page, cdp, { size, round, act: 'type-pauses', desc: k }, async () => {
          for (let i = 0; i < 60; i++) { await page.keyboard.press(i % 6 === 5 ? 'Space' : 'abcdef'[i % 6]!); await page.waitForTimeout(i % 6 === 5 ? 450 : 100); }
          await page.waitForTimeout(2500);
        });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
        if (await page.locator('[data-testid=task-detail]').filter({ visible: true }).count()) await page.keyboard.press('Escape');
        await page.waitForTimeout(1500);
      }
    }
    await ctx.close();
  });
