import { expect } from '@playwright/test';
import { NOT_WARM, builtAhead, reload, setUp, tasks, test } from './helpers';

/**
 * A task closed before its URL was written stays closed (5WQTcSEn). On a busy device the URL
 * effect could write a task's address twice; the first write ending cleared the mark that said
 * "ours", so the second one landed as if from a link and opened the task again after Escape
 * (comment-bar.spec's draft test: the details still open 5 s after Escape). About one close in 50
 * at 6× CPU throttling: 20 rounds each, 40 closes a run over both (main's tip and every release
 * run it, so a regression shows within a day).
 */
for (const mode of [
  {
    name: 'desktop, side panel',
    phone: false,
    root: 'detail-panel',
    prefs: { 'ensydo:task-details': '"panel"' },
  },
  {
    name: 'phone, sheet',
    phone: true,
    root: 'task-detail',
    prefs: { 'ensydo:phone-details': '"sheet"' },
  },
]) {
  test(`a task closed right after it opened stays closed, its URL gone (${mode.name})`, async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({
      hasTouch: mode.phone,
      viewport: { width: 1280, height: 800 },
    });
    const a = await ctx.newPage();
    await a.addInitScript((prefs) => {
      for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v);
    }, mode.prefs);
    await setUp(a, `e2e-close-fast-${Date.now()}`, (s) => s.tasks(s.inbox, ['One', 'Two']));
    if (mode.phone) await a.setViewportSize({ width: 390, height: 800 });
    await (await ctx.newCDPSession(a)).send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const title = a.getByTestId(mode.root).filter({ visible: true }).getByLabel('Title', {
      exact: true,
    });
    const reopened: number[] = [];
    for (let i = 0; i < 20; i++) {
      const name = i % 2 ? 'Two' : 'One';
      await tasks(a).filter({ hasText: name }).getByTestId('task-title').click();
      await expect(title).toHaveValue(name);
      await a.keyboard.press('Escape');
      await expect(title).toHaveCount(0);
      await expect(a).not.toHaveURL(/\/t\//);
      // Still closed once its URL has settled.
      if ((await title.count()) > 0) {
        reopened.push(i);
        await a.keyboard.press('Escape');
        await expect(title).toHaveCount(0);
        await expect(a).not.toHaveURL(/\/t\//);
      }
    }
    expect(reopened).toEqual([]);
    await ctx.close();
  });
}

/**
 * A task closed before its address was in the URL leaves none behind (3cGNy5oG). The address of
 * a task just opened is written by a navigation that lands a moment later; closed before that
 * (Escape right after the click, a busy device), the closed view's URL was only written once the
 * task's had landed, so the URL showed the closed task meanwhile and a reload then opened it again
 * (comment-bar.spec's draft test, in place, on a busy runner). Here the close comes right after
 * the click's effects, before the navigation lands: every time, no throttling needed.
 */
for (const mode of [
  {
    name: 'desktop, in place',
    root: 'inline-detail',
    prefs: { 'ensydo:task-details': '"inline"' },
  },
  {
    name: 'desktop, side panel',
    root: 'detail-panel',
    prefs: { 'ensydo:task-details': '"panel"' },
  },
]) {
  test(`a task closed before its address landed leaves none in the URL (${mode.name})`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    // Every address the app writes, in order.
    await ctx.addInitScript(() => {
      const w = window as unknown as { urls: string[] };
      w.urls = [];
      for (const k of ['pushState', 'replaceState'] as const) {
        const write = history[k].bind(history);
        history[k] = (state, unused, url) => {
          w.urls.push(new URL(String(url ?? location.href), location.href).pathname);
          return write(state, unused, url);
        };
      }
    });
    const a = await ctx.newPage();
    await a.addInitScript((prefs) => {
      for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v);
    }, mode.prefs);
    await setUp(a, `e2e-close-early-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, (s) =>
      s.tasks(s.inbox, ['One', 'Two']),
    );
    const title = a.getByTestId(mode.root).filter({ visible: true }).getByLabel('Title', {
      exact: true,
    });
    // (Each click comes in a script the moment the rows show: after the link codes the app builds
    // ahead, as a person's tap would, else the hot-path guard took them for the click's.)
    await builtAhead(a);
    const names = ['One', 'Two', 'One'];
    for (const [i, name] of names.entries()) {
      const written = await a.evaluate(
        async ([name, notWarm, panel]) => {
          const w = window as unknown as { urls: string[] };
          w.urls = [];
          const row = [...document.querySelectorAll('[data-testid=task]')].find(
            (r) => r.querySelector('[data-testid=task-title]')?.textContent?.trim() === name,
          );
          row!.querySelector<HTMLElement>('[data-testid=task-title]')!.click();
          // The click's effects have run (the task is open, its address on its way), not more.
          await Promise.resolve();
          // (The task's own, not a WarmCard copy that happened to be there. The side panel's
          // details come a frame later, DetailCard's NextFrame: there its row shows it chosen.)
          const opened =
            !!document.querySelector(`[data-detail-title]${notWarm}`) ||
            (panel && !!row!.closest('[data-selected]'));
          dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          // Every navigation started meanwhile has landed.
          await new Promise((done) => setTimeout(done, 1000));
          return { opened, urls: w.urls, now: location.pathname };
        },
        [name, NOT_WARM, mode.root === 'detail-panel'] as const,
      );
      // Open when it closed, and its address never written after, nor in the URL now.
      expect(written.opened).toBe(true);
      expect(written.urls.filter((u) => u.includes('/t/'))).toEqual([]);
      expect(written.now).not.toMatch(/\/t\//);
      await expect(title).toHaveCount(0);
      // So a reload shows it closed (once, after the last: the URL is checked every round).
      if (i < names.length - 1) continue;
      await reload(a);
      await expect(tasks(a).filter({ hasText: name })).toHaveCount(1);
      await expect(title).toHaveCount(0);
    }
    await ctx.close();
  });
}
