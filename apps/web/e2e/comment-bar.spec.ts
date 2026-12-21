import { createComment } from '@ensydo/kernel';
import { expect, type Locator, type Page } from '@playwright/test';
import {
  addTask,
  clippedEdges,
  reload,
  settled,
  setUp,
  tasks,
  test,
  touchAgain,
  withMotion,
} from './helpers';

/** Where the details open, and on what */
const MODES = [
  {
    name: 'desktop, in place',
    phone: false,
    root: 'inline-detail',
    prefs: { 'ensydo:task-details': '"inline"' },
  },
  {
    name: 'desktop, side panel',
    phone: false,
    root: 'detail-panel',
    prefs: { 'ensydo:task-details': '"panel"' },
  },
  {
    name: 'phone, in place',
    phone: true,
    root: 'inline-detail',
    prefs: { 'ensydo:phone-details': '"inline"' },
  },
  {
    name: 'phone, sheet',
    phone: true,
    root: 'task-detail',
    prefs: { 'ensydo:phone-details': '"sheet"' },
  },
];

/** Scrolls the details' scroll area around the comment field to the top or the bottom. */
const scrollTo = (bar: Locator, where: 'top' | 'bottom') =>
  bar.evaluate((el, where) => {
    let s = el.parentElement;
    while (s && !/(auto|scroll)/.test(getComputedStyle(s).overflowY)) s = s.parentElement;
    s!.scrollTo({ top: where === 'top' ? 0 : s!.scrollHeight });
  }, where);

/**
 * Scrolls the details' scroll area to the top in the very moment a comment with `text` comes in:
 * a person scrolling up right after sending, before the app's frames after it have run.
 */
const scrollUpWhenSent = (bar: Locator, text: string) =>
  bar.evaluate((el, text) => {
    let s = el.parentElement;
    while (s && !/(auto|scroll)/.test(getComputedStyle(s).overflowY)) s = s.parentElement;
    const root = s!;
    new MutationObserver((_, o) => {
      const comments = root.querySelectorAll('[data-testid=comment]');
      if (![...comments].some((c) => c.textContent?.includes(text))) return;
      o.disconnect();
      root.scrollTo({ top: 0 });
    }).observe(root, { childList: true, subtree: true, characterData: true });
  }, text);

/** Stuck: the field's bottom is the bottom of what scrolls around it (where it runs on under the
 * bottom row, that row's line: a phone's card's `--under-foot`, elsewhere `--foot-reach`), in
 * full view. */
const atBottom = (bar: Locator) =>
  expect
    .poll(() =>
      bar.evaluate((el) => {
        let s = el.parentElement;
        while (
          s &&
          !(/(auto|scroll)/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight)
        )
          s = s.parentElement;
        const cs = getComputedStyle(s!);
        const under =
          (parseFloat(cs.getPropertyValue('--under-foot')) || 0) +
          (parseFloat(cs.getPropertyValue('--foot-reach')) || 0);
        const end = Math.min(s!.getBoundingClientRect().bottom - under, innerHeight);
        return Math.abs(end - el.getBoundingClientRect().bottom);
      }),
    )
    .toBeLessThanOrEqual(1)
    .then(() => expect(bar).toBeInViewport({ ratio: 1 }));

const send = async (page: Page, detail: Locator, text: string, phone: boolean) => {
  const input = detail.getByRole('textbox', { name: 'Add a comment' });
  await input.fill(text);
  // A tap, as on a phone: it used to close the card in place, unsent.
  if (phone) await detail.getByRole('button', { name: 'Send comment' }).tap();
  else await page.keyboard.press('Enter');
  await expect(detail.getByTestId('comment').last()).toContainText(text);
};

for (const mode of MODES) {
  test(
    `comment field sticks to the bottom while writing (${mode.name})`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        hasTouch: mode.phone,
        viewport: { width: 1280, height: 800 },
      });
      const a = await ctx.newPage();
      await a.addInitScript((prefs) => {
        for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v);
      }, mode.prefs);
      await setUp(a, `e2e-cbar-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, (s) =>
        s.tasks(s.inbox, ['Long one']),
      );
      if (mode.phone) await a.setViewportSize({ width: 390, height: 800 });
      await tasks(a).filter({ hasText: 'Long one' }).getByTestId('task-title').click();
      const detail = a.getByTestId(mode.root).filter({ visible: true });
      await detail
        .getByLabel('Description')
        .fill(Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\n'));
      await detail.getByTestId('detail-more').click();
      await a.getByTestId('add-comment').click();
      // The phone's ⋯ sheet is gone before anything else is tapped.
      await expect(a.getByRole('dialog').filter({ hasText: 'Add a comment' })).toHaveCount(0);
      const bar = detail.getByTestId('comment-bar');
      const input = detail.getByRole('textbox', { name: 'Add a comment' });
      await expect(input).toBeFocused();
      await send(a, detail, 'First', mode.phone);
      await send(a, detail, 'Second', mode.phone);

      // Writing, scrolled up to the description: the field stays in sight at the bottom.
      await input.fill('Half a thought');
      await scrollTo(bar, 'top');
      await expect(detail.getByText('Line 1', { exact: true })).toBeInViewport();
      await expect(bar).toHaveAttribute('data-stuck', 'true');
      await expect(input).toBeInViewport({ ratio: 1 });
      await expect(input).toBeFocused();
      expect(await clippedEdges(a, `[data-testid=${mode.root}]`)).toEqual([]);
      // Typing on there, and the files button is still at hand.
      await input.press('End');
      await a.keyboard.type(' more');
      await expect(input).toHaveText('Half a thought more');
      if (await detail.getByRole('button', { name: 'Attach a file' }).count())
        await expect(detail.getByRole('button', { name: 'Attach a file' }).last()).toBeInViewport();

      // The fade ends right where the field's line starts: rounded, a row of pixels of text showed
      // unfaded above it at a device pixel ratio > 1.
      await expect
        .poll(() =>
          bar.evaluate((el) => {
            const s = el.closest<HTMLElement>('[data-fade]');
            if (!s?.hasAttribute('data-fade-bottom')) return 0;
            const at = parseFloat(s.style.getPropertyValue('--fade-bottom-at'));
            return Math.abs(
              at - (s.getBoundingClientRect().bottom - el.getBoundingClientRect().top),
            );
          }),
        )
        .toBeLessThan(0.01);

      // Sent from up there: the new comment comes up right above the field, not under it.
      await send(a, detail, 'From up here', mode.phone);
      await expect(detail.getByTestId('comment').last()).toBeInViewport({ ratio: 1 });
      await expect
        .poll(async () => {
          const c = (await detail.getByTestId('comment').last().boundingBox())!;
          return c.y + c.height - (await bar.boundingBox())!.y;
        })
        .toBeLessThanOrEqual(1);
      await expect(input).toBeFocused();

      // At the very end it's back in its place: below the last comment, not over it.
      await scrollTo(bar, 'bottom');
      await expect(bar).not.toHaveAttribute('data-stuck');
      const last = (await detail.getByTestId('comment').last().boundingBox())!;
      const field = (await bar.boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(field.y + 1);

      // Sent and let go of: with comments to reply to it stays at the bottom (zohMSSUC). Scrolled
      // up to the description right as the comment came in, it stays up there: the glide down to
      // the sent comment came a frame later and pulled it back (v1UdiqHI).
      const shown = Number((await bar.getAttribute('data-sent-shown')) ?? 0);
      await scrollUpWhenSent(bar, 'Third');
      await send(a, detail, 'Third', mode.phone);
      await input.blur();
      // (A phone's card: back to the end of the comments once let go of, hBvJP1vi's pick B.)
      const card = mode.phone && mode.root === 'inline-detail';
      if (card) await expect(bar).not.toHaveAttribute('data-sticky-bottom');
      else await expect(bar).toHaveAttribute('data-sticky-bottom');
      // Once the app is done with the sent comment (and its glide, if any, has ended).
      await expect(bar).toHaveAttribute('data-sent-shown', String(shown + 1));
      await settled(a);
      await expect(detail.getByText('Line 1', { exact: true })).toBeInViewport();
      if (!card) {
        await expect(bar).toHaveAttribute('data-stuck', 'true');
        await atBottom(bar);
        // (Let go of empty: the "Add a comment" button in its place, fIfRS3I6.)
        await expect(bar.getByTestId('comment-open')).toBeInViewport({ ratio: 1 });
      }
      // The bottom row is still there and works.
      await expect(detail.getByTestId('detail-more')).toBeInViewport();
      await ctx.close();
    },
  );

  test(
    `comment field: with a comment it sticks to the bottom from the start (a phone's card: once a reply starts), without one only while writing (${mode.name})`,
    { tag: '@visual' },
    async ({ browser }) => {
      const ctx = await browser.newContext({
        hasTouch: mode.phone,
        viewport: { width: 1280, height: 800 },
      });
      const a = await ctx.newPage();
      await a.addInitScript((prefs) => {
        for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v);
      }, mode.prefs);
      const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\n\n');
      await setUp(
        a,
        `e2e-cstick-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        async (s) => {
          await s.tasks(s.inbox, [
            { title: 'Talked about', body: long },
            { title: 'Quiet', body: long },
          ]);
          await createComment(s.engine, s.inbox.tasks['Talked about']!, {
            body: 'Agreed',
            author: s.userId,
          });
        },
      );
      if (mode.phone) await a.setViewportSize({ width: 390, height: 800 });
      const detail = a.getByTestId(mode.root).filter({ visible: true });
      const bar = detail.getByTestId('comment-bar');
      const input = detail.getByRole('textbox', { name: 'Add a comment' });
      const open = async (title: string) => {
        await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
        await expect(detail.getByLabel('Title', { exact: true })).toHaveValue(title);
      };

      // One comment: the reply is at the bottom as soon as the task opens, and after scrolling
      // either way, nothing being written: an "Add a comment" button until it's wanted (fIfRS3I6).
      const reply = bar.getByTestId('comment-open');
      await open('Talked about');
      await expect(detail.getByTestId('comment')).toHaveCount(1);
      await expect(reply).toBeVisible();
      await expect(input).toHaveCount(0);
      if (mode.phone && mode.root === 'inline-detail') {
        // A phone's card (hBvJP1vi): the field waits at the end of the comments; the comment chip
        // (nothing new: dz8wcSxX) starts a reply, the field at the bottom, written in.
        await expect(bar).not.toHaveAttribute('data-sticky-bottom');
        await detail.getByTestId('comments-jump').click();
        await expect(input).toBeFocused();
        await expect(bar).toHaveAttribute('data-sticky-bottom');
        await atBottom(bar);
        await input.blur();
        await expect(bar).not.toHaveAttribute('data-sticky-bottom');
      } else {
        await expect(bar).toHaveAttribute('data-sticky-bottom');
        await atBottom(bar);
        await scrollTo(bar, 'top');
        await expect(detail.getByText('Line 1', { exact: true })).toBeInViewport();
        await expect(reply).toBeInViewport({ ratio: 1 });
        await atBottom(bar);
        expect(await clippedEdges(a, `[data-testid=${mode.root}]`)).toEqual([]);
        // The newest comment's strip (where the details scroll by themselves) waits right above it,
        // not under it; a tap shows the comment above the field, not under it.
        const strip = detail.getByTestId('comments-latest');
        if (mode.root === 'inline-detail') await expect(strip).toHaveCount(0);
        else {
          await expect(strip).toBeInViewport({ ratio: 1 });
          await expect
            .poll(async () => {
              const s = (await strip.boundingBox())!;
              return Math.abs(s.y + s.height - (await bar.boundingBox())!.y);
            })
            .toBeLessThanOrEqual(1);
          await strip.click();
          await expect(strip).toHaveCount(0);
          await expect
            .poll(async () => {
              const c = (await detail.getByTestId('comment').last().boundingBox())!;
              return c.y + c.height - (await bar.boundingBox())!.y;
            })
            .toBeLessThanOrEqual(1);
          await expect(detail.getByTestId('comment').last()).toBeInViewport({ ratio: 1 });
        }
        await scrollTo(bar, 'bottom');
        await expect(bar).not.toHaveAttribute('data-stuck');
        const last = (await detail.getByTestId('comment').last().boundingBox())!;
        expect(last.y + last.height).toBeLessThanOrEqual((await bar.boundingBox())!.y + 1);
      }

      // None: as before, it only sticks while being written in.
      await a.keyboard.press('Escape');
      await expect(detail.getByLabel('Title', { exact: true })).toHaveCount(0);
      await open('Quiet');
      await detail.getByTestId('detail-more').click();
      await a.getByTestId('add-comment').click();
      await expect(input).toBeFocused();
      await expect(bar).toHaveAttribute('data-sticky-bottom');
      // Let go of for the description, empty: back below it.
      await detail.getByLabel('Description').click();
      await expect(detail.getByLabel('Description')).toBeFocused();
      await expect(bar).not.toHaveAttribute('data-sticky-bottom');
      await scrollTo(bar, 'top');
      await expect(input).not.toBeInViewport();
      await ctx.close();
    },
  );
}

test(
  'comment field on a phone: 16 px text (no zoom), centred, grows to a few lines, Send a thumb-sized target',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 1280, height: 800 },
    });
    const a = await ctx.newPage();
    await setUp(a, `e2e-cpill-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    await a.evaluate(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await addTask(a, 'Pill');
    await touchAgain(a);
    await a.setViewportSize({ width: 390, height: 800 });
    await tasks(a).filter({ hasText: 'Pill' }).getByTestId('task-title').tap();
    const detail = a.getByTestId('inline-detail').filter({ visible: true });
    await detail.getByTestId('detail-more').tap();
    await a.getByTestId('add-comment').tap();
    const input = detail.getByRole('textbox', { name: 'Add a comment' });
    await expect(input).toBeFocused();
    const box = detail.getByTestId('comment-box');

    /** Middle of the text's first line (or the placeholder's), of the box and of Send */
    const middles = () =>
      a.evaluate(() => {
        const box = document.querySelector('[data-testid=comment-box]')!.getBoundingClientRect();
        const p = document.querySelector('[data-comment-composer] .tiptap p')!;
        const line = p.getBoundingClientRect();
        const lh = parseFloat(getComputedStyle(p).lineHeight);
        const send = document.querySelector('button[type=submit]')!.getBoundingClientRect();
        return {
          box: box.top + box.height / 2,
          text: line.top + lh / 2,
          send: send.top + send.height / 2,
          height: box.height,
          size: parseFloat(getComputedStyle(p).fontSize),
        };
      });
    const empty = await middles();
    expect(empty.size).toBeGreaterThanOrEqual(16);
    expect(Math.abs(empty.text - empty.box)).toBeLessThanOrEqual(1);
    expect(Math.abs(empty.send - empty.box)).toBeLessThanOrEqual(1);
    // No avatar beside it: the field takes the width.
    await expect(
      detail.getByTestId('comment-bar').locator('[data-comment-composer] > :not(div, input)'),
    ).toHaveCount(0);

    await input.fill('One line');
    expect(Math.abs((await middles()).text - empty.text)).toBeLessThanOrEqual(1);
    expect(await clippedEdges(a, '[data-testid=inline-detail]')).toEqual([]);

    // It grows with the text, up to a few lines.
    await input.fill(Array.from({ length: 3 }, (_, i) => `Line ${i + 1}`).join('\n'));
    const three = (await box.boundingBox())!.height;
    expect(three).toBeGreaterThan(empty.height + 30);
    await input.fill(Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join('\n'));
    const many = (await box.boundingBox())!;
    expect(many.height).toBeLessThan(200);
    // Send is tapped as 44 px, more than it looks.
    const s = (await detail.getByRole('button', { name: 'Send comment' }).boundingBox())!;
    expect(
      await a.evaluate(
        ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('button[type=submit]'),
        { x: s.x + s.width + 3, y: s.y + s.height / 2 },
      ),
    ).toBe(true);
    await ctx.close();
  },
);

// The draft is kept per task, whatever shows the field: one desktop and one phone container (the
// phone's Send button) cover it.
for (const mode of MODES.filter((m) => ['desktop, in place', 'phone, sheet'].includes(m.name))) {
  // @feature:comments.draft
  test(`an unsent comment is kept per task on this device (${mode.name})`, async ({ browser }) => {
    const ctx = await browser.newContext({
      hasTouch: mode.phone,
      viewport: { width: 1280, height: 800 },
    });
    const a = await ctx.newPage();
    await a.addInitScript((prefs) => {
      for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v);
    }, mode.prefs);
    await setUp(a, `e2e-cdraft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, (s) =>
      s.tasks(s.inbox, ['Drafted', 'Other one']),
    );
    if (mode.phone) await a.setViewportSize({ width: 390, height: 800 });
    const detail = a.getByTestId(mode.root).filter({ visible: true });
    const input = detail.getByRole('textbox', { name: 'Add a comment' });
    const open = async (title: string) => {
      await tasks(a).filter({ hasText: title }).getByTestId('task-title').click();
      await expect(detail.getByLabel('Title', { exact: true })).toHaveValue(title);
    };
    const close = async () => {
      // From the comment field too (fjBZ4plg).
      await a.keyboard.press('Escape');
      await expect(detail.getByLabel('Title', { exact: true })).toHaveCount(0);
      // The task's address goes a moment after (back.svelte.ts): a reload before that opens it again.
      await expect(a).not.toHaveURL(/\/t\//);
    };

    await open('Drafted');
    await detail.getByTestId('detail-more').click();
    await a.getByTestId('add-comment').click();
    await expect(input).toBeFocused();
    await a.keyboard.type('Half a thought');
    await close();

    // Another task doesn't get it.
    await open('Other one');
    await expect(detail.getByTestId('comment-bar')).toHaveCount(0);
    await close();

    // Back: the field shows with it, and after a reload too.
    await open('Drafted');
    await expect(input).toHaveText('Half a thought');
    await close();
    await reload(a);
    await open('Drafted');
    await expect(input).toHaveText('Half a thought');

    // Sent: gone, a reload doesn't bring it back.
    await input.click();
    await a.keyboard.press('End');
    await a.keyboard.type(', finished');
    if (mode.phone) await detail.getByRole('button', { name: 'Send comment' }).tap();
    else await a.keyboard.press('Enter');
    await expect(detail.getByTestId('comment').last()).toContainText('Half a thought, finished');
    await expect(input).toHaveText('');
    await close();
    await reload(a);
    await open('Drafted');
    // (Nothing kept: the "Add a comment" button stands in for the field, fIfRS3I6.)
    const reply = detail.getByTestId('comment-open');
    await expect(reply).toBeVisible();

    // Emptied by hand: thrown away.
    await reply.click();
    await input.click();
    await a.keyboard.type('Never mind');
    await expect(input).toHaveText('Never mind');
    await a.keyboard.press('ControlOrMeta+a');
    await a.keyboard.press('Backspace');
    await expect(input).toHaveText('');
    await close();
    await reload(a);
    await open('Drafted');
    await expect(reply).toBeVisible();
    await ctx.close();
  });
}

for (const mode of MODES) {
  test(`Escape in the comment field or the description closes the details (${mode.name})`, async ({
    browser,
  }) => {
    // With motion: right after the ⋯ menu's item its fade-out is still going.
    const ctx = await browser.newContext({
      ...withMotion,
      hasTouch: mode.phone,
      viewport: { width: 1280, height: 800 },
    });
    const a = await ctx.newPage();
    await a.addInitScript((prefs) => {
      for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v);
    }, mode.prefs);
    await setUp(a, `e2e-cesc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, (s) =>
      s.tasks(s.inbox, ['Escaped']),
    );
    if (mode.phone) await a.setViewportSize({ width: 390, height: 800 });
    const detail = a.getByTestId(mode.root).filter({ visible: true });
    const title = detail.getByLabel('Title', { exact: true });
    const comment = detail.getByRole('textbox', { name: 'Add a comment' });
    const open = async () => {
      await tasks(a).filter({ hasText: 'Escaped' }).getByTestId('task-title').click();
      await expect(title).toHaveValue('Escaped');
    };
    const closes = async () => {
      // ProseMirror marked every Escape as handled: the details stayed open. (On the document:
      // a phone's sheet marks the one it closes on, on the window.)
      await a.evaluate(() => {
        document.documentElement.removeAttribute('data-esc');
        document.addEventListener(
          'keydown',
          (e) => document.documentElement.setAttribute('data-esc', String(e.defaultPrevented)),
          { once: true },
        );
      });
      await a.keyboard.press('Escape');
      await expect(a.locator('html')).toHaveAttribute('data-esc', 'false');
      await expect(title).toHaveCount(0);
    };

    // Comment from ⋯, Escape at once: the menu (a sheet on phones) is still going, the field has
    // the focus.
    await open();
    await detail.getByTestId('detail-more').click();
    await a.getByTestId('add-comment').click();
    await expect(comment).toBeFocused();
    await closes();

    // Settled, with text in it (kept as a draft).
    await open();
    await detail.getByTestId('detail-more').click();
    await a.getByTestId('add-comment').click();
    await expect(comment).toBeFocused();
    await a.keyboard.type('Later');
    await expect(a.getByRole('menu')).toHaveCount(0);
    await expect(a.locator('[data-sheet]:not([data-testid=task-sheet])')).toHaveCount(0);
    await closes();
    await open();
    await expect(comment).toHaveText('Later');

    // The description's editor too.
    await detail.getByLabel('Description').click();
    await expect(detail.getByLabel('Description')).toBeFocused();
    await closes();
    await ctx.close();
  });
}
